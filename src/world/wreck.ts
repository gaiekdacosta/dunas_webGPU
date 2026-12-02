// The wreck the walk begins at: where it comes to lie and where its survivor wakes up.
import { WRECK } from '../config/wreck';
import type { Vec3 } from './mesh';
import type { Placement } from './prefab';

type Ground = (x: number, z: number) => number;

/** Spacing of the heights read to try a spot, and to lay the wreck on the one chosen, in meters. */
const SURVEY_STEP = 3;
const LAYING_STEP = 1.5;

export interface GroundFit {
  /** Height of the plane at the point itself. */
  height: number;
  /** Unit vector standing on the plane. */
  up: Vec3;
  /** How steep the plane is, as rise over run. */
  slope: number;
  /** Farthest the ground strays from the plane, in meters. */
  uneven: number;
}

/** The plane that fits the ground best within `reach` of a point, from heights read every `step` meters. */
export function fitGround(ground: Ground, x: number, z: number, reach: number, step: number): GroundFit {
  const cells = Math.floor(reach / step);
  const samples: Vec3[] = [];
  let [sum, xx, zz, xz, xh, zh] = [0, 0, 0, 0, 0, 0];
  // The spots mirror each other about the point, so their offsets add up to nothing.
  for (let i = -cells; i <= cells; i++) {
    for (let j = -cells; j <= cells; j++) {
      const [dx, dz] = [i * step, j * step];
      if (Math.hypot(dx, dz) > reach) continue;
      const h = ground(x + dx, z + dz);
      samples.push([dx, dz, h]);
      sum += h;
      xx += dx * dx;
      zz += dz * dz;
      xz += dx * dz;
      xh += dx * h;
      zh += dz * h;
    }
  }
  const height = sum / samples.length;
  const det = xx * zz - xz * xz;
  const [a, b] = [(xh * zz - zh * xz) / det, (zh * xx - xh * xz) / det];
  const length = Math.hypot(a, 1, b);
  let uneven = 0;
  for (const [dx, dz, h] of samples) uneven = Math.max(uneven, Math.abs(h - (height + a * dx + b * dz)));
  return { height, up: [-a / length, 1 / length, -b / length], slope: Math.hypot(a, b), uneven };
}

/** Every spot tried around the start, nearest first, as offsets in meters. */
const SPOTS: [number, number][] = [];
for (let dx = -WRECK.search; dx <= WRECK.search; dx += WRECK.step) {
  for (let dz = -WRECK.search; dz <= WRECK.search; dz += WRECK.step) {
    if (Math.hypot(dx, dz) <= WRECK.search) SPOTS.push([dx, dz]);
  }
}
SPOTS.sort((a, b) => Math.hypot(...a) - Math.hypot(...b));

/** The nearest spot to `start` where the wreck can lie: free, gentle and even. If there is none, the most even one. */
function evenGround(start: [number, number], ground: Ground, clear: (x: number, z: number) => boolean): [number, number] {
  let best: [number, number] = start;
  let least = Infinity;
  for (const [dx, dz] of SPOTS) {
    const [x, z] = [start[0] + dx, start[1] + dz];
    if (!clear(x, z)) continue;
    const fit = fitGround(ground, x, z, WRECK.reach, SURVEY_STEP);
    if (fit.slope > WRECK.maxSlope) continue;
    if (fit.uneven <= WRECK.flat) return [x, z];
    if (fit.uneven < least) [best, least] = [[x, z], fit.uneven];
  }
  return best;
}

export interface Crash {
  /** Where the model of the wreck goes. */
  wreck: Placement;
  /** Where the survivor comes to (world x, z) and the yaw that looks at the wreck from there. */
  survivor: { x: number; z: number; yaw: number };
}

/**
 * Lays the wreck near where the walk was to begin (`start`: world x, z), on even ground it
 * leans with, and the survivor beside it. `sun`: where the sun stands over the ground at
 * that hour, as an angle from +x towards +z; the wreck is turned so the first look at it
 * has the light the scene was composed for.
 */
export function layCrash(start: [number, number], ground: Ground, clear: (x: number, z: number) => boolean, sun: number): Crash {
  const [x, z] = evenGround(start, ground, clear);
  const fit = fitGround(ground, x, z, WRECK.reach, LAYING_STEP);
  // The survivor in the wreck's own frame: its nose is +x, its left wing -z.
  const [ahead, side] = [WRECK.survivor.ahead, -WRECK.survivor.left];
  const look = sun - WRECK.sunAngle;
  const yaw = look + Math.PI - Math.atan2(side, ahead);
  const [c, s] = [Math.cos(yaw), Math.sin(yaw)];
  const [fromX, fromZ] = [x + ahead * c - side * s, z + ahead * s + side * c];
  return {
    wreck: { x, y: fit.height - WRECK.sunk, z, yaw, up: fit.up },
    survivor: { x: fromX, z: fromZ, yaw: Math.atan2(x - fromX, fromZ - z) },
  };
}
