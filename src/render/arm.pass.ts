import { mat4, type Mat4 } from 'wgpu-matrix';
import { createShader, TARGET_FORMATS } from '../gpu/resources';
import { armMesh, COMPASS_PARTS, compassShape, DIAL } from '../player/arm';
import type { Item } from '../player/left-arm';
import frameWgsl from '../shaders/common/frame.wgsl?raw';
import armWgsl from '../shaders/player/arm.wgsl?raw';
import { DETAIL_WGSL, type DetailNoise } from '../world/detail';
import { STRUCTURE_VERTEX_LAYOUT } from '../world/structures';
import type { FrameContext, Pass } from './pass';

const UNIFORM_FLOATS = 28; // `Arm` struct in shaders/player/arm.wgsl
const CONSTANTS = `const DIAL_HEIGHT = ${DIAL.height}; const DIAL_RADIUS = ${DIAL.radius};
const PART_BRASS = ${COMPASS_PARTS.brass / 2}; const PART_LID = ${(COMPASS_PARTS.brass + COMPASS_PARTS.lid) / 2}; const PART_DIAL = ${(COMPASS_PARTS.lid + COMPASS_PARTS.dial) / 2};`;
/** The model of the arm for each thing it shows (public/models/<name>.mesh). */
const MODELS: Record<Item, string> = { watch: 'arm', compass: 'compass' };

/** The arm as it is drawn in a frame. */
export interface HeldArm {
  /** Arm space to world space, relative to the camera. */
  model: Mat4;
  item: Item;
  /** The compass: the angle of its needle on the dial and how far its lid has opened, in radians. */
  needle: number;
  lid: number;
}

interface Mesh {
  vertices: GPUBuffer;
  indices: GPUBuffer;
  indexCount: number;
}

/** Draws the player's forearm over the G-buffer while it is raised: the wristwatch, or the hand with the compass. */
export class ArmPass implements Pass {
  /**
   * For temporal anti-aliasing: takes a point of the arm (world space relative to the camera)
   * to where it was on screen in the previous frame. The arm moves with the view, so the
   * reprojection of the still world does not apply to it.
   */
  heldBuffer!: GPUBuffer;
  private device!: GPUDevice;
  private pipeline!: GPURenderPipeline;
  private uniformBuffer!: GPUBuffer;
  private bindGroup?: GPUBindGroup;
  private readonly meshes: Partial<Record<Item, Mesh>> = {};
  private item: Item = 'watch';
  private destroyed = false;
  private readonly uniforms = new Float32Array(UNIFORM_FLOATS);
  private visible = false;
  private previousModel: Mat4 | null = null;
  private held = mat4.identity();

  constructor(private readonly detail: DetailNoise) {}

  init(device: GPUDevice): void {
    this.device = device;
    const module = createShader(device, 'arm gbuffer', DETAIL_WGSL, frameWgsl, CONSTANTS, armWgsl);
    this.pipeline = device.createRenderPipeline({
      label: 'arm gbuffer',
      layout: 'auto',
      vertex: { module, buffers: [STRUCTURE_VERTEX_LAYOUT] },
      fragment: { module, targets: [{ format: TARGET_FORMATS.albedo }, { format: TARGET_FORMATS.normal }] },
      // The sleeve is seen from the inside at its opening: both sides are drawn.
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil: { format: TARGET_FORMATS.depth, depthWriteEnabled: true, depthCompare: 'greater' },
    });
    this.uniformBuffer = device.createBuffer({ label: 'arm uniforms', size: this.uniforms.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.heldBuffer = device.createBuffer({ label: 'arm reprojection', size: 64, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });

    // The models are downloaded while the walk begins: until one arrives it is not drawn.
    void this.load(device, 'watch');
    void this.load(device, 'compass');
  }

  private async load(device: GPUDevice, item: Item): Promise<void> {
    const response = await fetch(`${import.meta.env.BASE_URL}models/${MODELS[item]}.mesh`);
    if (!response.ok) throw new Error(`The model of the arm (${MODELS[item]}) did not load (${response.status})`);
    const data = armMesh(await response.arrayBuffer());
    if (this.destroyed) return;
    if (item === 'compass') {
      const { face, hinge } = compassShape(data.header);
      this.uniforms.set(face, 20);
      this.uniforms.set(hinge, 24);
    }
    const vertices = device.createBuffer({ label: `${MODELS[item]} vertices`, size: data.vertices.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
    const indices = device.createBuffer({ label: `${MODELS[item]} indices`, size: data.indices.byteLength, usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(vertices, 0, data.vertices);
    device.queue.writeBuffer(indices, 0, data.indices);
    this.meshes[item] = { vertices, indices, indexCount: data.indices.length };
  }

  /**
   * CPU step: `held` is the arm as it is now, or null while it hangs out of sight.
   * `keyLight` points to the light that casts shadows and `previousViewProj` is the
   * view-projection of the previous frame, without jitter.
   */
  update(held: HeldArm | null, keyLight: [number, number, number], previousViewProj: Mat4): void {
    const model = held?.model ?? null;
    this.visible = held !== null;
    if (held && model) {
      this.item = held.item;
      this.uniforms.set(model, 0);
      this.uniforms.set(keyLight, 16);
      this.uniforms[19] = held.needle;
      this.uniforms[26] = held.lid;
      // Back to arm space, then out again as the arm was placed in the previous frame.
      this.held = mat4.multiply(mat4.multiply(previousViewProj, this.previousModel ?? model), mat4.inverse(model));
    }
    this.previousModel = model;
  }

  encode(encoder: GPUCommandEncoder, frame: FrameContext): void {
    const mesh = this.meshes[this.item];
    if (!this.visible || !mesh) return;
    this.device.queue.writeBuffer(this.uniformBuffer, 0, this.uniforms);
    this.device.queue.writeBuffer(this.heldBuffer, 0, this.held);
    this.bindGroup ??= this.device.createBindGroup({
      layout: this.pipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: frame.frameBuffer } },
        { binding: 1, resource: { buffer: this.uniformBuffer } },
        { binding: 2, resource: this.detail.view },
        { binding: 3, resource: this.detail.sampler },
      ],
    });

    const { targets } = frame;
    const pass = encoder.beginRenderPass({
      label: 'arm',
      colorAttachments: [
        { view: targets.albedo.createView(), loadOp: 'load', storeOp: 'store' },
        { view: targets.normal.createView(), loadOp: 'load', storeOp: 'store' },
      ],
      depthStencilAttachment: { view: targets.depth.createView(), depthLoadOp: 'load', depthStoreOp: 'store' },
      timestampWrites: frame.profiler.writes('arm'),
    });
    pass.setPipeline(this.pipeline);
    pass.setBindGroup(0, this.bindGroup);
    pass.setVertexBuffer(0, mesh.vertices);
    pass.setIndexBuffer(mesh.indices, 'uint32');
    pass.drawIndexed(mesh.indexCount);
    pass.end();
  }

  destroy(): void {
    this.destroyed = true;
    for (const mesh of Object.values(this.meshes)) {
      mesh.vertices.destroy();
      mesh.indices.destroy();
    }
    this.uniformBuffer.destroy();
    this.heldBuffer.destroy();
  }
}
