import { DETAIL_DISTANCE, type WorldParams } from '../config/world';
import type { BuildRequest, BuildResult } from './builders/worker';
import { boundingSphere, MeshBuilder, VERTEX_BYTES, type Obstacle, type Vec3 } from './mesh';
import { parsePrefab, placedObstacles, type Placement } from './prefab';
import { POOL_RADIUS, sitesWithin, type Site } from './sites';

/**
 * A structure is built when the player comes this close, where the dust still takes most
 * of its contrast, and dropped past the second distance, in meters.
 */
const LOAD_DISTANCE = DETAIL_DISTANCE;
const KEEP_DISTANCE = DETAIL_DISTANCE + 400;

/** Where the models made in Blender are served from, as a full address: workers resolve relative ones against themselves. */
const MODELS_URL = new URL(`${import.meta.env.BASE_URL}models/`, document.baseURI).href;
/** Added to each mesh's bounding sphere: the wind moves the loosest parts this far (SWAY_REACH in vertex.wgsl), with room to spare. */
const SWAY_MARGIN = 0.5;

/** Vertex layout of world/mesh.ts, as `StructureVertex` in shaders/structures/vertex.wgsl. */
export const STRUCTURE_VERTEX_LAYOUT: GPUVertexBufferLayout = {
  arrayStride: VERTEX_BYTES,
  attributes: [
    { shaderLocation: 0, offset: 0, format: 'float32x3' },
    { shaderLocation: 1, offset: 12, format: 'float32x3' },
    { shaderLocation: 2, offset: 24, format: 'unorm8x4' },
    { shaderLocation: 3, offset: 28, format: 'unorm8x4' },
  ],
};

interface Loaded {
  vertices: GPUBuffer;
  indices: GPUBuffer;
  indexCount: number;
  obstacles: Obstacle[];
  /** A sphere around the whole mesh, in world space. */
  center: Vec3;
  radius: number;
}

/** The towers, camps, caves and oases around the player: has their meshes built as they come near and frees them behind. */
export class Structures {
  /** What the walker bumps into, among the structures loaded now. */
  obstacles: Obstacle[] = [];
  private readonly loaded = new Map<Site, Loaded>();
  /** Models set down on their own, outside any site, and whether each is near enough to be drawn. */
  private readonly lone: (Loaded & { x: number; z: number; near: boolean })[] = [];
  /** Sites whose mesh is being built. */
  private readonly pending = new Set<Site>();
  private readonly worker = new Worker(new URL('./builders/worker.ts', import.meta.url), { type: 'module' });
  private destroyed = false;

  constructor(
    private readonly device: GPUDevice,
    private readonly world: WorldParams,
  ) {
    this.worker.onmessage = (event: MessageEvent<BuildResult>) => this.receive(event.data);
  }

  /**
   * Sets a model down on its own, outside any site: the wreck the walk begins at. It is kept
   * for the whole walk, and drawn while the dust at the draw distance does not hide it.
   */
  async put(name: string, placement: Placement): Promise<void> {
    const response = await fetch(`${MODELS_URL}${name}.mesh`);
    if (!response.ok) throw new Error(`The model "${name}" did not load (${response.status})`);
    const prefab = parsePrefab(await response.arrayBuffer());
    if (this.destroyed) return;
    const mesh = new MeshBuilder();
    mesh.place(prefab, placement);
    const { vertices, indices } = mesh.build();
    this.lone.push({ ...this.upload(name, vertices, indices, placedObstacles(prefab, placement)), x: placement.x, z: placement.z, near: true });
    this.refreshObstacles();
  }

  /** CPU step: call every frame with the player's position. */
  update(x: number, z: number): void {
    const away = (site: { x: number; z: number }) => Math.hypot(site.x - x, site.z - z);
    for (const model of this.lone) model.near = away(model) < KEEP_DISTANCE;
    for (const [site, entry] of this.loaded) {
      if (away(site) <= KEEP_DISTANCE) continue;
      entry.vertices.destroy();
      entry.indices.destroy();
      this.loaded.delete(site);
      this.refreshObstacles();
    }
    // Nearest first, so what the player is looking at arrives before what is still in the haze.
    const missing = sitesWithin(x, z, this.world, LOAD_DISTANCE).filter((site) => !this.loaded.has(site) && !this.pending.has(site));
    for (const site of missing.sort((a, b) => away(a) - away(b))) {
      this.pending.add(site);
      this.worker.postMessage({ site, seed: this.world.seed, models: MODELS_URL } satisfies BuildRequest);
    }
  }

  /** Draws the loaded structures with the pipeline already set; `keep` can leave out those whose bounding sphere it rejects. */
  draw(pass: GPURenderPassEncoder, keep?: (center: Vec3, radius: number) => boolean): void {
    for (const entry of [...this.loaded.values(), ...this.lone.filter((model) => model.near)]) {
      if (keep && !keep(entry.center, entry.radius)) continue;
      pass.setVertexBuffer(0, entry.vertices);
      pass.setIndexBuffer(entry.indices, 'uint32');
      pass.drawIndexed(entry.indexCount);
    }
  }

  /**
   * The pools of the two loaded oases nearest to a point, each as (x, z, water height,
   * radius of the basin): `pools` in shaders/common/frame.wgsl. Zeros where there is none.
   */
  pools(x: number, z: number): number[] {
    const away = (site: Site) => Math.hypot(site.x - x, site.z - z);
    const oases = [...this.loaded.keys()].filter((site) => site.kind === 'oasis').sort((a, b) => away(a) - away(b));
    return [0, 1].flatMap((i) => (oases[i] ? [oases[i].x, oases[i].z, oases[i].water, POOL_RADIUS] : [0, 0, 0, 0]));
  }

  destroy(): void {
    this.destroyed = true;
    this.worker.terminate();
    for (const entry of [...this.loaded.values(), ...this.lone]) {
      entry.vertices.destroy();
      entry.indices.destroy();
    }
    this.loaded.clear();
    this.lone.length = 0;
  }

  /** A mesh came back from the worker: it goes to the GPU. */
  private receive({ site: built, vertices, indices, obstacles }: BuildResult): void {
    // The message carries a copy of the site; the map is keyed by the original.
    const site = [...this.pending].find((pending) => pending.x === built.x && pending.z === built.z);
    if (!site || this.destroyed) return;
    this.pending.delete(site);
    this.loaded.set(site, this.upload(site.kind, vertices, indices, obstacles));
    this.refreshObstacles();
  }

  /** Sends a built mesh to the GPU. */
  private upload(label: string, vertices: ArrayBuffer, indices: Uint32Array<ArrayBuffer>, obstacles: Obstacle[]): Loaded {
    const vertexBuffer = this.device.createBuffer({ label: `${label} vertices`, size: vertices.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
    const indexBuffer = this.device.createBuffer({ label: `${label} indices`, size: indices.byteLength, usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST });
    this.device.queue.writeBuffer(vertexBuffer, 0, vertices);
    this.device.queue.writeBuffer(indexBuffer, 0, indices);
    const { center, radius } = boundingSphere(vertices);
    return { vertices: vertexBuffer, indices: indexBuffer, indexCount: indices.length, obstacles, center, radius: radius + SWAY_MARGIN };
  }

  private refreshObstacles(): void {
    this.obstacles = [...this.loaded.values(), ...this.lone].flatMap((entry) => entry.obstacles);
  }
}
