// How the wind varies over the desert. The GPU computes the same gusts
// (shaders/common/blown-sand.wgsl): keep both in sync.
import { WIND_SPEED } from '../config/world';
import { gnoise } from './noise';

/** A gust front: how deep it is along the wind and how wide across it, in meters. */
const GUST_DEPTH = 90;
const GUST_WIDTH = 150;
const GUST_SEED = 813;
/** Noise values at which the wind is at a lull and at a full gust. */
const GUST_RANGE = [-0.3, 0.45];

/** Constants shared with the shaders that follow the wind. */
export const WIND_WGSL = `
const WIND_SPEED = ${WIND_SPEED.toFixed(2)};
const GUST_DEPTH = ${GUST_DEPTH.toFixed(1)};
const GUST_WIDTH = ${GUST_WIDTH.toFixed(1)};
const GUST_SEED = ${GUST_SEED}u;
const GUST_RANGE = vec2f(${GUST_RANGE.join(', ')});
`;

/**
 * How hard the wind blows at a spot, from 0 (a lull) to 1 (a full gust). Gusts are fronts
 * that cross the dunes at the speed of the wind, so sand, palms and sound rise together.
 * `wind` is the unit direction it blows towards, in world xz.
 */
export function gustAt(x: number, z: number, time: number, wind: readonly [number, number]): number {
  const along = x * wind[0] + z * wind[1] - time * WIND_SPEED;
  const across = z * wind[0] - x * wind[1];
  const t = Math.min(Math.max((gnoise(along / GUST_DEPTH, across / GUST_WIDTH, GUST_SEED) - GUST_RANGE[0]) / (GUST_RANGE[1] - GUST_RANGE[0]), 0), 1);
  return t * t * (3 - 2 * t);
}
