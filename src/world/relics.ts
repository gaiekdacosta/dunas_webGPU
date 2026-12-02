// The golden relics the player looks for: where they lie and which are still to be found.
import { RELICS } from '../config/relics';
import type { WorldParams } from '../config/world';
import { clearOfSites, sitesWithin, terrainHeight, type SiteKind } from './sites';

export interface Relic {
  /** Which of RELICS.models it is. */
  model: number;
  /** World position: a little under the ground it lies on. */
  x: number;
  y: number;
  z: number;
  /** How it is turned and how far it leans, in radians. */
  yaw: number;
  lean: number;
  found: boolean;
}

/**
 * Where a relic lies at a building, on ground its builder (world/builders) leaves clear:
 * how far from the middle of the site, in meters, and how far to either side of the way
 * the site faces, in radians.
 */
const BY_BUILDING: Partial<Record<SiteKind, { away: [number, number]; spread: number }>> = {
  tower: { away: [5, 6.5], spread: 0.35 }, // before the doorway
  camp: { away: [2.5, 4], spread: Math.PI }, // by the fire
  village: { away: [5, 6.5], spread: Math.PI }, // by the well
};

/**
 * Lays out the relics around where the walk begins (`start`: world x, z): some by the
 * buildings in range, picked at random, and the rest at random spots of open sand.
 */
export function scatterRelics(start: [number, number], world: WorldParams, random: () => number): Relic[] {
  const [nearest, farthest] = RELICS.range;
  const ground = (x: number, z: number) => terrainHeight(x, z, world);
  const spots: [number, number][] = [];

  const buildings = sitesWithin(...start, world, farthest).filter((site) => BY_BUILDING[site.kind] && Math.hypot(site.x - start[0], site.z - start[1]) > nearest);
  for (let left = Math.min(RELICS.byBuildings, buildings.length); left > 0; left--) {
    const [site] = buildings.splice(Math.floor(random() * buildings.length), 1);
    const { away, spread } = BY_BUILDING[site.kind]!;
    const angle = site.angle + (random() * 2 - 1) * spread;
    const distance = away[0] + random() * (away[1] - away[0]);
    spots.push([site.x + Math.cos(angle) * distance, site.z + Math.sin(angle) * distance]);
  }

  const open: [number, number][] = [];
  while (spots.length + open.length < RELICS.count) {
    // Evenly over the ring between the two distances.
    const distance = Math.sqrt(nearest ** 2 + random() * (farthest ** 2 - nearest ** 2));
    const angle = random() * Math.PI * 2;
    const [x, z] = [start[0] + Math.cos(angle) * distance, start[1] + Math.sin(angle) * distance];
    const slope = Math.hypot(ground(x + 1, z) - ground(x - 1, z), ground(x, z + 1) - ground(x, z - 1)) / 2;
    if (slope < RELICS.maxSlope && clearOfSites(x, z, world) && open.every((other) => Math.hypot(other[0] - x, other[1] - z) > RELICS.apart)) open.push([x, z]);
  }

  return [...spots, ...open].map(([x, z], i) => ({
    model: i % RELICS.models.length,
    x,
    y: ground(x, z) - RELICS.sunk[0] - random() * (RELICS.sunk[1] - RELICS.sunk[0]),
    z,
    yaw: random() * Math.PI * 2,
    lean: (random() * 2 - 1) * RELICS.lean,
    found: false,
  }));
}

/** The relics of a walk and how many of them the player has found. */
export class Relics {
  constructor(readonly all: Relic[]) {}

  get found(): number {
    return this.all.filter((relic) => relic.found).length;
  }

  /** The closest one still to be found: what the compass points to. */
  nearest(x: number, z: number): Relic | undefined {
    let best: Relic | undefined;
    let bestDistance = Infinity;
    for (const relic of this.all) {
      const distance = Math.hypot(relic.x - x, relic.z - z);
      if (!relic.found && distance < bestDistance) {
        best = relic;
        bestDistance = distance;
      }
    }
    return best;
  }

  /** Picks up the relic the player has walked up to, if there is one. */
  collect(x: number, z: number): Relic | undefined {
    const relic = this.nearest(x, z);
    if (!relic || Math.hypot(relic.x - x, relic.z - z) > RELICS.reach) return undefined;
    relic.found = true;
    return relic;
  }
}
