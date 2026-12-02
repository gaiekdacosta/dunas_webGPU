import { BOOK } from '../config/book';
import { RELICS } from '../config/relics';
import { EAGLES, MOUNTAINS, SNAKES } from '../config/wildlife';
import { createShader, TARGET_FORMATS } from '../gpu/resources';
import frameWgsl from '../shaders/common/frame.wgsl?raw';
import modelsWgsl from '../shaders/wildlife/models.wgsl?raw';
import type { Eagle } from '../wildlife/eagles';
import { placement } from '../wildlife/placement';
import { SPINE_POINTS, type Snakes } from '../wildlife/snakes';
import type { Lying } from '../world/book';
import { DETAIL_WGSL, type DetailNoise } from '../world/detail';
import { MeshBuilder } from '../world/mesh';
import type { MountainRange } from '../world/mountains';
import { parsePrefab } from '../world/prefab';
import type { Relic } from '../world/relics';
import { STRUCTURE_VERTEX_LAYOUT } from '../world/structures';
import type { FrameContext, Pass } from './pass';
import type { ShadowsPass } from './shadows.pass';

/** Models of one kind drawn at once, and all the spine points of the snakes: `Models` in shaders/wildlife/models.wgsl. */
const PLACES = EAGLES.maxInSight;
const SPINE_TOTAL = SNAKES.max * SPINE_POINTS;
const CONSTANTS = `const MODEL_PLACES = ${PLACES}; const MODEL_SPINE_POINTS = ${SPINE_POINTS}; const MODEL_SPINE_TOTAL = ${SPINE_TOTAL};`;
/** Offsets into `Models`, in floats, and its size. */
const SHAPE = 4;
const PLACED = 8;
const PLACED_FLOATS = 20;
const SPINE = PLACED + PLACES * PLACED_FLOATS;
const MODELS_FLOATS = SPINE + SPINE_TOTAL * 4;
/** `kind` in the shader. */
const KIND = { mountain: 0, eagle: 1, snake: 2, relic: 3 };
const SHADOW_FORMAT = 'depth32float';

type Vec3 = [number, number, number];

/** One model file and everywhere it is drawn this frame. */
interface Group {
  name: string;
  kind: number;
  /** False for what is too far to matter in the shadow cascades (the mountains). */
  shadow: boolean;
  data: Float32Array<ArrayBuffer>;
  count: number;
  buffer: GPUBuffer;
  bindGroup?: GPUBindGroup;
  mesh?: { vertices: GPUBuffer; indices: GPUBuffer; indexCount: number };
}

/**
 * Draws the models that are placed one by one: the mountain ranges around the horizon, the
 * eagles, the snakes, the relics and the book. Over the G-buffer, and all but the mountains into the
 * shadow cascades too.
 */
export class WildlifePass implements Pass {
  private device!: GPUDevice;
  private pipeline!: GPURenderPipeline;
  private shadowPipeline!: GPURenderPipeline;
  private placedLayout!: GPUBindGroupLayout;
  private cascadeLayout!: GPUBindGroupLayout;
  private cascadeGroups?: GPUBindGroup[];
  private groups: Group[] = [];
  private destroyed = false;

  constructor(
    private readonly shadows: ShadowsPass,
    private readonly detail: DetailNoise,
    private readonly ranges: MountainRange[],
  ) {}

