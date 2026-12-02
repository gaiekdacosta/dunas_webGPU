import { PREFAB_VERTEX_BYTES, type Placement, type Prefab } from './prefab';

export type Vec3 = [number, number, number];

/** Bytes per vertex: position and normal as floats, then color (rgb + roughness) and extra (sway, unused, light) as bytes. */
export const VERTEX_BYTES = 32;

/** What a surface is made of. */
export interface Surface {
  /** Albedo. */
  color: Vec3;
  /** 0 mirror .. 1 matte. Default 0.9. */
  roughness?: number;
  /** How much the wind moves it: 0 fixed .. 1 free. */
  sway?: number;
  /** Share of the light that reaches it: 1 in the open, lower inside cavities. */
  light?: number;
}

/** Something the walker cannot pass through: an upright cylinder. */
export interface Obstacle {
  x: number;
  z: number;
  radius: number;
}

export const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const scale = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
export const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const normalize = (a: Vec3): Vec3 => {
  const length = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / length, a[1] / length, a[2] / length];
};
export const mix = (a: Vec3, b: Vec3, t: number): Vec3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
/** Turns a vector about the vertical axis. */
export const turn = (a: Vec3, yaw: number): Vec3 => {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return [a[0] * c - a[2] * s, a[1], a[0] * s + a[2] * c];
};

/** A sphere around every vertex of a mesh packed by `MeshBuilder.build` (from its bounding box). */
export function boundingSphere(vertices: ArrayBuffer): { center: Vec3; radius: number } {
  const floats = new Float32Array(vertices);
  const low: Vec3 = [Infinity, Infinity, Infinity];
  const high: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (let at = 0; at < floats.length; at += VERTEX_BYTES / 4) {
    for (let k = 0; k < 3; k++) {
      low[k] = Math.min(low[k], floats[at + k]);
      high[k] = Math.max(high[k], floats[at + k]);
    }
  }
  return { center: scale(add(low, high), 0.5), radius: Math.hypot(high[0] - low[0], high[1] - low[1], high[2] - low[2]) / 2 };
}

/** Collects triangles in world space and packs them for the GPU. Winding does not matter: nothing is culled. */
export class MeshBuilder {
  private readonly positions: number[] = [];
  private readonly normals: number[] = [];
  private readonly attributes: number[] = []; // 8 bytes per vertex
  private readonly indices: number[] = [];

  vertex(p: Vec3, n: Vec3, s: Surface): number {
    this.positions.push(p[0], p[1], p[2]);
    this.normals.push(n[0], n[1], n[2]);
    const byte = (v: number) => Math.round(Math.min(Math.max(v, 0), 1) * 255);
    this.attributes.push(
      byte(s.color[0]), byte(s.color[1]), byte(s.color[2]), byte(s.roughness ?? 0.9),
      byte(s.sway ?? 0), 0, byte(s.light ?? 1), 0,
    );
    return this.positions.length / 3 - 1;
  }

  triangle(a: number, b: number, c: number): void {
    this.indices.push(a, b, c);
  }

  /** A flat polygon with its own vertices, shaded by its own plane. */
  face(points: Vec3[], s: Surface): void {
    const n = normalize(cross(sub(points[1], points[0]), sub(points[2], points[0])));
    const first = points.map((p) => this.vertex(p, n, s))[0];
    for (let i = 1; i + 1 < points.length; i++) this.triangle(first, first + i, first + i + 1);
  }

  /** A quad with a normal per corner, for curved surfaces built patch by patch; one surface for all of it or one per corner. */
  patch(points: [Vec3, Vec3, Vec3, Vec3], normals: [Vec3, Vec3, Vec3, Vec3], s: Surface | Surface[]): void {
    const surfaces = 'color' in s ? [s, s, s, s] : s;
    const first = this.vertex(points[0], normals[0], surfaces[0]);
    for (let i = 1; i < 4; i++) this.vertex(points[i], normals[i], surfaces[i]);
    this.triangle(first, first + 1, first + 2);
    this.triangle(first, first + 2, first + 3);
  }

