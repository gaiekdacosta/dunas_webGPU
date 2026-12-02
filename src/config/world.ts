import { GROUND_ALTITUDE } from './clouds';

/** Parameters that define the generated world. Mirrored in the `World` WGSL struct. */
export interface WorldParams {
  seed: number;
  /** Unit vector (x, z) the wind blows towards. */
  wind: [number, number];
  /** Crest-to-crest distance of the main dunes, in meters. */
  duneWavelength: number;
  /** Height of the tallest main dunes, in meters. */
  duneHeight: number;
}

const WIND_ANGLE = 0.35;

export const WORLD: WorldParams = {
  seed: 1337,
  wind: [Math.cos(WIND_ANGLE), Math.sin(WIND_ANGLE)],
  duneWavelength: 1100,
  duneHeight: 180,
};

/** Wind speed a little above the ground, in m/s: a strong breeze, enough to keep the sand moving. */
export const WIND_SPEED = 9;

/** A day of 30 minutes: seconds from sunrise to sunset (0.25 to 0.75), and from sunset back to sunrise. */
export const DAYLIGHT = 20 * 60;
export const DARKNESS = 10 * 60;
/** Time of day at start, 0..1 (0.25 = sunrise, 0.5 = noon, 0.75 = sunset): early morning, 18 minutes of daylight ahead. */
export const START_TIME_OF_DAY = 0.3;

/**
 * How far the ground is drawn, in meters: as far as a dune can still be told from the dust in
 * the air (DUST below), which is what ends the view. Ridge after ridge fades into it, and the
 * last stretch of ground gives way to the sky.
 */
export const DRAW_DISTANCE = 11000;

/**
 * How far the costly detail goes, in meters: the shadows the dunes cast, and the structures.
 * Past it the dust has taken most of the contrast.
 */
export const DETAIL_DISTANCE = 2700;

/**
 * The dust the wind keeps in the air: a haze thickest over the valley floors that thins out
 * with height, with banks of thicker dust blowing over the ground (shaders/sky/atmosphere.wgsl,
 * shaders/sky/air.wgsl). Blowing dust, in a weatherman's terms: it closes the view a few
 * kilometers away and never shows an edge, as the front of a storm would.
 */
export const DUST = {
  /** How far a dark dune still shows through it down among the valley floors, in meters. */
  visibility: 7000,
  /** World height where it is thickest, about the valley floors, and the height over which it thins out to a third, in meters. */
  floor: 0,
  height: 200,
  /** Share of the light it scatters that it soaks up instead, per color: dust takes out the blue. */
  absorb: [0.03, 0.07, 0.16] as [number, number, number],
  /**
   * Banks of thicker dust that the gusts lift and the wind carries over the ground: their
   * size, in meters, how many times the usual dust the heart of one adds near the ground, and
   * the height over the ground at which a third of that is left, in meters.
   */
  bank: 700,
  bankThickness: 8,
  bankHeight: 35,
  /** The distance past which the banks are too far to tell apart, in meters. */
  bankReach: 4000,
  /** How far the top of a bank leans ahead of its foot, in meters per meter of height: the wind is faster higher up. */
  bankLean: 2.5,
};

/** Light lost per km in air through which a dark object can be told from the haze up to `visibility` meters (Koschmieder: 2% of its contrast is left there). */
export function extinctionFor(visibility: number): number {
  return (3.912 * 1000) / visibility;
}

/** The same for the shaders, with heights in km from the zero of the atmosphere model. */
export const DUST_WGSL = `
const DUST_SCATTER = ${(extinctionFor(DUST.visibility) / (1 + DUST.absorb[1])).toFixed(4)};
const DUST_BASE = ${(GROUND_ALTITUDE + DUST.floor / 1000).toFixed(3)};
const DUST_HEIGHT = ${(DUST.height / 1000).toFixed(3)};
const DUST_ABSORB = vec3f(${DUST.absorb.join(', ')});
const DUST_BANK = ${DUST.bank.toFixed(1)};
const DUST_BANK_THICKNESS = ${DUST.bankThickness.toFixed(2)};
const DUST_BANK_HEIGHT = ${DUST.bankHeight.toFixed(1)};
const DUST_BANK_REACH = ${DUST.bankReach.toFixed(1)};
const DUST_BANK_LEAN = ${DUST.bankLean.toFixed(2)};
`;

const GRID = {
  /** Texel size of the finest level, in meters; doubles on each level. */
  baseTexel: 0.25,
  chunkTexels: 256,
  /** Chunks per side of a level window. */
  windowChunks: 4,
  /** Texels per mesh quad. */
  meshStep: 4,
  /** Quads per side of a level mesh (even, and half of it even too). */
  meshQuads: 176,
};

/** Clipmap levels whose meshes, together, cover the ground up to `distance` meters from the camera on every side. */
export function levelsToReach(distance: number, grid: Pick<typeof GRID, 'baseTexel' | 'meshStep' | 'meshQuads'>): number {
  // A mesh ends in a skirt and is centered up to a quad away from the camera.
  const reach = (grid.meshQuads / 2 - 2) * grid.meshStep * grid.baseTexel;
  return Math.max(Math.ceil(Math.log2(distance / reach)), 0) + 1;
}

/** Terrain clipmap: nested levels of toroidal textures made of streamed chunks, as many as the draw distance needs. */
export const TERRAIN = { levels: levelsToReach(DRAW_DISTANCE, GRID), ...GRID };

/** Reads the seed from a URL hash such as `#seed-12345`. */
export function seedFromHash(hash: string): number | null {
  const match = /^#seed-(\d+)$/.exec(hash);
  return match ? Number(match[1]) >>> 0 : null;
}
