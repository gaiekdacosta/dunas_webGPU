import { ATMOSPHERE_WGSL, type Sky } from '../atmosphere/sky';
import { CLOUDS_WGSL } from '../config/clouds';
import { DRAW_DISTANCE } from '../config/world';
import { createShader, TARGET_FORMATS, type RenderTargets } from '../gpu/resources';
import blownSandWgsl from '../shaders/common/blown-sand.wgsl?raw';
import brdfWgsl from '../shaders/common/brdf.wgsl?raw';
import frameWgsl from '../shaders/common/frame.wgsl?raw';
import fullscreenWgsl from '../shaders/common/fullscreen.wgsl?raw';
import noiseWgsl from '../shaders/common/noise.wgsl?raw';
import poolWgsl from '../shaders/common/pool.wgsl?raw';
import cloudCoverWgsl from '../shaders/sky/cloud-cover.wgsl?raw';
import cloudsWgsl from '../shaders/sky/clouds.wgsl?raw';
import lightingWgsl from '../shaders/post/lighting.wgsl?raw';
import { DETAIL_WGSL, type DetailNoise } from '../world/detail';
import { SITES_WGSL } from '../world/sites';
import { WIND_WGSL } from '../world/wind';
import { AIR_WGSL, type AirPass } from './air.pass';
import type { FrameContext, Pass } from './pass';
import type { ShadowsPass } from './shadows.pass';

/** Where the ground stops being drawn, for the shader that lets it give way to the sky before that. */
const DRAW_WGSL = `const DRAW_DISTANCE = ${DRAW_DISTANCE.toFixed(1)};\n`;

/**
 * Shades the G-buffer into the HDR scene color, draws the water of the pools and the sand
 * blowing over far ground, lays the air and its dust over it all and paints the sky behind.
 * On the lighter presets the clouds of that sky are marched first at half resolution
 * (`fs_clouds`): soft, and the most expensive part of the sky.
 */
export class LightingPass implements Pass {
  private device!: GPUDevice;
  private pipeline!: GPURenderPipeline;
  private cloudPipeline!: GPURenderPipeline;
  private cloudGroup?: GPUBindGroup;
  /** Light (rgb) and cover (a) of the clouds at half resolution; 1x1 when the preset marches them per pixel. */
  private cloudTexture?: GPUTexture;
  private boundClouds?: GPUTexture;
  /** One per history texture: water mirrors its surroundings as the frame before showed them. */
  private bindGroups: GPUBindGroup[] = [];
  private boundTargets?: RenderTargets;
  private boundShadowMap?: GPUTextureView;
  private boundAir?: GPUTextureView;

  constructor(
    private readonly sky: Sky,
    private readonly shadows: ShadowsPass,
    private readonly detail: DetailNoise,
    private readonly air: AirPass,
  ) {}

  init(device: GPUDevice): void {
    this.device = device;
    const module = createShader(device, 'lighting', WIND_WGSL, SITES_WGSL, DETAIL_WGSL, frameWgsl, fullscreenWgsl, noiseWgsl, ATMOSPHERE_WGSL, brdfWgsl, blownSandWgsl, poolWgsl, CLOUDS_WGSL, cloudCoverWgsl, cloudsWgsl, DRAW_WGSL, AIR_WGSL, lightingWgsl);
    this.pipeline = device.createRenderPipeline({
      label: 'lighting',
      layout: 'auto',
      vertex: { module },
      fragment: { module, entryPoint: 'fs', targets: [{ format: TARGET_FORMATS.hdr }] },
    });
    this.cloudPipeline = device.createRenderPipeline({
      label: 'clouds',
      layout: 'auto',
      vertex: { module },
      fragment: { module, entryPoint: 'fs_clouds', targets: [{ format: TARGET_FORMATS.hdr }] },
    });
  }

  encode(encoder: GPUCommandEncoder, frame: FrameContext): void {
    const { targets } = frame;
    const halfRes = frame.preset.halfResClouds;
    const [width, height] = halfRes ? [Math.ceil(targets.width / 2), Math.ceil(targets.height / 2)] : [1, 1];
    if (this.cloudTexture?.width !== width || this.cloudTexture.height !== height) {
      this.cloudTexture?.destroy();
      this.cloudTexture = this.device.createTexture({
        label: 'clouds half resolution',
        size: [width, height],
        format: TARGET_FORMATS.hdr,
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
      });
    }
    if (
      this.boundTargets !== targets ||
      this.boundShadowMap !== this.shadows.mapView ||
      this.boundAir !== this.air.scatterView ||
      this.boundClouds !== this.cloudTexture
    ) {
      this.boundTargets = targets;
      this.boundShadowMap = this.shadows.mapView;
      this.boundAir = this.air.scatterView;
      this.boundClouds = this.cloudTexture;
      this.cloudGroup = this.device.createBindGroup({
        layout: this.cloudPipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: frame.frameBuffer } },
          { binding: 4, resource: this.sky.transmittanceView },
          { binding: 7, resource: this.sky.lutSampler },
          { binding: 9, resource: { buffer: this.sky.lightBuffer } },
          { binding: 16, resource: this.detail.view },
          { binding: 17, resource: this.detail.sampler },
        ],
      });
      this.bindGroups = targets.history.map((history) =>
        this.device.createBindGroup({
          layout: this.pipeline.getBindGroupLayout(0),
          entries: [
            { binding: 0, resource: { buffer: frame.frameBuffer } },
            { binding: 1, resource: targets.albedo.createView() },
            { binding: 2, resource: targets.normal.createView() },
            { binding: 3, resource: targets.depth.createView() },
            { binding: 4, resource: this.sky.transmittanceView },
            { binding: 6, resource: this.sky.skyviewView },
            { binding: 7, resource: this.sky.lutSampler },
            { binding: 8, resource: this.sky.skySampler },
            { binding: 9, resource: { buffer: this.sky.lightBuffer } },
            { binding: 10, resource: this.shadows.mapView },
            { binding: 11, resource: this.shadows.sampler },
            { binding: 12, resource: { buffer: this.shadows.uniformBuffer } },
            { binding: 13, resource: targets.ao.createView() },
            { binding: 14, resource: this.sky.moonviewView },
            { binding: 15, resource: history.createView() },
            { binding: 16, resource: this.detail.view },
            { binding: 17, resource: this.detail.sampler },
            { binding: 18, resource: this.air.scatterView },
            { binding: 19, resource: this.air.throughView },
            { binding: 20, resource: this.cloudTexture!.createView() },
          ],
        }),
      );
    }

    if (halfRes) {
      const clouds = encoder.beginRenderPass({
        label: 'clouds',
        colorAttachments: [{ view: this.cloudTexture.createView(), loadOp: 'clear', storeOp: 'store' }],
        timestampWrites: frame.profiler.writes('lighting'),
      });
      clouds.setPipeline(this.cloudPipeline);
      clouds.setBindGroup(0, this.cloudGroup);
      clouds.draw(3);
      clouds.end();
    }

    const pass = encoder.beginRenderPass({
      label: 'lighting',
      colorAttachments: [{ view: targets.hdr.createView(), loadOp: 'clear', storeOp: 'store' }],
      timestampWrites: frame.profiler.writes('lighting'),
    });
    pass.setPipeline(this.pipeline);
    // The frame before is in the history texture anti-aliasing reads this frame, not the one it writes.
    pass.setBindGroup(0, this.bindGroups[1 - (frame.frameIndex % 2)]);
    pass.draw(3);
    pass.end();
  }

  destroy(): void {
    this.cloudTexture?.destroy();
  }
}