  /** A tube along `path`, round and smooth, open at both ends. Each patch gets its own surface. */
  tube(path: Vec3[], radii: number[], sides: number, surfaceAt: (ring: number, side: number) => Surface): void {
    const rings = path.map((p, i) => {
      const tangent = normalize(sub(path[Math.min(i + 1, path.length - 1)], path[Math.max(i - 1, 0)]));
      const reference: Vec3 = Math.abs(tangent[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
      const u = normalize(cross(reference, tangent));
      const v = cross(tangent, u);
      return Array.from({ length: sides + 1 }, (_, j) => {
        const a = (j / sides) * Math.PI * 2;
        const normal = add(scale(u, Math.cos(a)), scale(v, Math.sin(a)));
        return { point: add(p, scale(normal, radii[i])), normal };
      });
    });
    for (let i = 0; i + 1 < rings.length; i++) {
      for (let j = 0; j < sides; j++) {
        const [a, b, c, d] = [rings[i][j], rings[i][j + 1], rings[i + 1][j + 1], rings[i + 1][j]];
        this.patch([a.point, b.point, c.point, d.point], [a.normal, b.normal, c.normal, d.normal], surfaceAt(i, j));
      }
    }
  }

  /** A box with flat faces. `half` are its half sizes; `yaw` turns it about the vertical and `tilt` tips it over. */
  box(center: Vec3, half: Vec3, yaw: number, s: Surface, tilt = 0): void {
    const corner = (x: number, y: number, z: number): Vec3 => {
      const tipped: Vec3 = [x * half[0], y * half[1] * Math.cos(tilt) - z * half[2] * Math.sin(tilt), y * half[1] * Math.sin(tilt) + z * half[2] * Math.cos(tilt)];
      return add(center, turn(tipped, yaw));
    };
    const faces: [number, number, number][][] = [
      [[-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]],
      [[1, -1, -1], [-1, -1, -1], [-1, 1, -1], [1, 1, -1]],
      [[1, -1, 1], [1, -1, -1], [1, 1, -1], [1, 1, 1]],
      [[-1, -1, -1], [-1, -1, 1], [-1, 1, 1], [-1, 1, -1]],
      [[-1, 1, 1], [1, 1, 1], [1, 1, -1], [-1, 1, -1]],
      [[-1, -1, -1], [1, -1, -1], [1, -1, 1], [-1, -1, 1]],
    ];
    for (const f of faces) this.face(f.map(([x, y, z]) => corner(x, y, z)), s);
  }

  /**
   * A closed lump: a sphere whose radius is scaled by `shape(direction)` in every direction.
   * Normals follow the resulting surface. `surfaceAt` gets the direction, the point and the scale there.
   * `opening` cuts a hole in it: for a direction inside the hole it returns the nearest direction
   * on its rim (null elsewhere), so the surface ends in a clean edge instead of a jagged one.
   */
  lump(
    center: Vec3,
    radii: Vec3,
    segments: number,
    shape: (direction: Vec3) => number,
    surfaceAt: (direction: Vec3, point: Vec3, factor: number) => Surface,
    opening?: (direction: Vec3) => Vec3 | null,
  ): void {
    const rings = Math.max(4, Math.round(segments * 0.6));
    const grid: { direction: Vec3; point: Vec3; open: boolean; surface: Surface }[][] = [];
    for (let i = 0; i <= rings; i++) {
      const polar = (i / rings) * Math.PI;
      grid.push(
        Array.from({ length: segments + 1 }, (_, j) => {
          const a = (j / segments) * Math.PI * 2;
          const round: Vec3 = [Math.sin(polar) * Math.cos(a), Math.cos(polar), Math.sin(polar) * Math.sin(a)];
          const rim = opening?.(round) ?? null;
          const direction = rim ?? round;
          const factor = shape(direction);
          const point: Vec3 = [center[0] + direction[0] * radii[0] * factor, center[1] + direction[1] * radii[1] * factor, center[2] + direction[2] * radii[2] * factor];
          return { direction, point, open: rim !== null, surface: surfaceAt(direction, point, factor) };
        }),
      );
    }
    const normalAt = (i: number, j: number): Vec3 => {
      const along = sub(grid[i][(j + 1) % segments].point, grid[i][(j + segments - 1) % segments].point);
      const down = sub(grid[Math.min(i + 1, rings)][j % segments].point, grid[Math.max(i - 1, 0)][j % segments].point);
      const n = cross(along, down);
      // Where the grid collapses (the poles, the rim of an opening) fall back to the direction itself. Always point outwards.
      const out = grid[i][j % segments].direction;
      if (i === 0 || i === rings || Math.hypot(n[0], n[1], n[2]) < 1e-9) return normalize(out);
      return n[0] * out[0] + n[1] * out[1] + n[2] * out[2] < 0 ? normalize(scale(n, -1)) : normalize(n);
    };
    for (let i = 0; i < rings; i++) {
      for (let j = 0; j < segments; j++) {
        const corners = [grid[i][j], grid[i][j + 1], grid[i + 1][j + 1], grid[i + 1][j]];
        if (corners.every((corner) => corner.open)) continue;
        this.patch(
          corners.map((c) => c.point) as [Vec3, Vec3, Vec3, Vec3],
          [normalAt(i, j), normalAt(i, j + 1), normalAt(i + 1, j + 1), normalAt(i + 1, j)],
          corners.map((c) => c.surface),
        );
      }
    }
  }

  /** Adds a model made in Blender, placed in the world. */
  place(prefab: Prefab, { x, y, z, yaw, scale = 1, tint, up = [0, 1, 0] }: Placement): void {
    const first = this.positions.length / 3;
    const [c, s] = [Math.cos(yaw), Math.sin(yaw)];
    // The shortest turn that takes the vertical to `up`, applied after the yaw.
    const [ux, uy, uz] = up;
    const [lxx, lzz, lxz] = [1 - (ux * ux) / (1 + uy), 1 - (uz * uz) / (1 + uy), (-ux * uz) / (1 + uy)];
    const lean = (vx: number, vy: number, vz: number): Vec3 => [lxx * vx + ux * vy + lxz * vz, uy * vy - ux * vx - uz * vz, lxz * vx + uz * vy + lzz * vz];
    const { floats, signed, bytes } = prefab;
    for (let v = 0; v < prefab.vertexCount; v++) {
      const [px, py, pz] = [floats[v * 6] * scale, floats[v * 6 + 1] * scale, floats[v * 6 + 2] * scale];
      const p = lean(px * c - pz * s, py, px * s + pz * c);
      this.positions.push(x + p[0], y + p[1], z + p[2]);
      const at = v * PREFAB_VERTEX_BYTES;
      const [nx, ny, nz] = [signed[at + 12], signed[at + 13], signed[at + 14]];
      const length = Math.hypot(nx, ny, nz) || 1;
      this.normals.push(...lean((nx * c - nz * s) / length, ny / length, (nx * s + nz * c) / length));
      const shade = (k: number) => (tint ? Math.min(Math.round(bytes[at + 16 + k] * tint[k]), 255) : bytes[at + 16 + k]);
      this.attributes.push(shade(0), shade(1), shade(2), bytes[at + 19], bytes[at + 15], 0, bytes[at + 20], 0);
    }
    for (const index of prefab.indices) this.indices.push(first + index);
  }

  /** Packs the mesh for the GPU. */
  build(): { vertices: ArrayBuffer; indices: Uint32Array<ArrayBuffer> } {
    const count = this.positions.length / 3;
    const vertices = new ArrayBuffer(count * VERTEX_BYTES);
    const floats = new Float32Array(vertices);
    const bytes = new Uint8Array(vertices);
    for (let v = 0; v < count; v++) {
      for (let k = 0; k < 3; k++) {
        floats[v * 8 + k] = this.positions[v * 3 + k];
        floats[v * 8 + 3 + k] = this.normals[v * 3 + k];
      }
      for (let k = 0; k < 8; k++) bytes[v * VERTEX_BYTES + 24 + k] = this.attributes[v * 8 + k];
    }
    return { vertices, indices: new Uint32Array(this.indices) };
  }
}
