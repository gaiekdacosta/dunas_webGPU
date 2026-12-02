// Builds the mesh of a structure off the main thread: a village takes tens of milliseconds,
// which would stall the walk for several frames every time one comes into range.
import { MeshBuilder, type Obstacle } from '../mesh';
import { parsePrefab } from '../prefab';
import type { Site } from '../sites';
import { buildSite, PREFAB_NAMES, type Prefabs } from './index';

export interface BuildRequest {
  site: Site;
  seed: number;
  /** Address of the folder the models are served from. The worker cannot tell: its own address is not the page's. */
  models: string;
}

export interface BuildResult {
  site: Site;
  vertices: ArrayBuffer;
  indices: Uint32Array<ArrayBuffer>;
  obstacles: Obstacle[];
}

// The project is typed for the page, not for workers: this is the part of the worker scope used here.
const scope = self as unknown as { onmessage: (event: MessageEvent<BuildRequest>) => void; postMessage(result: BuildResult, transfer: Transferable[]): void };

/** The models made in Blender, downloaded once, when the first structure is asked for. */
let prefabs: Promise<Prefabs> | undefined;
const download = (models: string): Promise<Prefabs> =>
  Promise.all(
    PREFAB_NAMES.map(async (name) => {
      const response = await fetch(`${models}${name}.mesh`);
      if (!response.ok) throw new Error(`The model "${name}" did not load (${response.status})`);
      return [name, parsePrefab(await response.arrayBuffer())] as const;
    }),
  ).then((loaded) => Object.fromEntries(loaded) as Prefabs);

scope.onmessage = async ({ data: { site, seed, models } }) => {
  prefabs ??= download(models);
  const mesh = new MeshBuilder();
  const obstacles = buildSite(mesh, site, seed, await prefabs);
  const built = mesh.build();
  scope.postMessage({ site, obstacles, ...built }, [built.vertices, built.indices.buffer]);
};
