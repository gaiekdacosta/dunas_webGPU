// CPU mirror of shaders/common/noise.wgsl and shaders/terrain/dunes.wgsl: the dunes themselves.
// Keep both in sync: player physics relies on this matching the GPU terrain.
import { TERRAIN, type WorldParams } from '../config/world';

const D = 0.70710678;
const GRADS = [1, 0, D, D, 0, 1, -D, D, -1, 0, -D, -D, 0, -1, D, -D];

/** Width crests are rounded over on the finest terrain level: one mesh quad, in meters. */
const MESH_ROUNDING = TERRAIN.baseTexel * TERRAIN.meshStep;

/** Size of the dune seas (and the corridors between them) and of the regions of each dune type, in dune wavelengths. */
const SEA_SCALE = 5.7;
const REGION_SCALE = 16.7;

/** Smaller swells that ride on the flanks of the dunes: crest spacing and height, in meters. */
const SWELL_WAVELENGTH = 34;
const SWELL_HEIGHT = 0.9;

/** Tangent of the slip-face slope dunes are built for (about 30 degrees, steepened locally by crest warping). */
const REPOSE = 0.58;

function hashU32(x: number, y: number, seed: number): number {
  let h = Math.imul(x | 0, 0x9e3779b1) ^ Math.imul(y | 0, 0x85ebca77) ^ Math.imul(seed, 0xc2b2ae3d);
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  h ^= h >>> 12;
  h = Math.imul(h, 0x297a2d39);
  h ^= h >>> 15;
  return h >>> 0;
}

export function hash01(x: number, y: number, seed: number): number {
  return (hashU32(x, y, seed) >>> 8) / 16777216;
}

function gradDot(ix: number, iy: number, fx: number, fy: number, seed: number): number {
  const g = (hashU32(ix, iy, seed) >>> 29) * 2;
  return GRADS[g] * fx + GRADS[g + 1] * fy;
}

const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp = (x: number, lo: number, hi: number) => Math.min(Math.max(x, lo), hi);

