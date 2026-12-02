import { describe, expect, it } from 'vitest';
import { fitCascades, sphereInCascade, type CascadeInput, type Vec3 } from './cascades';

const norm = (v: Vec3): Vec3 => {
  const l = Math.hypot(...v);
  return [v[0] / l, v[1] / l, v[2] / l];
};
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

const base: CascadeInput = {
  cameraPos: [1234.5, 80, -987.6],
  forward: norm([0.6, -0.2, -0.77]),
  fovY: Math.PI / 3,
  aspect: 16 / 9,
  sun: norm([0.5, 0.3, 0.2]),
  splits: [0.1, 30, 140, 700, 4000],
  resolution: 2048,
  casterRange: 6000,
};

/** Shadow clip coordinates of a world point for a cascade matrix (camera-relative, column-major). */
function project(m: Float32Array, world: Vec3, cam: Vec3): Vec3 {
  const p = [world[0] - cam[0], world[1] - cam[1], world[2] - cam[2]];
  const row = (r: number) => m[r] * p[0] + m[4 + r] * p[1] + m[8 + r] * p[2] + m[12 + r];
  return [row(0), row(1), row(2)];
}

describe('fitCascades', () => {
  it('contains every corner of each frustum slice', () => {
    const { cameraPos: cam, forward, splits } = base;
    const right = norm(cross(forward, [0, 1, 0]));
    const up = cross(right, forward);
    const tan = Math.tan(base.fovY / 2);
    const cascades = fitCascades(base);
    expect(cascades).toHaveLength(4);

    cascades.forEach((cascade, i) => {
      for (const d of [splits[i], splits[i + 1]]) {
        for (const sx of [-1, 1]) {
          for (const sy of [-1, 1]) {
            const corner = cam.map((c, k) => c + d * (forward[k] + sx * tan * base.aspect * right[k] + sy * tan * up[k])) as Vec3;
            const [x, y, z] = project(cascade.matrix, corner, cam);
            expect(Math.abs(x)).toBeLessThanOrEqual(1);
            expect(Math.abs(y)).toBeLessThanOrEqual(1);
            expect(z).toBeGreaterThan(0);
            expect(z).toBeLessThan(1);
          }
        }
      }
    });
  });

  it('moves in whole texels, so shadows do not shimmer when the camera moves or turns', () => {
    const point: Vec3 = [1250, 75, -1010];
    const moved: CascadeInput = { ...base, cameraPos: [1234.87, 80.11, -987.83], forward: norm([0.2, -0.1, -0.9]) };
    const a = fitCascades(base);
    const b = fitCascades(moved);
    for (let i = 0; i < a.length; i++) {
      const pa = project(a[i].matrix, point, base.cameraPos);
      const pb = project(b[i].matrix, point, moved.cameraPos);
      for (const axis of [0, 1]) {
        const texels = ((pa[axis] - pb[axis]) * base.resolution) / 2;
        expect(Math.abs(texels - Math.round(texels))).toBeLessThan(1e-3);
      }
    }
  });

  it('keeps rendering the ground one radius past the slice, away from the sun', () => {
    // Wide shadow filters read around the receiver: without this margin they would
    // hit the cleared part of the map and count it as a blocker.
    const { cameraPos: cam, forward, sun, splits } = base;
    fitCascades(base).forEach((cascade, i) => {
      const radius = (cascade.texel * base.resolution) / 2;
      const below = cam.map((c, k) => c + forward[k] * splits[i + 1] - sun[k] * 1.5 * radius) as Vec3;
      const depth = project(cascade.matrix, below, cam)[2];
      expect(depth).toBeGreaterThan(0);
      expect(depth).toBeLessThan(1);
    });
  });

  it('gives smaller depth to points closer to the sun', () => {
    const point: Vec3 = [1250, 75, -1010];
    const closer = point.map((c, k) => c + base.sun[k] * 10) as Vec3;
    for (const cascade of fitCascades(base)) {
      const gap = project(cascade.matrix, point, base.cameraPos)[2] - project(cascade.matrix, closer, base.cameraPos)[2];
      expect(gap).toBeGreaterThan(0);
      expect(gap * cascade.range).toBeCloseTo(10, 3); // depth maps back to meters through `range`
    }
  });
});

describe('sphereInCascade', () => {
  const cam = base.cameraPos;
  const along = (direction: Vec3, meters: number): Vec3 => cam.map((c, k) => c + direction[k] * meters) as Vec3;
  const right = norm(cross(base.forward, [0, 1, 0]));
  const cascades = fitCascades(base);

  it('keeps what stands inside the slice', () => {
    expect(sphereInCascade(cascades[0].matrix, cam, along(base.forward, 10), 3)).toBe(true);
  });

  it('drops what lies wholly to the side of a near cascade', () => {
    expect(sphereInCascade(cascades[0].matrix, cam, along(right, 500), 20)).toBe(false);
    expect(sphereInCascade(cascades[3].matrix, cam, along(right, 500), 20)).toBe(true);
  });

  it('keeps what only reaches into the cascade by its radius', () => {
    const m = cascades[0].matrix;
    const radius = (cascades[0].texel * base.resolution) / 2;
    // Across the light, from a point inside to past the edge of the cascade.
    const across = norm([m[0], m[4], m[8]]);
    const inside = along(base.forward, 10);
    const edge = (1 - project(m, inside, cam)[0]) * radius;
    const beyond = (meters: number) => inside.map((c, k) => c + across[k] * (edge + meters)) as Vec3;
    expect(sphereInCascade(m, cam, beyond(15), 20)).toBe(true);
    expect(sphereInCascade(m, cam, beyond(25), 20)).toBe(false);
  });

  it('keeps what stands far towards the sun, whose shadow can fall into the slice', () => {
    expect(sphereInCascade(cascades[0].matrix, cam, along(base.sun, 3000), 20)).toBe(true);
  });

  it('drops what lies past the far end of the depth range, away from the sun', () => {
    expect(sphereInCascade(cascades[0].matrix, cam, along(base.sun, -3000), 20)).toBe(false);
  });
});
