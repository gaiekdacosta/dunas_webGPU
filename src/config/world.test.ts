import { describe, expect, it } from 'vitest';
import { DARKNESS, DAYLIGHT, DETAIL_DISTANCE, DRAW_DISTANCE, START_TIME_OF_DAY, DUST, DUST_WGSL, extinctionFor, levelsToReach, seedFromHash, TERRAIN } from './world';

describe('seedFromHash', () => {
  it('reads the seed from "#seed-12345"', () => {
    expect(seedFromHash('#seed-12345')).toBe(12345);
  });

  it('returns null when the hash carries no seed', () => {
    expect(seedFromHash('')).toBeNull();
    expect(seedFromHash('#seed-abc')).toBeNull();
    expect(seedFromHash('#other')).toBeNull();
  });
});

describe('levelsToReach', () => {
  // A level 0 mesh of 20 quads of 1 m: 10 to each side, less the skirt and the snapping.
  const grid = { baseTexel: 0.5, meshStep: 2, meshQuads: 20 };

  it('needs a single level for what the finest mesh covers', () => {
    expect(levelsToReach(8, grid)).toBe(1);
  });

  it('adds a level each time the distance doubles', () => {
    expect(levelsToReach(8.1, grid)).toBe(2);
    expect(levelsToReach(16, grid)).toBe(2);
    expect(levelsToReach(16.1, grid)).toBe(3);
    expect(levelsToReach(64, grid)).toBe(4);
  });

  it('gives the terrain just the levels the draw distance asks for', () => {
    expect(TERRAIN.levels).toBe(levelsToReach(DRAW_DISTANCE, TERRAIN));
    expect(levelsToReach(DRAW_DISTANCE / 2, TERRAIN)).toBe(TERRAIN.levels - 1);
  });
});

describe('extinctionFor', () => {
  it('follows Koschmieder: 2% of the contrast is left at the visibility distance', () => {
    const perKm = extinctionFor(5000);
    expect(Math.exp(-perKm * 5)).toBeCloseTo(0.02, 3);
  });

  it('halves when the air lets the eye reach twice as far', () => {
    expect(extinctionFor(8000)).toBeCloseTo(extinctionFor(4000) / 2, 10);
  });
});

describe('the dust and the distances it hides', () => {
  it('leaves less than a hundredth of the valley floors to see where the ground stops being drawn', () => {
    const left = Math.exp(-extinctionFor(DUST.visibility) * (DRAW_DISTANCE / 1000));
    expect(left).toBeLessThan(0.01);
  });

  it('ends the shadows and the structures well inside the ground that is drawn', () => {
    expect(DETAIL_DISTANCE).toBeLessThan(DRAW_DISTANCE / 2);
  });

  it('hands the shaders a scattering that gives that visibility once its absorption is added', () => {
    const scatter = Number(/const DUST_SCATTER = ([\d.]+);/.exec(DUST_WGSL)?.[1]);
    expect(scatter * (1 + DUST.absorb[1])).toBeCloseTo(extinctionFor(DUST.visibility), 3);
  });
});

describe('the day', () => {
  it('lasts 30 minutes: 20 of daylight and 10 of darkness', () => {
    expect(DAYLIGHT).toBe(20 * 60);
    expect(DARKNESS).toBe(10 * 60);
  });

  it('leaves a long walk in daylight before the sun sets (0.75), at least 10 minutes', () => {
    expect(((0.75 - START_TIME_OF_DAY) / 0.5) * DAYLIGHT).toBeGreaterThanOrEqual(10 * 60);
  });
});
