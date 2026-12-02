import { DETAIL_DISTANCE, TERRAIN } from '../config/world';
import { createShader } from '../gpu/resources';
import frameWgsl from '../shaders/common/frame.wgsl?raw';
import clipmapWgsl from '../shaders/terrain/clipmap.wgsl?raw';
import shadowWgsl from '../shaders/terrain/shadow.wgsl?raw';
import structureShadowWgsl from '../shaders/structures/shadow.wgsl?raw';
import structureVertexWgsl from '../shaders/structures/vertex.wgsl?raw';
import { STRUCTURE_VERTEX_LAYOUT, type Structures } from '../world/structures';
import { TERRAIN_WGSL, type Terrain } from '../world/terrain';
import { fitCascades, sphereInCascade, type CascadeInput, type Vec3 } from './cascades';
import type { FrameContext, Pass } from './pass';

/** View distances that bound the four cascades, in meters. */
const SPLITS = [0.1, 30, 140, 700, DETAIL_DISTANCE];
const CASCADES = SPLITS.length - 1;
/** First cascade that is refreshed every other frame instead of every frame. */
const FAR_CASCADE = 2;
/** How far towards the sun dunes can still cast a shadow into a cascade, in meters. */
const CASTER_RANGE = 2 * DETAIL_DISTANCE;
const FORMAT = 'depth32float';
const CASCADE_BYTES = 80; // `CascadeDraw` in shadow.wgsl

/** Cascaded shadow maps of the key light (sun or moon): renders the shadow casters into each cascade. */
export class ShadowsPass implements Pass {
  /** All cascades as a depth texture array. Replaced when the shadow resolution changes. */
  mapView!: GPUTextureView;
  /** Comparison sampler for the shadow filter. */
  sampler!: GPUSampler;
  /** `Shadows` uniform for the lighting shader: cascade matrices, texel sizes and depth ranges. */
  uniformBuffer!: GPUBuffer;

  private device!: GPUDevice;
  private pipeline!: GPURenderPipeline;
  private map?: GPUTexture;
  /** One view per cascade, and the `CascadeDraw` uniform of each: for passes that add their own casters after this one. */
  layerViews: GPUTextureView[] = [];
  readonly cascadeBuffers: GPUBuffer[] = [];
  private bindGroups?: GPUBindGroup[];
  private structurePipeline!: GPURenderPipeline;
  private structureBindGroups?: GPUBindGroup[];
  private readonly firstLevels = new Array<number>(CASCADES).fill(0);
  private readonly uniformData = new Float32Array(CASCADES * 16 + 12);
  private readonly cascadeData = new ArrayBuffer(CASCADE_BYTES);
  /** Cascades refitted and drawn this frame. */
  readonly fresh = new Array<boolean>(CASCADES).fill(true);
  private frame = 0;
  /** This frame's fit of each fresh cascade and the camera it is relative to: structures outside a cascade are not drawn into it. */
  private readonly matrices: Float32Array[] = [];
  private cameraPos: Vec3 = [0, 0, 0];

  constructor(
    private readonly terrain: Terrain,
    private readonly structures: Structures,
  ) {}

  init(device: GPUDevice): void {
    this.device = device;
    for (let i = 0; i < CASCADES; i++) {
      this.cascadeBuffers.push(
        device.createBuffer({ size: CASCADE_BYTES, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }),
      );
    }
    this.sampler = device.createSampler({ compare: 'less-equal', magFilter: 'linear', minFilter: 'linear' });
    this.uniformBuffer = device.createBuffer({
      label: 'shadows',
      size: this.uniformData.byteLength,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });

    const module = createShader(device, 'terrain shadow', TERRAIN_WGSL, frameWgsl, clipmapWgsl, shadowWgsl);
    this.pipeline = device.createRenderPipeline({
      label: 'terrain shadow',
      layout: 'auto',
      vertex: { module },
      fragment: { module, targets: [] },
      primitive: { topology: 'triangle-list', cullMode: 'back' },
      depthStencil: { format: FORMAT, depthWriteEnabled: true, depthCompare: 'less', depthBiasSlopeScale: 2 },
    });

    this.structurePipeline = device.createRenderPipeline({
      label: 'structure shadow',
      layout: 'auto',
      vertex: { module: createShader(device, 'structure shadow', frameWgsl, structureVertexWgsl, structureShadowWgsl), buffers: [STRUCTURE_VERTEX_LAYOUT] },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil: { format: FORMAT, depthWriteEnabled: true, depthCompare: 'less', depthBiasSlopeScale: 2 },
    });
  }

