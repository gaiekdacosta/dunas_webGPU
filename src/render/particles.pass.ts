import { ATMOSPHERE_WGSL, type Sky } from '../atmosphere/sky';
import { createShader, TARGET_FORMATS, type RenderTargets } from '../gpu/resources';
import { NEAR } from '../player/camera';
import blownSandWgsl from '../shaders/common/blown-sand.wgsl?raw';
import frameWgsl from '../shaders/common/frame.wgsl?raw';
import fullscreenWgsl from '../shaders/common/fullscreen.wgsl?raw';
import noiseWgsl from '../shaders/common/noise.wgsl?raw';
import poolWgsl from '../shaders/common/pool.wgsl?raw';
import compositeWgsl from '../shaders/particles/composite.wgsl?raw';
import drawWgsl from '../shaders/particles/draw.wgsl?raw';
import simulateWgsl from '../shaders/particles/simulate.wgsl?raw';
import clipmapWgsl from '../shaders/terrain/clipmap.wgsl?raw';
import { DETAIL_WGSL, type DetailNoise } from '../world/detail';
import { SITES_WGSL } from '../world/sites';
import { TERRAIN_WGSL, type Terrain } from '../world/terrain';
import { WIND_WGSL } from '../world/wind';
import type { FrameContext, Pass } from './pass';
import type { ShadowsPass } from './shadows.pass';

/** Puffs of sand and billows of dust simulated around the camera. */
const COUNT = 1 << 16;
const PARTICLE_BYTES = 32; // `Particle` in the particle shaders
const WORKGROUP = 64;
const CONSTANTS = `${WIND_WGSL}const CAMERA_NEAR = ${NEAR.toFixed(3)};\n`;

/**
 * Wind-blown sand and dust: simulates the puffs on the GPU, following the terrain and the
 * gusts, and draws them over the lit scene as a soft mist, before anti-aliasing. The mist
 * is soft, so it is drawn at half resolution (a quarter of the pixels to blend) and then
 * laid over the scene with an upsample that respects the edges of what stands in front.
 */
export class ParticlesPass implements Pass {
  private device!: GPUDevice;
  private particles!: GPUBuffer;
  private simulate!: GPUComputePipeline;
  private draw!: GPURenderPipeline;
  private composite!: GPURenderPipeline;
  private simulateGroup?: GPUBindGroup;
  private drawGroup?: GPUBindGroup;
  private compositeGroup?: GPUBindGroup;
  /** The sand alone at half resolution, premultiplied. Replaced with the render targets. */
  private halfRes?: GPUTexture;
  private boundTargets?: RenderTargets;
  private boundShadowMap?: GPUTextureView;

  constructor(
    private readonly terrain: Terrain,
    private readonly sky: Sky,
    private readonly shadows: ShadowsPass,
    private readonly detail: DetailNoise,
  ) {}

  init(device: GPUDevice): void {
    this.device = device;
    // Starts zeroed: every puff is waiting, and the wind picks them up over the first seconds.
    this.particles = device.createBuffer({ label: 'sand particles', size: COUNT * PARTICLE_BYTES, usage: GPUBufferUsage.STORAGE });

    this.simulate = device.createComputePipeline({
      label: 'sand simulate',
      layout: 'auto',
      compute: { module: createShader(device, 'sand simulate', TERRAIN_WGSL, SITES_WGSL, CONSTANTS, frameWgsl, noiseWgsl, clipmapWgsl, blownSandWgsl, poolWgsl, simulateWgsl) },
    });
    const module = createShader(device, 'sand draw', CONSTANTS, DETAIL_WGSL, frameWgsl, noiseWgsl, ATMOSPHERE_WGSL, blownSandWgsl, drawWgsl);
    const over: GPUBlendComponent = { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' };
    this.draw = device.createRenderPipeline({
      label: 'sand draw',
      layout: 'auto',
      vertex: { module },
      fragment: { module, targets: [{ format: TARGET_FORMATS.hdr, blend: { color: over, alpha: over } }] },
      primitive: { topology: 'triangle-strip' },
      // No depth test at half resolution: the fragment shader fades out what is behind the scene.
    });
    const compositeModule = createShader(device, 'sand composite', CONSTANTS, fullscreenWgsl, compositeWgsl);
    this.composite = device.createRenderPipeline({
      label: 'sand composite',
      layout: 'auto',
      vertex: { module: compositeModule },
      fragment: { module: compositeModule, targets: [{ format: TARGET_FORMATS.hdr, blend: { color: over, alpha: over } }] },
    });
  }

  encode(encoder: GPUCommandEncoder, frame: FrameContext): void {
    const { targets } = frame;
    this.simulateGroup ??= this.device.createBindGroup({
      layout: this.simulate.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: frame.frameBuffer } },
        { binding: 1, resource: { buffer: this.terrain.levelBuffer } },
        { binding: 2, resource: this.terrain.heightView },
        { binding: 3, resource: { buffer: this.particles } },
      ],
    });
    if (this.boundTargets !== targets) {
      this.halfRes?.destroy();
      this.halfRes = this.device.createTexture({
        label: 'sand half resolution',
        size: [Math.ceil(targets.width / 2), Math.ceil(targets.height / 2)],
        format: TARGET_FORMATS.hdr,
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
      });
      this.compositeGroup = this.device.createBindGroup({
        layout: this.composite.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: this.halfRes.createView() },
          { binding: 1, resource: targets.depth.createView() },
        ],
      });
    }
    if (this.boundTargets !== targets || this.boundShadowMap !== this.shadows.mapView) {
      this.boundTargets = targets;
      this.boundShadowMap = this.shadows.mapView;
      this.drawGroup = this.device.createBindGroup({
        layout: this.draw.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: frame.frameBuffer } },
          { binding: 1, resource: { buffer: this.particles } },
          { binding: 2, resource: { buffer: this.sky.lightBuffer } },
          { binding: 3, resource: { buffer: this.shadows.uniformBuffer } },
          { binding: 4, resource: this.shadows.mapView },
          { binding: 5, resource: this.shadows.sampler },
          { binding: 6, resource: targets.depth.createView() },
          { binding: 7, resource: this.detail.view },
          { binding: 8, resource: this.detail.sampler },
        ],
      });
    }

    const compute = encoder.beginComputePass({ label: 'sand simulate', timestampWrites: frame.profiler.writes('sand') });
    compute.setPipeline(this.simulate);
    compute.setBindGroup(0, this.simulateGroup);
    compute.dispatchWorkgroups(COUNT / WORKGROUP);
    compute.end();

    const pass = encoder.beginRenderPass({
      label: 'sand draw',
      colorAttachments: [{ view: this.halfRes!.createView(), clearValue: [0, 0, 0, 0], loadOp: 'clear', storeOp: 'store' }],
      timestampWrites: frame.profiler.writes('sand'),
    });
    pass.setPipeline(this.draw);
    pass.setBindGroup(0, this.drawGroup);
    pass.draw(4, COUNT);
    pass.end();

    const lay = encoder.beginRenderPass({
      label: 'sand composite',
      colorAttachments: [{ view: targets.hdr.createView(), loadOp: 'load', storeOp: 'store' }],
      timestampWrites: frame.profiler.writes('sand'),
    });
    lay.setPipeline(this.composite);
    lay.setBindGroup(0, this.compositeGroup);
    lay.draw(3);
    lay.end();
  }

  destroy(): void {
    this.particles.destroy();
    this.halfRes?.destroy();
  }
}
