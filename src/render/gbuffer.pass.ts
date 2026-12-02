import { ATMOSPHERE_WGSL, type Sky } from '../atmosphere/sky';
import { DETAIL_DISTANCE } from '../config/world';
import { createShader, TARGET_FORMATS } from '../gpu/resources';
import frameWgsl from '../shaders/common/frame.wgsl?raw';
import poolWgsl from '../shaders/common/pool.wgsl?raw';
import clipmapWgsl from '../shaders/terrain/clipmap.wgsl?raw';
import terrainWgsl from '../shaders/terrain/gbuffer.wgsl?raw';
import sandWgsl from '../shaders/terrain/sand.wgsl?raw';
import structureWgsl from '../shaders/structures/gbuffer.wgsl?raw';
import structureVertexWgsl from '../shaders/structures/vertex.wgsl?raw';
import { DETAIL_WGSL, type DetailNoise } from '../world/detail';
import { FOOTPRINT_WGSL, type FootprintMap } from '../world/footprints';
import { SITES_WGSL } from '../world/sites';
import { STRUCTURE_VERTEX_LAYOUT, type Structures } from '../world/structures';
import { TERRAIN_WGSL, type Terrain } from '../world/terrain';
import type { FrameContext, Pass } from './pass';

/** Distances over which a structure dissolves into view, in meters: it is all there well before the one at which it is built. */
const STRUCTURE_SIGHT_WGSL = `const STRUCTURE_SIGHT = vec2f(${(0.8 * DETAIL_DISTANCE).toFixed(1)}, ${(0.95 * DETAIL_DISTANCE).toFixed(1)});\n`;

/** Draws opaque geometry (albedo, normal, depth) for deferred lighting. */
export class GBufferPass implements Pass {
  private device!: GPUDevice;
  private pipeline!: GPURenderPipeline;
  private normalSampler!: GPUSampler;
  /** One per footprint map: they take turns holding the latest state. */
  private bindGroups?: GPUBindGroup[];
  private structurePipeline!: GPURenderPipeline;
  private structureBindGroup?: GPUBindGroup;

  constructor(
    private readonly terrain: Terrain,
    private readonly sky: Sky,
    private readonly detail: DetailNoise,
    private readonly footprints: FootprintMap,
    private readonly structures: Structures,
  ) {}

  init(device: GPUDevice): void {
    this.device = device;
    this.normalSampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear', addressModeU: 'repeat', addressModeV: 'repeat' });
    const module = createShader(device, 'terrain gbuffer', TERRAIN_WGSL, SITES_WGSL, DETAIL_WGSL, FOOTPRINT_WGSL, frameWgsl, ATMOSPHERE_WGSL, clipmapWgsl, poolWgsl, sandWgsl, terrainWgsl);
    this.pipeline = device.createRenderPipeline({
      label: 'terrain gbuffer',
      layout: 'auto',
      vertex: { module },
      fragment: { module, targets: [{ format: TARGET_FORMATS.albedo }, { format: TARGET_FORMATS.normal }] },
      primitive: { topology: 'triangle-list', cullMode: 'back' },
      // Reversed Z: near = 1, far = 0.
      depthStencil: { format: TARGET_FORMATS.depth, depthWriteEnabled: true, depthCompare: 'greater' },
    });

    const structureModule = createShader(device, 'structure gbuffer', STRUCTURE_SIGHT_WGSL, DETAIL_WGSL, frameWgsl, structureVertexWgsl, structureWgsl);
    this.structurePipeline = device.createRenderPipeline({
      label: 'structure gbuffer',
      layout: 'auto',
      vertex: { module: structureModule, buffers: [STRUCTURE_VERTEX_LAYOUT] },
      fragment: { module: structureModule, targets: [{ format: TARGET_FORMATS.albedo }, { format: TARGET_FORMATS.normal }] },
      // Cloth and leaves have no thickness: both sides are drawn.
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil: { format: TARGET_FORMATS.depth, depthWriteEnabled: true, depthCompare: 'greater' },
    });
  }

  encode(encoder: GPUCommandEncoder, frame: FrameContext): void {
    this.bindGroups ??= this.footprints.views.map((footprints) =>
      this.device.createBindGroup({
        layout: this.pipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: frame.frameBuffer } },
          { binding: 1, resource: { buffer: this.terrain.levelBuffer } },
          { binding: 2, resource: this.terrain.heightView },
          { binding: 3, resource: this.terrain.normalView },
          { binding: 4, resource: this.normalSampler },
          { binding: 5, resource: this.detail.view },
          { binding: 6, resource: this.detail.sampler },
          { binding: 7, resource: { buffer: this.sky.lightBuffer } },
          { binding: 8, resource: footprints },
          { binding: 9, resource: this.footprints.sampler },
        ],
      }),
    );
    this.structureBindGroup ??= this.device.createBindGroup({
      layout: this.structurePipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: frame.frameBuffer } },
        { binding: 1, resource: this.detail.view },
        { binding: 2, resource: this.detail.sampler },
      ],
    });

    const { targets } = frame;
    const pass = encoder.beginRenderPass({
      label: 'gbuffer',
      colorAttachments: [
        { view: targets.albedo.createView(), loadOp: 'clear', storeOp: 'store' },
        { view: targets.normal.createView(), loadOp: 'clear', storeOp: 'store' },
      ],
      depthStencilAttachment: {
        view: targets.depth.createView(),
        depthClearValue: 0,
        depthLoadOp: 'clear',
        depthStoreOp: 'store',
      },
      timestampWrites: frame.profiler.writes('gbuffer'),
    });
    pass.setPipeline(this.pipeline);
    pass.setBindGroup(0, this.bindGroups[this.footprints.current]);
    this.terrain.draw(pass);
    pass.setPipeline(this.structurePipeline);
    pass.setBindGroup(0, this.structureBindGroup);
    this.structures.draw(pass);
    pass.end();
  }
}
