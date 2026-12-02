// Where the structures of the desert stand (towers, camps, caves, oases) and how the
// ground is shaped around them. The GPU reads the same sites from a table (sites.wgsl).
import type { WorldParams } from '../config/world';
import { duneHeight } from './noise';

export const SITE_KINDS = ['tower', 'camp', 'cave', 'oasis', 'village'] as const;
export type SiteKind = (typeof SITE_KINDS)[number];

export interface Site {
  kind: SiteKind;
  /** World position of its center. */
  x: number;
  z: number;
  /** Height of the leveled ground it stands on. */
  level: number;
  /** Height of the water surface (oases only; elsewhere the same as `level`). */
  water: number;
  /** Which way it faces, in radians. */
  angle: number;
}

/** One site per cell of this size, in meters, each within this distance of the middle of its cell (per axis). */
const CELL = 1800;
const JITTER = 500;
/** Distances between a site and its nearest neighbor: never closer than `min`, and from anywhere there is one within `max`. */
export const SITE_SPACING = { min: CELL - 2 * JITTER, max: Math.SQRT2 * (CELL / 2 + JITTER) };
/** Per kind, in the order of SITE_KINDS: radius kept level, width of the blend back into the dunes, and how deep the middle is dug. */
export const LEVEL_RADIUS = [14, 38, 30, 34, 44];
const BLEND_WIDTH = [45, 70, 60, 110, 80];
const DIG_DEPTH = [0, 0, 0, 3, 0];
/** Depth of the water at the middle of an oasis, in meters. */
export const WATER_DEPTH = 1.4;
/** Radius of the basin of an oasis, as the shaping of its ground measures distance: all of its water is inside. */
export const POOL_RADIUS = LEVEL_RADIUS[SITE_KINDS.indexOf('oasis')];
/**
 * How much the outline of an oasis strays from a circle, as shares of the distance: one
 * part gives it two lobes, the other five. The second number turns a site's position into
 * the phase of those lobes, so every oasis has its own outline.
 */
const SHORE_WOBBLE = [0.18, 0.09];
const SHORE_PHASE = 0.013;
/** How coarsely the dunes are read to place a site: no swells, round crests. */
const SURVEY_ROUNDING = 16;
/** Spots tried inside a cell; the calmest ground wins. */
const CANDIDATES = 6;
/** Cells per side of the table the GPU reads (a power of two): covers the terrain around the camera. */
const TABLE_SIDE = 16;

/** Constants and the outline of an oasis, for the shaders that shape the ground or find the water. */
export const SITES_WGSL = `
const SITE_CELL = ${CELL}.0;
const SITE_TABLE_SIDE = ${TABLE_SIDE};
const SITE_LEVEL_RADIUS = array<f32, ${SITE_KINDS.length}>(${LEVEL_RADIUS.map((v) => v.toFixed(1)).join(', ')});
const SITE_BLEND_WIDTH = array<f32, ${SITE_KINDS.length}>(${BLEND_WIDTH.map((v) => v.toFixed(1)).join(', ')});
const SITE_DIG_DEPTH = array<f32, ${SITE_KINDS.length}>(${DIG_DEPTH.map((v) => v.toFixed(1)).join(', ')});
const SITE_OASIS = ${SITE_KINDS.indexOf('oasis')}u;
const SITE_SHORE_WOBBLE = vec2f(${SHORE_WOBBLE.join(', ')});
const SITE_SHORE_PHASE = ${SHORE_PHASE};
// How much the distance from the middle of an oasis (at \`site\`, world xz) stretches towards
// \`offset\`, so no pool comes out round. Mirrors shapedDistance() in world/sites.ts.
fn shore_stretch(offset: vec2f, site: vec2f) -> f32 {
  let angle = atan2(offset.y, offset.x);
  return 1.0 + SITE_SHORE_WOBBLE.x * sin(2.0 * angle + site.x * SITE_SHORE_PHASE) + SITE_SHORE_WOBBLE.y * sin(5.0 * angle + site.y * SITE_SHORE_PHASE);
}
`;
export const SITE_TABLE_BYTES = TABLE_SIDE * TABLE_SIDE * 16;