  /** CPU step: fits the cascades to the camera and the light (`sun` is the key light direction). */
  update(view: Omit<CascadeInput, 'splits' | 'casterRange'>): void {
    const rebuilt = this.map?.width !== view.resolution;
    if (rebuilt) this.createMap(view.resolution);
    const cascades = fitCascades({ ...view, splits: SPLITS, casterRange: CASTER_RANGE });
    this.cameraPos = view.cameraPos;
    const frame = this.frame++;
    const quad = TERRAIN.baseTexel * TERRAIN.meshStep;
    cascades.forEach((cascade, i) => {
      // The far cascades cover hundreds of meters per texel row and change slowly: each one is
      // refreshed every other frame, in turns, and keeps its previous fit in between.
      this.fresh[i] = rebuilt || frame < CASCADES || i < FAR_CASCADE || (frame + i) % 2 === 0;
      if (!this.fresh[i]) return;
      this.matrices[i] = cascade.matrix;

      // Terrain finer than a shadow texel adds cost without adding detail.
      this.firstLevels[i] = Math.min(Math.max(Math.floor(Math.log2(cascade.texel / quad)), 0), TERRAIN.levels - 1);
      new Float32Array(this.cascadeData).set(cascade.matrix);
      new Uint32Array(this.cascadeData)[16] = this.firstLevels[i];
      this.device.queue.writeBuffer(this.cascadeBuffers[i], 0, this.cascadeData);

      this.uniformData.set(cascade.matrix, i * 16);
      this.uniformData[CASCADES * 16 + i] = cascade.texel;
      this.uniformData[CASCADES * 16 + 4 + i] = cascade.range;
    });
    this.uniformData[CASCADES * 16 + 8] = CASTER_RANGE;
    this.device.queue.writeBuffer(this.uniformBuffer, 0, this.uniformData);
  }

  encode(encoder: GPUCommandEncoder, frame: FrameContext): void {
    this.bindGroups ??= this.cascadeBuffers.map((buffer) =>
      this.device.createBindGroup({
        layout: this.pipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: frame.frameBuffer } },
          { binding: 1, resource: { buffer: this.terrain.levelBuffer } },
          { binding: 2, resource: this.terrain.heightView },
          { binding: 3, resource: { buffer } },
        ],
      }),
    );
    this.structureBindGroups ??= this.cascadeBuffers.map((buffer) =>
      this.device.createBindGroup({
        layout: this.structurePipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: frame.frameBuffer } },
          { binding: 1, resource: { buffer } },
        ],
      }),
    );

    for (let i = 0; i < CASCADES; i++) {
      if (!this.fresh[i]) continue;
      const pass = encoder.beginRenderPass({
        label: `shadow ${i}`,
        colorAttachments: [],
        depthStencilAttachment: {
          view: this.layerViews[i],
          depthClearValue: 1,
          depthLoadOp: 'clear',
          depthStoreOp: 'store',
        },
        timestampWrites: frame.profiler.writes('shadows'),
      });
      pass.setPipeline(this.pipeline);
      pass.setBindGroup(0, this.bindGroups[i]);
      this.terrain.draw(pass, this.firstLevels[i]);
      pass.setPipeline(this.structurePipeline);
      pass.setBindGroup(0, this.structureBindGroups[i]);
      const matrix = this.matrices[i];
      this.structures.draw(pass, (center, radius) => sphereInCascade(matrix, this.cameraPos, center, radius));
      pass.end();
    }
  }

  private createMap(resolution: number): void {
    this.map?.destroy();
    this.map = this.device.createTexture({
      label: 'shadow cascades',
      size: [resolution, resolution, CASCADES],
      format: FORMAT,
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    });
    this.mapView = this.map.createView({ dimension: '2d-array' });
    this.layerViews = Array.from({ length: CASCADES }, (_, i) =>
      this.map!.createView({ dimension: '2d', baseArrayLayer: i, arrayLayerCount: 1 }),
    );
  }

  destroy(): void {
    this.map?.destroy();
    this.uniformBuffer.destroy();
    for (const buffer of this.cascadeBuffers) buffer.destroy();
  }
}