function smoothstep(e0: number, e1: number, x: number): number {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

/** Gradient noise in about [-1, 1]. */
export function gnoise(x: number, y: number, seed: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const a = gradDot(ix, iy, fx, fy, seed);
  const b = gradDot(ix + 1, iy, fx - 1, fy, seed);
  const c = gradDot(ix, iy + 1, fx, fy - 1, seed);
  const d = gradDot(ix + 1, iy + 1, fx - 1, fy - 1, seed);
  const ux = fade(fx);
  return mix(mix(a, b, ux), mix(c, d, ux), fade(fy)) * 1.4142;
}

export function fbm(x: number, y: number, octaves: number, seed: number): number {
  let sum = 0;
  let amp = 0.5;
  for (let o = 0; o < octaves; o++) {
    sum += amp * gnoise(x, y, seed + o);
    x = x * 2.03 + 17.3;
    y = y * 2.03 - 9.1;
    amp *= 0.5;
  }
  return sum;
}

/** Like min(), but blends the two values over a band of width k instead of creasing. */
function smoothMin(a: number, b: number, k: number): number {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}

/**
 * Dune cross-section over one wavelength: gentle windward ramp, crest, steep lee.
 * The crest is rounded over `round` (in wavelengths) to each side, so a mesh or a
 * normal map of that resolution can follow it without zigzagging.
 */
function ridge(phase: number, lee: number, round: number): number {
  const t = phase - Math.floor(phase);
  const s = Math.min(t / (1 - lee), 1);
  const windward = s * s * (3 - 2 * s); // stays at the top past the crest
  const r = (1 - t) / lee; // above 1 before the crest
  const leeward = r * (0.85 + 0.15 * r);
  return smoothMin(windward, leeward, Math.max((1.15 * round) / lee, 1e-6));
}

/** One family of parallel dunes migrating along `dir`. `bend` advances the phase to curve crests. */
function duneField(
  x: number, z: number, dx: number, dz: number,
  wavelength: number, height: number, amp: number, bend: number, seed: number, rounding: number,
): number {
  const ws = 1 / (wavelength * 2.6);
  const warp = fbm(x * ws, z * ws, 2, seed + 11) * 0.7;
  const phase = (x * dx + z * dz) / wavelength + warp + bend;
  const h = height * amp * (0.55 + 0.45 * hash01(Math.floor(phase), 0, seed + 23));
  const lee = clamp((1.15 * h) / (wavelength * REPOSE), 0.02, 0.5);
  return h * ridge(phase, lee, rounding / wavelength);
}

/**
 * Swells a few tens of meters long, 0..1: they fill the gap between the wind ripples and
 * the dunes, so a flank is never a featureless ramp. Taller in some patches than in others.
 */
function swell(x: number, z: number, dx: number, dz: number, seed: number): number {
  const ws = 1 / (SWELL_WAVELENGTH * 2.6);
  const a = ((x * dx + z * dz) / SWELL_WAVELENGTH + fbm(x * ws, z * ws, 2, seed) * 0.8) * (2 * Math.PI);
  const cover = smoothstep(-0.3, 0.3, gnoise(x / (SWELL_WAVELENGTH * 4), z / (SWELL_WAVELENGTH * 4), seed + 5));
  return (0.5 + 0.5 * Math.sin(a - 0.5 * Math.sin(a))) * cover;
}

/** 0 in flat interdune corridors (where oases may appear), 1 inside dune seas. */
export function duneAmp(x: number, z: number, w: WorldParams): number {
  const scale = w.duneWavelength * SEA_SCALE;
  return smoothstep(-0.12, 0.22, fbm(x / scale, z / scale, 2, w.seed + 101));
}

/**
 * Height of the dunes in meters at world position (x, z), before any structure shapes the
 * ground (see terrainHeight in sites.ts).
 * `rounding` is how far crests are rounded to each side, in meters; the default is
 * what the finest terrain level draws, which is the ground the player stands on.
 */
export function duneHeight(x: number, z: number, w: WorldParams, rounding = MESH_ROUNDING): number {
  const seed = w.seed;
  const [wx, wz] = w.wind;
  const L = w.duneWavelength;
  const H = w.duneHeight;

  const base = fbm(x / 5200, z / 5200, 3, seed + 1) * 110;
  const amp = duneAmp(x, z, w);
  if (amp <= 0) return base;

  const biome = fbm(x / (L * REGION_SCALE), z / (L * REGION_SCALE), 2, seed + 201);
  const wStar = smoothstep(0.16, 0.38, biome);
  const wBarchan = 1 - smoothstep(-0.38, -0.16, biome);
  const wTrans = 1 - wStar - wBarchan;

  let dunes = 0;
  if (wTrans > 0) {
    dunes += wTrans * duneField(x, z, wx, wz, L, H, amp, 0, seed + 301, rounding);
  }
  if (wBarchan > 0) {
    // Isolated crescents: a blob both raises the dune and advances its phase,
    // so the crest sits upwind at the center and the horns trail downwind.
    const bs = 1 / (L * 0.75);
    const blob = smoothstep(0.05, 0.5, gnoise(x * bs, z * bs, seed + 401));
    dunes += wBarchan * duneField(x, z, wx, wz, L * 0.6, H * 0.5, amp * blob, 0.3 * blob, seed + 431, rounding);
  }
  if (wStar > 0) {
    // Star dunes: two crossing dune families under converging winds.
    const c = 0.57358;
    const s = 0.81915;
    const a = duneField(x, z, wx * c - wz * s, wx * s + wz * c, L * 1.5, H * 1.5, amp, 0, seed + 501, rounding);
    const b = duneField(x, z, wx * c + wz * s, wz * c - wx * s, L * 1.5, H * 1.5, amp, 0, seed + 601, rounding);
    // Smooth max: no crease where the families cross. The band is capped, or the coarse
    // levels would lift whole regions by meters.
    dunes += wStar * -smoothMin(-a, -b, Math.min(Math.max(rounding, 1e-6), 3));
  }
  // Swells cross the main wind at a slight angle; levels too coarse to draw them leave them out.
  const swells = 1 - smoothstep(SWELL_WAVELENGTH / 12, SWELL_WAVELENGTH / 5, rounding);
  if (swells > 0) {
    dunes += swells * amp * SWELL_HEIGHT * swell(x, z, wx * 0.93969 - wz * 0.34202, wx * 0.34202 + wz * 0.93969, seed + 801);
  }
  return base + dunes + gnoise(x / 45, z / 45, seed + 701) * 0.5 * amp;
}