function hash01(x: number, y: number, seed: number): number {
  let h = Math.imul(x | 0, 0x9e3779b1) ^ Math.imul(y | 0, 0x85ebca77) ^ Math.imul(seed, 0xc2b2ae3d);
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  h ^= h >>> 12;
  h = Math.imul(h, 0x297a2d39);
  h ^= h >>> 15;
  return (h >>> 8) / 16777216;
}

let cacheSeed = NaN;
const cache = new Map<number, Site>();

/** The site of a cell. Among a few spots it takes the calmest ground: low for an oasis, high for a tower. */
export function siteInCell(cellX: number, cellZ: number, w: WorldParams): Site {
  if (w.seed !== cacheSeed) {
    cache.clear();
    cacheSeed = w.seed;
  }
  const key = (cellX + 32768) * 65536 + (cellZ + 32768);
  const known = cache.get(key);
  if (known) return known;

  const index = Math.min(Math.floor(hash01(cellX, cellZ, w.seed + 901) * SITE_KINDS.length), SITE_KINDS.length - 1);
  const ring = LEVEL_RADIUS[index] + BLEND_WIDTH[index] / 2;
  let best = { x: 0, z: 0, level: 0, score: Infinity };
  for (let k = 0; k < CANDIDATES; k++) {
    const x = (cellX + 0.5) * CELL + (hash01(cellX, cellZ, w.seed + 910 + 2 * k) * 2 - 1) * JITTER;
    const z = (cellZ + 0.5) * CELL + (hash01(cellX, cellZ, w.seed + 911 + 2 * k) * 2 - 1) * JITTER;
    const level = duneHeight(x, z, w, SURVEY_ROUNDING);
    let rough = 0;
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4;
      rough = Math.max(rough, Math.abs(duneHeight(x + Math.cos(a) * ring, z + Math.sin(a) * ring, w, SURVEY_ROUNDING) - level));
    }
    const score = rough + (SITE_KINDS[index] === 'oasis' ? 0.15 * level : SITE_KINDS[index] === 'tower' ? -0.1 * level : 0);
    if (score < best.score) best = { x, z, level, score };
  }

  const kind = SITE_KINDS[index];
  const site: Site = {
    kind,
    x: best.x,
    z: best.z,
    level: best.level,
    water: kind === 'oasis' ? best.level - DIG_DEPTH[index] + WATER_DEPTH : best.level,
    angle: hash01(cellX, cellZ, w.seed + 930) * Math.PI * 2,
  };
  cache.set(key, site);
  return site;
}

const smoothstep = (e0: number, e1: number, x: number) => {
  const t = Math.min(Math.max((x - e0) / (e1 - e0), 0), 1);
  return t * t * (3 - 2 * t);
};

/**
 * Height of the ground in meters at world position (x, z): the dunes, leveled where a
 * structure stands and dug into a basin where there is an oasis. `rounding` as in duneHeight.
 */
export function terrainHeight(x: number, z: number, w: WorldParams, rounding?: number): number {
  const dunes = duneHeight(x, z, w, rounding);
  const site = siteInCell(Math.floor(x / CELL), Math.floor(z / CELL), w);
  const index = SITE_KINDS.indexOf(site.kind);
  const away = shapedDistance(site, x - site.x, z - site.z);
  const radius = LEVEL_RADIUS[index];
  const reach = radius + BLEND_WIDTH[index];
  if (away >= reach) return dunes;
  const wanted = groundInSite(site, x - site.x, z - site.z);
  const blend = smoothstep(radius, reach, away);
  return wanted + (dunes - wanted) * blend;
}

/**
 * How far a point is from the middle of a site, as the shaping of its ground sees it
 * (`dx`, `dz`: the point relative to the middle). Around an oasis the distance stretches
 * with the direction, so no pool comes out round.
 */
function shapedDistance(site: Site, dx: number, dz: number): number {
  const away = Math.hypot(dx, dz);
  if (site.kind !== 'oasis') return away;
  const angle = Math.atan2(dz, dx);
  return away * (1 + SHORE_WOBBLE[0] * Math.sin(2 * angle + site.x * SHORE_PHASE) + SHORE_WOBBLE[1] * Math.sin(5 * angle + site.z * SHORE_PHASE));
}

