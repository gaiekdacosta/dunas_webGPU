import { describe, expect, it } from 'vitest';
import { WORLD } from '../config/world';
import { duneHeight } from './noise';
import { groundInSite, nearestSite, POOL_RADIUS, SITE_KINDS, SITE_SPACING, siteInCell, sitesWithin, terrainHeight, WATER_DEPTH, waterDepth, type Site } from './sites';

const world = { ...WORLD, seed: 7 };

/** Every site in a square of cells around the origin. */
function sitesAround(cells: number, w = world): Site[] {
  const sites: Site[] = [];
  for (let cx = -cells; cx < cells; cx++) {
    for (let cz = -cells; cz < cells; cz++) sites.push(siteInCell(cx, cz, w));
  }
  return sites;
}
const firstOf = (kind: (typeof SITE_KINDS)[number]) => sitesAround(8).find((s) => s.kind === kind)!;

describe('sites', () => {
  it('are the same for a seed and move with it', () => {
    expect(siteInCell(3, -2, world)).toEqual(siteInCell(3, -2, world));
    const other = siteInCell(3, -2, { ...world, seed: 8 });
    expect([other.x, other.z]).not.toEqual([siteInCell(3, -2, world).x, siteInCell(3, -2, world).z]);
  });

  it('keep their distance from each other, without leaving the player far from all of them', () => {
    const sites = sitesAround(6);
    for (const a of sites) {
      const others = sites.filter((b) => b !== a).map((b) => Math.hypot(a.x - b.x, a.z - b.z));
      expect(Math.min(...others)).toBeGreaterThanOrEqual(SITE_SPACING.min);
    }
    for (const [x, z] of [[0, 0], [1234, -4321], [-7000, 2500]]) {
      const site = nearestSite(x, z, world);
      expect(Math.hypot(site.x - x, site.z - z)).toBeLessThan(SITE_SPACING.max);
    }
  });

  it('come in every kind: towers, camps, caves and oases', () => {
    const kinds = new Set(sitesAround(6).map((s) => s.kind));
    expect([...kinds].sort()).toEqual([...SITE_KINDS].sort());
  });

  it('level the ground where a tower, a camp, a cave or a village stands', () => {
    for (const kind of ['tower', 'camp', 'cave', 'village'] as const) {
      const site = firstOf(kind);
      for (const [dx, dz] of [[0, 0], [5, -3], [-8, 6]]) {
        expect(terrainHeight(site.x + dx, site.z + dz, world)).toBeCloseTo(site.level, 3);
      }
    }
  });

  it('dig a basin for an oasis, deep enough to hold its water', () => {
    const site = firstOf('oasis');
    const bottom = terrainHeight(site.x, site.z, world);
    expect(site.level - bottom).toBeGreaterThan(WATER_DEPTH + 0.5);
    expect(site.water).toBeCloseTo(bottom + WATER_DEPTH, 5);
    // The shore: some way out the sand is above the water.
    expect(terrainHeight(site.x + 30, site.z, world)).toBeGreaterThan(site.water);
  });

  it('know how deep the water is: full depth in the middle of the pool, none on the shore or in the dunes', () => {
    const site = firstOf('oasis');
    expect(waterDepth(site.x, site.z, world)).toBeCloseTo(WATER_DEPTH, 5);
    expect(waterDepth(site.x + 3, site.z - 2, world)).toBeGreaterThan(1);
    expect(waterDepth(site.x + 30, site.z, world)).toBe(0);
    expect(waterDepth(site.x + 700, site.z + 700, world)).toBe(0);
  });

  it('keep the water inside the basin: past its rim nothing is under water, however low the dunes dip', () => {
    for (const site of sitesAround(8).filter((s) => s.kind === 'oasis')) {
      for (let i = 0; i < 64; i++) {
        const angle = (i / 64) * Math.PI * 2;
        // The outline stretches the distance by at most 27%: this far out is past the rim in every direction.
        for (const radius of [POOL_RADIUS / 0.73 + 0.01, 80, 140, 400]) {
          expect(waterDepth(site.x + Math.cos(angle) * radius, site.z + Math.sin(angle) * radius, world)).toBe(0);
        }
      }
    }
  });

  it('have no water where there is no oasis', () => {
    for (const kind of ['tower', 'camp', 'cave', 'village'] as const) {
      const site = firstOf(kind);
      expect(waterDepth(site.x, site.z, world)).toBe(0);
    }
  });

  it('blend back into the dunes without a step, and leave them alone further away', () => {
    const site = firstOf('camp');
    let previous = terrainHeight(site.x, site.z, world);
    for (let d = 1; d < 250; d += 1) {
      const h = terrainHeight(site.x + d, site.z, world);
      expect(Math.abs(h - previous)).toBeLessThan(1.2); // no cliff: under ~50 degrees
      previous = h;
    }
    expect(terrainHeight(site.x + 200, site.z + 50, world)).toBe(duneHeight(site.x + 200, site.z + 50, world));
  });
});

describe('sitesWithin', () => {
  it('returns exactly the sites closer than the distance', () => {
    const [x, z, reach] = [310, -720, 2400];
    const found = sitesWithin(x, z, WORLD, reach);
    const expected = [];
    for (let cx = -4; cx <= 4; cx++) {
      for (let cz = -4; cz <= 4; cz++) {
        const site = siteInCell(cx, cz, WORLD);
        if (Math.hypot(site.x - x, site.z - z) < reach) expected.push(site);
      }
    }
    expect(found.length).toBeGreaterThan(1);
    expect(new Set(found)).toEqual(new Set(expected));
  });
});

describe('groundInSite', () => {
  it('is the ground the terrain has around the middle of a site', () => {
    for (const kind of SITE_KINDS) {
      const site = firstOf(kind);
      for (const [dx, dz] of [[0, 0], [6, -3], [-9, 4], [2, 11]]) {
        expect(groundInSite(site, dx, dz)).toBeCloseTo(terrainHeight(site.x + dx, site.z + dz, world), 6);
      }
    }
  });

  it('gives an oasis an uneven shore instead of a round pool', () => {
    const oasis = firstOf('oasis');
    const shores = Array.from({ length: 36 }, (_, i) => {
      const angle = (i / 36) * Math.PI * 2;
      let radius = 0;
      while (radius < 100 && groundInSite(oasis, Math.cos(angle) * radius, Math.sin(angle) * radius) < oasis.water) radius += 0.1;
      return radius;
    });
    expect(Math.max(...shores) / Math.min(...shores)).toBeGreaterThan(1.3);
    expect(Math.min(...shores)).toBeGreaterThan(10); // still a pool everywhere, not a puddle
    expect(Math.max(...shores)).toBeLessThan(32);
  });
});
