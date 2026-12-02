import { describe, expect, it } from 'vitest';
import { RELICS } from '../config/relics';
import { WORLD } from '../config/world';
import { buildSite, PREFAB_NAMES, type Prefabs } from './builders';
import { rng } from './builders/shared';
import { MeshBuilder } from './mesh';
import { readModel } from './models.fixture';
import { parsePrefab } from './prefab';
import { Relics, scatterRelics, type Relic } from './relics';
import { clearOfSites, nearestSite, terrainHeight } from './sites';

const START: [number, number] = [420, -1310];
const BUILDINGS = ['tower', 'camp', 'village'];
const away = (relic: Relic, [x, z]: [number, number]) => Math.hypot(relic.x - x, relic.z - z);
/** The building a relic lies by, if any. */
const building = (relic: Relic) => {
  const site = nearestSite(relic.x, relic.z, WORLD);
  return BUILDINGS.includes(site.kind) && away(relic, [site.x, site.z]) < 8 ? site : undefined;
};

describe('scatterRelics', () => {
  const relics = scatterRelics(START, WORLD, rng(7));

  it('scatters eight relics around where the walk begins, none at the player\'s feet', () => {
    expect(relics).toHaveLength(8);
    for (const relic of relics) {
      expect(away(relic, START)).toBeGreaterThan(RELICS.range[0] - 8);
      expect(away(relic, START)).toBeLessThan(RELICS.range[1] + 8);
      expect(relic.found).toBe(false);
    }
  });

  it('leaves some by buildings and the others on open sand', () => {
    const byBuildings = relics.filter(building);
    expect(byBuildings.length).toBeGreaterThan(0);
    expect(byBuildings.length).toBeLessThanOrEqual(RELICS.byBuildings);
    expect(new Set(byBuildings.map(building)).size).toBe(byBuildings.length); // one per building
    for (const relic of relics.filter((relic) => !building(relic))) {
      expect(clearOfSites(relic.x, relic.z, WORLD)).toBe(true);
      const slope = Math.hypot(
        terrainHeight(relic.x + 1, relic.z, WORLD) - terrainHeight(relic.x - 1, relic.z, WORLD),
        terrainHeight(relic.x, relic.z + 1, WORLD) - terrainHeight(relic.x, relic.z - 1, WORLD),
      ) / 2;
      expect(slope).toBeLessThan(RELICS.maxSlope);
    }
  });

  it('keeps the ones on open sand apart', () => {
    const open = relics.filter((relic) => !building(relic));
    for (const a of open) for (const b of open) if (a !== b) expect(away(a, [b.x, b.z])).toBeGreaterThan(RELICS.apart);
  });

  it('sets each a little into the ground, turned and leaning its own way', () => {
    for (const relic of relics) {
      const sunk = terrainHeight(relic.x, relic.z, WORLD) - relic.y;
      expect(sunk).toBeGreaterThanOrEqual(RELICS.sunk[0] - 1e-9);
      expect(sunk).toBeLessThanOrEqual(RELICS.sunk[1] + 1e-9);
      expect(Math.abs(relic.lean)).toBeLessThanOrEqual(RELICS.lean);
      expect(relic.model).toBeLessThan(RELICS.models.length);
    }
    expect(new Set(relics.map((relic) => relic.yaw.toFixed(3))).size).toBe(8);
    expect(new Set(relics.map((relic) => relic.model)).size).toBe(RELICS.models.length);
  });

  it('lays them out differently on every walk, and the same for the same draws', () => {
    const again = scatterRelics(START, WORLD, rng(7));
    const other = scatterRelics(START, WORLD, rng(8));
    expect(again).toEqual(relics);
    expect(other.map((relic) => relic.x)).not.toEqual(relics.map((relic) => relic.x));
  });

  it('never puts one inside what is built there: the player can walk up to it', () => {
    // The models as Blender exported them (assets/blender), read from public/models.
    const prefabs = Object.fromEntries(PREFAB_NAMES.map((name) => [name, parsePrefab(readModel(name))])) as Prefabs;
    const kinds = new Set<string>();
    for (let seed = 1; seed <= 12; seed++) {
      const start: [number, number] = [seed * 731 - 9000, 12000 - seed * 577];
      for (const relic of scatterRelics(start, WORLD, rng(seed)).filter(building)) {
        const site = building(relic)!;
        kinds.add(site.kind);
        for (const obstacle of buildSite(new MeshBuilder(), site, WORLD.seed, prefabs)) {
          expect(away(relic, [obstacle.x, obstacle.z]) - obstacle.radius).toBeGreaterThan(0.5);
        }
      }
    }
    expect([...kinds].sort()).toEqual([...BUILDINGS].sort());
  });
});

describe('Relics', () => {
  const at = (x: number, z: number): Relic => ({ model: 0, x, y: 0, z, yaw: 0, lean: 0, found: false });

  it('points to the nearest one still to be found', () => {
    const relics = new Relics([at(100, 0), at(-30, 0), at(0, 500)]);
    expect(relics.nearest(0, 0)).toBe(relics.all[1]);
    relics.all[1].found = true;
    expect(relics.nearest(0, 0)).toBe(relics.all[0]);
  });

  it('is picked up by walking up to it, once', () => {
    const relics = new Relics([at(100, 0), at(-30, 0)]);
    expect(relics.collect(100 - RELICS.reach - 0.5, 0)).toBeUndefined();
    expect(relics.found).toBe(0);
    expect(relics.collect(100 - RELICS.reach + 0.2, 0)).toBe(relics.all[0]);
    expect(relics.found).toBe(1);
    expect(relics.collect(100, 0)).toBeUndefined();
    expect(relics.nearest(100, 0)).toBe(relics.all[1]);
  });

  it('has nothing left to point to once all are found', () => {
    const relics = new Relics([at(1, 0)]);
    relics.collect(1, 0);
    expect(relics.nearest(0, 0)).toBeUndefined();
  });
});