/** Height of the shaped ground inside a site, at a point relative to its middle: level, or the basin of an oasis. */
export function groundInSite(site: Site, dx: number, dz: number): number {
  const index = SITE_KINDS.indexOf(site.kind);
  return site.level - DIG_DEPTH[index] * (1 - smoothstep(0.25 * LEVEL_RADIUS[index], LEVEL_RADIUS[index], shapedDistance(site, dx, dz)));
}

/** Depth of the water over the ground at a point, in meters: 0 on dry land. */
export function waterDepth(x: number, z: number, w: WorldParams): number {
  const site = siteInCell(Math.floor(x / CELL), Math.floor(z / CELL), w);
  return Math.max(site.water - groundInSite(site, x - site.x, z - site.z), 0);
}

/** The site closest to a point. */
export function nearestSite(x: number, z: number, w: WorldParams, kind?: SiteKind): Site {
  const cx = Math.floor(x / CELL);
  const cz = Math.floor(z / CELL);
  let best: Site | undefined;
  let bestDistance = Infinity;
  // Any kind is within the neighboring cells; a given kind may need a wider search.
  for (let ring = 1; ring <= 12 && !best; ring++) {
    for (let dx = -ring; dx <= ring; dx++) {
      for (let dz = -ring; dz <= ring; dz++) {
        const site = siteInCell(cx + dx, cz + dz, w);
        if (kind && site.kind !== kind) continue;
        const distance = Math.hypot(site.x - x, site.z - z);
        if (distance < bestDistance) {
          best = site;
          bestDistance = distance;
        }
      }
    }
  }
  return best!;
}

/** Every site closer than `distance` to a point. */
export function sitesWithin(x: number, z: number, w: WorldParams, distance: number): Site[] {
  const sites: Site[] = [];
  for (let cx = Math.floor((x - distance) / CELL) - 1; cx <= Math.floor((x + distance) / CELL); cx++) {
    for (let cz = Math.floor((z - distance) / CELL) - 1; cz <= Math.floor((z + distance) / CELL); cz++) {
      const site = siteInCell(cx, cz, w);
      if (Math.hypot(site.x - x, site.z - z) < distance) sites.push(site);
    }
  }
  return sites;
}

/** True where the ground is plain dunes: outside every site and its blend. */
export function clearOfSites(x: number, z: number, w: WorldParams): boolean {
  const site = siteInCell(Math.floor(x / CELL), Math.floor(z / CELL), w);
  const index = SITE_KINDS.indexOf(site.kind);
  return shapedDistance(site, x - site.x, z - site.z) > LEVEL_RADIUS[index] + BLEND_WIDTH[index];
}

/**
 * The table the terrain shader reads: for every cell around the camera, its site as
 * (x, z, level, kind). A cell always lands on the same entry, so it wraps around.
 */
export function siteTable(cameraX: number, cameraZ: number, w: WorldParams): Float32Array<ArrayBuffer> {
  const data = new Float32Array(TABLE_SIDE * TABLE_SIDE * 4);
  const cx = Math.floor(cameraX / CELL);
  const cz = Math.floor(cameraZ / CELL);
  for (let dz = -TABLE_SIDE / 2; dz < TABLE_SIDE / 2; dz++) {
    for (let dx = -TABLE_SIDE / 2; dx < TABLE_SIDE / 2; dx++) {
      const site = siteInCell(cx + dx, cz + dz, w);
      const slot = ((((cz + dz) % TABLE_SIDE) + TABLE_SIDE) % TABLE_SIDE) * TABLE_SIDE + ((((cx + dx) % TABLE_SIDE) + TABLE_SIDE) % TABLE_SIDE);
      data.set([site.x, site.z, site.level, SITE_KINDS.indexOf(site.kind)], slot * 4);
    }
  }
  return data;
}

/** The cell a point is in: the site table only has to be rebuilt when this changes. */
export function siteCell(x: number, z: number): [number, number] {
  return [Math.floor(x / CELL), Math.floor(z / CELL)];
}
