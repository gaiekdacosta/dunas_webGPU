// Models made in Blender (assets/blender) and exported to public/models: how the game reads
// them. The layout of a file is written by `export` in assets/blender/common.py.
import type { Obstacle, Vec3 } from './mesh';

const MAGIC = 0x48534d44; // 'DMSH'
/** Bytes per vertex in a file: position (3 floats), normal (3 signed bytes) and sway, color (rgb) and roughness, light and padding. */
export const PREFAB_VERTEX_BYTES = 24;

export interface Prefab {
  vertexCount: number;
  /** The vertices as stored, seen as floats (6 per vertex: the first 3 are the position) and as bytes. */
  floats: Float32Array;
  signed: Int8Array;
  bytes: Uint8Array;
  indices: Uint16Array | Uint32Array;
  /** How far from its own origin the model reaches over the ground, in meters. */
  radius: number;
  /** What the walker bumps into, around the model's own origin. */
  obstacles: Obstacle[];
  /** Everything its header says, for models that carry more (the arm has its watch face). */
  header: Record<string, unknown>;
}

/** Where a model goes in the world. */
export interface Placement {
  x: number;
  y: number;
  z: number;
  /** Turn about the vertical, in radians: a quarter turn takes the model's +x to +z. */
  yaw: number;
  scale?: number;
  /** Multiplies its colors. */
  tint?: Vec3;
  /** Where its own vertical points once placed, as a unit vector: the model leans that way after the turn. Default: straight up. */
  up?: Vec3;
}

/** Reads a model file. */
export function parsePrefab(data: ArrayBuffer): Prefab {
  const view = new DataView(data);
  if (data.byteLength < 8 || view.getUint32(0, true) !== MAGIC) throw new Error('Not a model file');
  const headerBytes = view.getUint32(4, true);
  const header = JSON.parse(new TextDecoder().decode(new Uint8Array(data, 8, headerBytes))) as Record<string, unknown> & {
    vertices: number;
    indices: number;
    indexBytes: number;
    obstacles: [number, number, number][];
  };
  const start = 8 + headerBytes;
  const size = header.vertices * PREFAB_VERTEX_BYTES;
  const floats = new Float32Array(data, start, size / 4);
  let reach = 0;
  for (let v = 0; v < header.vertices; v++) reach = Math.max(reach, floats[v * 6] ** 2 + floats[v * 6 + 2] ** 2);
  return {
    vertexCount: header.vertices,
    radius: Math.sqrt(reach),
    floats,
    signed: new Int8Array(data, start, size),
    bytes: new Uint8Array(data, start, size),
    indices: header.indexBytes === 2 ? new Uint16Array(data, start + size, header.indices) : new Uint32Array(data, start + size, header.indices),
    obstacles: header.obstacles.map(([x, z, radius]) => ({ x, z, radius })),
    header,
  };
}

/** The obstacles of a model placed in the world. */
export function placedObstacles(prefab: Prefab, { x, z, yaw, scale = 1 }: Placement): Obstacle[] {
  const [c, s] = [Math.cos(yaw) * scale, Math.sin(yaw) * scale];
  return prefab.obstacles.map((o) => ({ x: x + o.x * c - o.z * s, z: z + o.x * s + o.z * c, radius: o.radius * scale }));
}
