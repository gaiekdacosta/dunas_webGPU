export type Vec3 = [number, number, number];

export interface CascadeInput {
  cameraPos: Vec3;
  /** Unit view direction. */
  forward: Vec3;
  fovY: number;
  aspect: number;
  /** Unit direction towards the sun. */
  sun: Vec3;
  /** View distances that bound the cascades: N cascades need N + 1 values. */
  splits: number[];
  /** Shadow map size, in texels. */
  resolution: number;
  /** How far towards the sun shadow casters are still captured, in meters. */
  casterRange: number;
}

export interface Cascade {
  /** Camera-relative world position -> shadow clip space (column-major). */
  matrix: Float32Array;
  /** World size of one shadow texel, in meters. */
  texel: number;
  /** World distance covered by the depth range 0..1, in meters. */
  range: number;
}

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/**
 * Fits one orthographic sun projection per frustum slice.
 * Each slice is wrapped in its bounding sphere and the projection is snapped to
 * whole texels in world space, so the shadows stay still while the camera moves or turns.
 */
export function fitCascades(input: CascadeInput): Cascade[] {
  const { cameraPos: cam, forward, sun, resolution } = input;

  // Light basis: z towards the sun. The sun never reaches the zenith, so world up is a safe reference.
  const xl = Math.hypot(sun[2], sun[0]);
  const x: Vec3 = [sun[2] / xl, 0, -sun[0] / xl];
  const y: Vec3 = [sun[1] * x[2], sun[2] * x[0] - sun[0] * x[2], -sun[1] * x[0]];

  const k2 = (1 + input.aspect ** 2) * Math.tan(input.fovY / 2) ** 2;
  const cascades: Cascade[] = [];
  for (let i = 0; i + 1 < input.splits.length; i++) {
    const n = input.splits[i];
    const f = input.splits[i + 1];

    // Smallest sphere around the slice, centered on the view axis.
    let distance = f;
    let radius = f * Math.sqrt(k2);
    if (k2 < (f - n) / (f + n)) {
      distance = 0.5 * (f + n) * (1 + k2);
      radius = 0.5 * Math.sqrt((f - n) ** 2 + 2 * (f * f + n * n) * k2 + (f + n) ** 2 * k2 * k2);
    }
    radius *= 1 + 2 / resolution; // room for the snapping below
    const texel = (2 * radius) / resolution;

    const center: Vec3 = [cam[0] + forward[0] * distance, cam[1] + forward[1] * distance, cam[2] + forward[2] * distance];
    const cx = Math.round(dot(center, x) / texel) * texel;
    const cy = Math.round(dot(center, y) / texel) * texel;
    const zMax = dot(center, sun) + radius + input.casterRange;
    // One extra radius behind the slice, so filters near its far side still find real depths.
    const range = 3 * radius + input.casterRange;

    cascades.push({
      texel,
      range,
      matrix: new Float32Array([
        x[0] / radius, y[0] / radius, -sun[0] / range, 0,
        x[1] / radius, y[1] / radius, -sun[1] / range, 0,
        x[2] / radius, y[2] / radius, -sun[2] / range, 0,
        (dot(cam, x) - cx) / radius, (dot(cam, y) - cy) / radius, (zMax - dot(cam, sun)) / range, 1,
      ]),
    });
  }
  return cascades;
}

/**
 * Whether a sphere (world center, radius in meters) can reach into a cascade's box, so it may
 * cast a shadow there. The box stretches towards the sun, so what stands far upsun still counts.
 */
export function sphereInCascade(matrix: Float32Array, cameraPos: Vec3, center: Vec3, radius: number): boolean {
  const p = [center[0] - cameraPos[0], center[1] - cameraPos[1], center[2] - cameraPos[2]];
  for (let row = 0; row < 3; row++) {
    const value = matrix[row] * p[0] + matrix[4 + row] * p[1] + matrix[8 + row] * p[2] + matrix[12 + row];
    const reach = radius * Math.hypot(matrix[row], matrix[4 + row], matrix[8 + row]);
    const low = row < 2 ? -1 : 0;
    if (value + reach < low || value - reach > 1) return false;
  }
  return true;
}
