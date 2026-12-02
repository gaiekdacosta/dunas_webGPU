import { type Condition, lightDirection } from './dataset';

/** Fixed conditions of the error grid (neural.html?grid): the dataset draws its own at random, so none is in it. */
export const GRID = {
  /** Camera altitude in km. */
  altitudes: [0.25, 0.4, 0.55, 0.7],
  /** Sun elevation in degrees. */
  elevations: [-6, 3, 12, 21, 30, 39, 48, 57, 66],
  /** Sun azimuth in radians: the middle of a LUT column. */
  azimuth: 1,
};

/** Every altitude for the first elevation, then for the next one, and so on. */
export function gridConditions(grid = GRID): Condition[] {
  return grid.elevations.flatMap((elevation) =>
    grid.altitudes.map((altitude) => ({
      altitude,
      sun: lightDirection(Math.sin((elevation * Math.PI) / 180), grid.azimuth),
      mirrored: false,
    })),
  );
}

const luminance = (rgba: ArrayLike<number>, i: number) => 0.2126 * rgba[i] + 0.7152 * rgba[i + 1] + 0.0722 * rgba[i + 2];

/** Luminance error of each rgba texel relative to the true one (at least `floor`): relative_error() in sky_mlp.py. */
export function luminanceErrors(pred: ArrayLike<number>, truth: ArrayLike<number>, floor: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < truth.length; i += 4) {
    const t = luminance(truth, i);
    out.push(Math.abs(luminance(pred, i) - t) / Math.max(t, floor));
  }
  return out;
}

/** Mean, median, 95th percentile (interpolated, as numpy does) and maximum. */
export function summarize(values: number[]): { mean: number; p50: number; p95: number; max: number } {
  const sorted = [...values].sort((a, b) => a - b);
  const at = (q: number) => {
    const x = q * (sorted.length - 1);
    const i = Math.floor(x);
    return sorted[i] + (sorted[Math.min(i + 1, sorted.length - 1)] - sorted[i]) * (x - i);
  };
  return { mean: values.reduce((sum, v) => sum + v, 0) / values.length, p50: at(0.5), p95: at(0.95), max: sorted[sorted.length - 1] };
}
