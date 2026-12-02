import { DRAW_DISTANCE, TERRAIN, type WorldParams } from '../config/world';
import { createShader } from '../gpu/resources';
import noiseWgsl from '../shaders/common/noise.wgsl?raw';
import dunesWgsl from '../shaders/terrain/dunes.wgsl?raw';
import generateWgsl from '../shaders/terrain/generate.wgsl?raw';
import sitesWgsl from '../shaders/terrain/sites.wgsl?raw';
import { ChunkWindow } from './chunks';
import { clipmapIndices } from './clipmap';
import { SITE_TABLE_BYTES, siteCell, SITES_WGSL, siteTable } from './sites';

const TEX_SIZE = TERRAIN.chunkTexels * TERRAIN.windowChunks;
const JOB_WORDS = 6; // matches the `Job` struct in generate.wgsl
const MAX_JOBS = TERRAIN.levels * TERRAIN.windowChunks ** 2;
const WORKGROUP = 8;

/** Constants shared with every shader that reads the terrain clipmap. */
export const TERRAIN_WGSL = `
const LEVEL_COUNT = ${TERRAIN.levels}u;
const TEX_SIZE = ${TEX_SIZE};
const MESH_STEP = ${TERRAIN.meshStep};
const HALF_QUADS = ${TERRAIN.meshQuads / 2};
const DRAW_DISTANCE = ${DRAW_DISTANCE.toFixed(1)};
`;

/**
 * Terrain clipmap. Each level is a toroidal height + normal texture made of chunks
 * that are generated on the GPU as they enter the window around the camera, and is
 * drawn as one instance of a shared grid mesh displaced in the vertex shader.
 */
export class Terrain {
  readonly heightView: GPUTextureView;
  readonly normalView: GPUTextureView;
  /** Per-level mesh center and texel size (`Level` in gbuffer.wgsl). */
  readonly levelBuffer: GPUBuffer;
  private readonly indexBuffer: GPUBuffer;
  private readonly indexCount: number;
  /** Indices of a level's mesh without the middle that a finer level covers: they come first in the buffer. */
  private readonly ringIndexCount: number;
  readonly levelCount = TERRAIN.levels;

  private readonly heightTexture: GPUTexture;
  private readonly normalTexture: GPUTexture;
  private readonly worldBuffer: GPUBuffer;
  private readonly jobBuffer: GPUBuffer;
  /** Sites of the cells around the camera, for the generation shader (`SiteTable`). */
  private readonly siteBuffer: GPUBuffer;
  private siteCell = [NaN, NaN];
  private readonly pipeline: GPUComputePipeline;
  private readonly bindGroup: GPUBindGroup;
  private readonly windows = Array.from({ length: TERRAIN.levels }, () => new ChunkWindow(TERRAIN.windowChunks));
  private readonly jobData = new ArrayBuffer(MAX_JOBS * JOB_WORDS * 4);
  private readonly levelData = new ArrayBuffer(TERRAIN.levels * 16);
  private jobCount = 0;

