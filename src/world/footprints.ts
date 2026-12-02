import { createShader } from '../gpu/resources';
import footprintsWgsl from '../shaders/terrain/footprints.wgsl?raw';

/** Distance between the left and the right foot across the path, in meters. */
export const STANCE = 0.18;
/** Side of the square map of footprints around the player, in texels, and the size of a texel in meters. */
const SIZE = 1024;
const TEXEL = 0.03;
/** Seconds the wind takes to refill most of a footprint. */
const REFILL_TIME = 150;
/** Frames between updates when there is nothing to stamp: the refill is slow, it can wait. */
const IDLE_FRAMES = 8;
const MAX_STAMPS = 2; // `stamps` in footprints.wgsl
const WORKGROUP = 8;

/** Constants for the shaders that write or read the footprint map. */
export const FOOTPRINT_WGSL = `
const FOOTPRINT_SIZE = ${SIZE};
const FOOTPRINT_TEXEL = ${TEXEL};
// Footprints are only kept this close to the player, in meters.
const FOOTPRINT_REACH = ${((SIZE * TEXEL) / 2 - 1.5).toFixed(2)};
`;

export interface Footprint {
  /** Where the foot landed, in world xz. */
  x: number;
  z: number;
  /** Unit direction of travel. */
  dirX: number;
  dirZ: number;
}

/** What the tracker needs from the walker. */
interface Stepper {
  position: [number, number, number];
  velocity: [number, number];
  stride: number;
}

/** Turns the walker's steps into footprints: one per step, left and right in turn. */
export class Footsteps {
  private taken: number;

  constructor(walker: Stepper) {
    this.taken = Math.floor(walker.stride);
  }

  /** Footprints made since the last call. */
  update(walker: Stepper): Footprint[] {
    const steps = Math.floor(walker.stride);
    const speed = Math.hypot(walker.velocity[0], walker.velocity[1]);
    const prints: Footprint[] = [];
    for (let step = this.taken + 1; step <= steps && speed > 0; step++) {
      const dirX = walker.velocity[0] / speed;
      const dirZ = walker.velocity[1] / speed;
      const side = ((step % 2 === 0 ? 1 : -1) * STANCE) / 2;
      prints.push({ x: walker.position[0] - dirZ * side, z: walker.position[2] + dirX * side, dirX, dirZ });
    }
    this.taken = steps;
    return prints;
  }
}

/**
 * Footprints pressed into the sand around the player, kept on the GPU as a small
 * height map that the sand shader reads. Two textures take turns: each update reads
 * one and writes the other.
 */
export class FootprintMap {
  /** The two maps; `current` is the index of the one holding the latest state. */
  readonly views: GPUTextureView[];
  current = 0;
  /** Linear, repeating sampler: the map wraps around the player. */
  readonly sampler: GPUSampler;

  private readonly textures: GPUTexture[];
  private readonly uniformBuffer: GPUBuffer;
  private readonly uniformData = new ArrayBuffer(64); // `Update` in footprints.wgsl
  private readonly pipeline: GPUComputePipeline;
  private readonly bindGroups: GPUBindGroup[];
  private pending: Footprint[] = [];
  private previousCenter?: [number, number];
  private elapsed = 0;
  private idleFrames = IDLE_FRAMES;

  constructor(private readonly device: GPUDevice) {
    this.textures = [0, 1].map((i) =>
      device.createTexture({
        label: `footprints ${i}`,
        size: [SIZE, SIZE],
        format: 'rgba16float',
        usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING,
      }),
    );
    this.views = this.textures.map((texture) => texture.createView());
    this.sampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear', addressModeU: 'repeat', addressModeV: 'repeat' });
    this.uniformBuffer = device.createBuffer({ size: this.uniformData.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.pipeline = device.createComputePipeline({
      label: 'footprints',
      layout: 'auto',
      compute: { module: createShader(device, 'footprints', FOOTPRINT_WGSL, footprintsWgsl) },
    });
    // bindGroups[i] reads map i and writes the other one.
    this.bindGroups = [0, 1].map((i) =>
      device.createBindGroup({
        layout: this.pipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: this.uniformBuffer } },
          { binding: 1, resource: this.views[i] },
          { binding: 2, resource: this.views[1 - i] },
        ],
      }),
    );
  }

  /** Queues footprints to be pressed into the map. */
  add(prints: Footprint[]): void {
    this.pending.push(...prints);
  }

  /** Compute step: stamps the queued footprints and lets the wind refill the old ones. */
  encode(encoder: GPUCommandEncoder, playerX: number, playerZ: number, dt: number): void {
    this.elapsed += dt;
    if (this.pending.length === 0 && ++this.idleFrames < IDLE_FRAMES) return;

    const center: [number, number] = [Math.round(playerX / TEXEL), Math.round(playerZ / TEXEL)];
    const stamps = this.pending.splice(0, MAX_STAMPS);
    new Int32Array(this.uniformData, 0, 4).set([...center, ...(this.previousCenter ?? center)]);
    new Float32Array(this.uniformData, 16, 1)[0] = Math.exp(-this.elapsed / REFILL_TIME);
    new Uint32Array(this.uniformData, 20, 1)[0] = stamps.length;
    new Float32Array(this.uniformData, 32, 8).set(stamps.flatMap((s) => [s.x, s.z, s.dirX, s.dirZ]));
    this.device.queue.writeBuffer(this.uniformBuffer, 0, this.uniformData);

    const pass = encoder.beginComputePass({ label: 'footprints' });
    pass.setPipeline(this.pipeline);
    pass.setBindGroup(0, this.bindGroups[this.current]);
    pass.dispatchWorkgroups(SIZE / WORKGROUP, SIZE / WORKGROUP);
    pass.end();

    this.current = 1 - this.current;
    this.previousCenter = center;
    this.elapsed = 0;
    this.idleFrames = 0;
  }

  destroy(): void {
    for (const texture of this.textures) texture.destroy();
    this.uniformBuffer.destroy();
  }
}