  init(device: GPUDevice): void {
    this.device = device;
    this.placedLayout = device.createBindGroupLayout({
      label: 'placed models',
      entries: [
        { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: {} },
        { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: {} },
        { binding: 2, visibility: GPUShaderStage.FRAGMENT, sampler: {} },
        { binding: 3, visibility: GPUShaderStage.VERTEX, buffer: {} },
      ],
    });
    this.cascadeLayout = device.createBindGroupLayout({ label: 'placed models cascade', entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX, buffer: {} }] });
    const module = createShader(device, 'placed models', DETAIL_WGSL, frameWgsl, CONSTANTS, modelsWgsl);
    this.pipeline = device.createRenderPipeline({
      label: 'placed models gbuffer',
      layout: device.createPipelineLayout({ bindGroupLayouts: [this.placedLayout] }),
      vertex: { module, entryPoint: 'vs', buffers: [STRUCTURE_VERTEX_LAYOUT] },
      fragment: { module, entryPoint: 'fs', targets: [{ format: TARGET_FORMATS.albedo }, { format: TARGET_FORMATS.normal }] },
      // Feathers have no thickness to speak of: both sides are drawn.
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil: { format: TARGET_FORMATS.depth, depthWriteEnabled: true, depthCompare: 'greater' },
    });
    this.shadowPipeline = device.createRenderPipeline({
      label: 'placed models shadow',
      layout: device.createPipelineLayout({ bindGroupLayouts: [this.placedLayout, this.cascadeLayout] }),
      vertex: { module, entryPoint: 'vs_shadow', buffers: [STRUCTURE_VERTEX_LAYOUT] },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil: { format: SHADOW_FORMAT, depthWriteEnabled: true, depthCompare: 'less', depthBiasSlopeScale: 2 },
    });

    const names = [...new Set(this.ranges.map((range) => range.model))];
    this.groups = [
      ...names.map((name) => this.group(name, KIND.mountain, false)),
      this.group('eagle', KIND.eagle, true),
      this.group('snake', KIND.snake, true),
      ...RELICS.models.map((name) => this.group(name, KIND.relic, true)),
      // Drawn as a relic is: it stands still, and is not metal where it is not painted so.
      this.group(BOOK.model, KIND.relic, true),
    ];
    // The models are downloaded while the walk begins: each is drawn once it arrives.
    for (const group of this.groups) void this.load(group);
  }

  /**
   * CPU step: where everything is this frame. `camera`: the eye, in world space; the
   * mountains keep their distance from it. `relics`: the ones to draw. `book`: where it lies, if it does.
   */
  update(camera: Vec3, eagles: Eagle[], snakes: Snakes, relics: Relic[], book: Lying | null): void {
    for (const group of this.groups) {
      if (group.name === BOOK.model) {
        if (book) group.data.set(placement([book.x - camera[0], book.y - camera[1], book.z - camera[2]], book.yaw), PLACED);
        group.count = book ? 1 : 0;
      } else if (group.kind === KIND.mountain) {
        const ranges = this.ranges.filter((range) => range.model === group.name).slice(0, PLACES);
        ranges.forEach((range, i) => group.data.set(placement([range.x, MOUNTAINS.foot - camera[1], range.z], range.yaw, 0, range.scale), PLACED + i * PLACED_FLOATS));
        group.count = ranges.length;
      } else if (group.kind === KIND.eagle) {
        eagles.slice(0, PLACES).forEach((eagle, i) => {
          const at = PLACED + i * PLACED_FLOATS;
          group.data.set(placement([eagle.x - camera[0], eagle.y - camera[1], eagle.z - camera[2]], eagle.heading, eagle.bank), at);
          group.data.set([eagle.shoulder, eagle.wrist, EAGLES.tipCurl, 0], at + 16);
        });
        group.count = Math.min(eagles.length, PLACES);
      } else if (group.kind === KIND.relic) {
        const mine = relics.filter((relic) => RELICS.models[relic.model] === group.name).slice(0, PLACES);
        mine.forEach((relic, i) => group.data.set(placement([relic.x - camera[0], relic.y - camera[1], relic.z - camera[2]], relic.yaw, relic.lean, RELICS.scale), PLACED + i * PLACED_FLOATS));
        group.count = mine.length;
      } else {
        for (let i = 0; i < snakes.count; i++) group.data[PLACED + i * PLACED_FLOATS + 16] = i * SPINE_POINTS;
        for (let point = 0; point < snakes.count * SPINE_POINTS; point++) {
          for (let axis = 0; axis < 3; axis++) group.data[SPINE + point * 4 + axis] = snakes.spines[point * 4 + axis] - camera[axis];
        }
        group.count = snakes.count;
      }
    }
  }

  encode(encoder: GPUCommandEncoder, frame: FrameContext): void {
    const drawn = this.groups.filter((group) => group.mesh && group.count > 0);
    if (drawn.length === 0) return;
    for (const group of drawn) {
      this.device.queue.writeBuffer(group.buffer, 0, group.data);
      group.bindGroup ??= this.device.createBindGroup({
        layout: this.placedLayout,
        entries: [
          { binding: 0, resource: { buffer: group.buffer } },
          { binding: 1, resource: this.detail.view },
          { binding: 2, resource: this.detail.sampler },
          { binding: 3, resource: { buffer: frame.frameBuffer } },
        ],
      });
    }
    const draw = (pass: GPURenderPassEncoder, group: Group) => {
      pass.setBindGroup(0, group.bindGroup);
      pass.setVertexBuffer(0, group.mesh!.vertices);
      pass.setIndexBuffer(group.mesh!.indices, 'uint32');
      pass.drawIndexed(group.mesh!.indexCount, group.count);
    };

    const { targets } = frame;
    const pass = encoder.beginRenderPass({
      label: 'wildlife',
      colorAttachments: [
        { view: targets.albedo.createView(), loadOp: 'load', storeOp: 'store' },
        { view: targets.normal.createView(), loadOp: 'load', storeOp: 'store' },
      ],
      depthStencilAttachment: { view: targets.depth.createView(), depthLoadOp: 'load', depthStoreOp: 'store' },
      timestampWrites: frame.profiler.writes('wildlife'),
    });
    pass.setPipeline(this.pipeline);
    for (const group of drawn) draw(pass, group);
    pass.end();

    // The animals and the relics also go into the cascades the shadow pass has just drawn.
    const casters = drawn.filter((group) => group.shadow);
    if (casters.length === 0) return;
    this.cascadeGroups ??= this.shadows.cascadeBuffers.map((buffer) =>
      this.device.createBindGroup({ layout: this.cascadeLayout, entries: [{ binding: 0, resource: { buffer } }] }),
    );
    this.shadows.fresh.forEach((fresh, i) => {
      if (!fresh) return;
      const shadow = encoder.beginRenderPass({
        label: `wildlife shadow ${i}`,
        colorAttachments: [],
        depthStencilAttachment: { view: this.shadows.layerViews[i], depthLoadOp: 'load', depthStoreOp: 'store' },
      });
      shadow.setPipeline(this.shadowPipeline);
      shadow.setBindGroup(1, this.cascadeGroups![i]);
      for (const group of casters) draw(shadow, group);
      shadow.end();
    });
  }

  destroy(): void {
    this.destroyed = true;
    for (const group of this.groups) {
      group.buffer.destroy();
      group.mesh?.vertices.destroy();
      group.mesh?.indices.destroy();
    }
  }

  private group(name: string, kind: number, shadow: boolean): Group {
    const data = new Float32Array(MODELS_FLOATS);
    new Uint32Array(data.buffer)[0] = kind;
    const buffer = this.device.createBuffer({ label: `${name} placed`, size: data.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    return { name, kind, shadow, data, count: 0, buffer };
  }

  private async load(group: Group): Promise<void> {
    const response = await fetch(`${import.meta.env.BASE_URL}models/${group.name}.mesh`);
    if (!response.ok) throw new Error(`The model ${group.name} did not load (${response.status})`);
    const prefab = parsePrefab(await response.arrayBuffer());
    if (this.destroyed) return;
    // What the shader needs to know about the shape: where the wing bends, how long the snake is.
    const header = prefab.header as { shoulder?: number; wrist?: number; length?: number };
    const length = header.length ?? 1;
    group.data.set(group.kind === KIND.eagle ? [header.shoulder ?? 0, header.wrist ?? 0] : [length, SNAKES.length / length], SHAPE);
    const builder = new MeshBuilder();
    builder.place(prefab, { x: 0, y: 0, z: 0, yaw: 0 });
    const { vertices, indices } = builder.build();
    const vertexBuffer = this.device.createBuffer({ label: `${group.name} vertices`, size: vertices.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
    const indexBuffer = this.device.createBuffer({ label: `${group.name} indices`, size: indices.byteLength, usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST });
    this.device.queue.writeBuffer(vertexBuffer, 0, vertices);
    this.device.queue.writeBuffer(indexBuffer, 0, indices);
    group.mesh = { vertices: vertexBuffer, indices: indexBuffer, indexCount: indices.length };
  }
}