  constructor(
    private readonly device: GPUDevice,
    private readonly world: WorldParams,
  ) {
    const size = [TEX_SIZE, TEX_SIZE, TERRAIN.levels];
    const usage = GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING;
    this.heightTexture = device.createTexture({ label: 'terrain height', size, format: 'r32float', usage });
    this.normalTexture = device.createTexture({ label: 'terrain normal', size, format: 'rgba16float', usage });
    this.heightView = this.heightTexture.createView({ dimension: '2d-array' });
    this.normalView = this.normalTexture.createView({ dimension: '2d-array' });

    const worldData = new ArrayBuffer(32);
    new Float32Array(worldData).set([...world.wind, world.duneWavelength, world.duneHeight]);
    new Uint32Array(worldData)[4] = world.seed;
    this.worldBuffer = device.createBuffer({ size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(this.worldBuffer, 0, worldData);

    this.jobBuffer = device.createBuffer({
      size: this.jobData.byteLength,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    this.siteBuffer = device.createBuffer({ size: SITE_TABLE_BYTES, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.levelBuffer = device.createBuffer({
      size: this.levelData.byteLength,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });

    this.pipeline = device.createComputePipeline({
      label: 'terrain generate',
      layout: 'auto',
      compute: { module: createShader(device, 'terrain generate', TERRAIN_WGSL, SITES_WGSL, noiseWgsl, dunesWgsl, sitesWgsl, generateWgsl) },
    });
    this.bindGroup = device.createBindGroup({
      layout: this.pipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.worldBuffer } },
        { binding: 1, resource: { buffer: this.jobBuffer } },
        { binding: 2, resource: this.heightView },
        { binding: 3, resource: this.normalView },
        { binding: 4, resource: { buffer: this.siteBuffer } },
      ],
    });

    const { indices, ringCount } = clipmapIndices(TERRAIN.meshQuads);
    this.indexCount = indices.length;
    this.ringIndexCount = ringCount;
    this.indexBuffer = device.createBuffer({ size: indices.byteLength, usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(this.indexBuffer, 0, indices);
  }

  /** CPU step: recenters every level on the camera and queues the chunks that entered it. */
  update(camX: number, camZ: number): void {
    // The chunks queued below read the sites around them: keep that table centered on the camera.
    const cell = siteCell(camX, camZ);
    if (cell[0] !== this.siteCell[0] || cell[1] !== this.siteCell[1]) {
      this.siteCell = cell;
      this.device.queue.writeBuffer(this.siteBuffer, 0, siteTable(camX, camZ, this.world));
    }

    const jobF32 = new Float32Array(this.jobData);
    const jobU32 = new Uint32Array(this.jobData);
    const levelI32 = new Int32Array(this.levelData);
    const levelF32 = new Float32Array(this.levelData);
    this.jobCount = 0;

    for (let level = 0; level < TERRAIN.levels; level++) {
      const texel = TERRAIN.baseTexel * 2 ** level;
      const chunk = texel * TERRAIN.chunkTexels;
      for (const job of this.windows[level].update(camX / chunk, camZ / chunk)) {
        const o = this.jobCount++ * JOB_WORDS;
        jobF32[o] = job.cx * chunk;
        jobF32[o + 1] = job.cz * chunk;
        jobF32[o + 2] = texel;
        jobU32[o + 3] = level;
        jobU32[o + 4] = job.slotX * TERRAIN.chunkTexels;
        jobU32[o + 5] = job.slotZ * TERRAIN.chunkTexels;
      }

      // Snap to even vertices so the mesh lines up with the next coarser level.
      const snap = texel * TERRAIN.meshStep * 2;
      levelI32[level * 4] = Math.round(camX / snap) * 2;
      levelI32[level * 4 + 1] = Math.round(camZ / snap) * 2;
      levelF32[level * 4 + 2] = texel;
    }

    this.device.queue.writeBuffer(this.levelBuffer, 0, this.levelData);
    if (this.jobCount > 0) {
      this.device.queue.writeBuffer(this.jobBuffer, 0, this.jobData, 0, this.jobCount * JOB_WORDS * 4);
    }
  }

  /** Compute step: generates the chunks queued by `update`. */
  encodeCompute(encoder: GPUCommandEncoder): void {
    if (this.jobCount === 0) return;
    const pass = encoder.beginComputePass({ label: 'terrain generate' });
    pass.setPipeline(this.pipeline);
    pass.setBindGroup(0, this.bindGroup);
    const groups = TERRAIN.chunkTexels / WORKGROUP;
    pass.dispatchWorkgroups(groups, groups, this.jobCount);
    pass.end();
    this.jobCount = 0;
  }

  /**
   * Draws the levels from `first` up, with the pipeline and the bind group already set: the
   * finest whole, each of the others as the ring the level before it leaves uncovered.
   */
  draw(pass: GPURenderPassEncoder, first = 0): void {
    pass.setIndexBuffer(this.indexBuffer, 'uint32');
    pass.drawIndexed(this.indexCount, 1, 0, 0, first);
    const under = this.levelCount - first - 1;
    if (under > 0) pass.drawIndexed(this.ringIndexCount, under, 0, 0, first + 1);
  }

  destroy(): void {
    this.heightTexture.destroy();
    this.normalTexture.destroy();
    this.worldBuffer.destroy();
    this.jobBuffer.destroy();
    this.siteBuffer.destroy();
    this.levelBuffer.destroy();
    this.indexBuffer.destroy();
  }
}
