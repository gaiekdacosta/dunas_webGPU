import { describe, expect, it } from 'vitest';
import { WORLD } from '../config/world';
import { duneAmp, duneHeight } from './noise';

/** Height derivative along the wind direction, sampled over a long transect. */
function windSlopes(seed: number): number[] {
  const world = { ...WORLD, seed };
  const [wx, wz] = world.wind;
  const step = 0.5;
  const slopes: number[] = [];
  let prev = duneHeight(0, 0, world);
  for (let i = 1; i < 40000; i++) {
    const h = duneHeight(wx * i * step, wz * i * step, world);
    slopes.push((h - prev) / step);
    prev = h;
  }
  return slopes;
}

describe('duneHeight', () => {
  it('is deterministic for a seed and changes with it', () => {
    const a = duneHeight(123.4, -567.8, { ...WORLD, seed: 1 });
    expect(duneHeight(123.4, -567.8, { ...WORLD, seed: 1 })).toBe(a);
    expect(duneHeight(123.4, -567.8, { ...WORLD, seed: 2 })).not.toBe(a);
  });

  it('shapes dunes with a gentle windward ramp and a steep slip face', () => {
    const slopes = windSlopes(7);
    const steepestClimb = Math.max(...slopes);
    const steepestDrop = -Math.min(...slopes);
    expect(steepestDrop).toBeGreaterThan(1.5 * steepestClimb);
  });

  it('keeps slip faces near the angle of repose (30-40 degrees)', () => {
    const steepestDrop = -Math.min(...windSlopes(7));
    const degrees = (Math.atan(steepestDrop) * 180) / Math.PI;
    expect(degrees).toBeGreaterThan(30);
    expect(degrees).toBeLessThan(40);
  });

  it('rounds the crest over about one mesh quad without moving the rest of the dune', () => {
    const world = { ...WORLD, seed: 7 };
    const [wx, wz] = world.wind;
    const step = 0.1;
    const count = 30000;
    const height = (i: number, rounding?: number) => duneHeight(wx * i * step, wz * i * step, world, rounding);
    /** Change of slope between consecutive samples: large at a crease. */
    const bend = (i: number, rounding?: number) =>
      Math.abs(height(i + 1, rounding) - 2 * height(i, rounding) + height(i - 1, rounding)) / step;

    // The sharpest crease of the unrounded terrain is a crest: gentle ramp into slip face.
    let crest = 1;
    for (let i = 1; i < count; i++) if (bend(i, 0) > bend(crest, 0)) crest = i;
    expect(bend(crest, 0)).toBeGreaterThan(0.3);

    let roundedBend = 0;
    for (let i = crest - 30; i <= crest + 30; i++) roundedBend = Math.max(roundedBend, bend(i));
    expect(roundedBend).toBeLessThan(0.4 * bend(crest, 0));

    expect(Math.abs(height(crest) - height(crest, 0))).toBeLessThan(0.3);
    expect(height(crest - 200)).toBe(height(crest - 200, 0)); // 20 m up the windward ramp
    expect(height(crest + 200)).toBeCloseTo(height(crest + 200, 0), 9); // 20 m down the slip face
  });

  it('raises giant dunes: crests stand well over 100 m above the floor next to them', () => {
    const world = { ...WORLD, seed: 7 };
    const [wx, wz] = world.wind;
    const step = 5;
    const heights = Array.from({ length: 6000 }, (_, i) => duneHeight(wx * i * step, wz * i * step, world));
    const window = Math.round(world.duneWavelength / step);
    let relief = 0;
    for (let i = window; i < heights.length; i++) {
      relief = Math.max(relief, heights[i] - Math.min(...heights.slice(i - window, i)));
    }
    expect(relief).toBeGreaterThan(100);
  });

  it('scales the dunes with the configured height', () => {
    const range = (tallest: number) => {
      const world = { ...WORLD, seed: 7, duneHeight: tallest };
      const [wx, wz] = world.wind;
      const heights = Array.from({ length: 3000 }, (_, i) => duneHeight(wx * i * 10, wz * i * 10, world));
      return Math.max(...heights) - Math.min(...heights);
    };
    expect(range(240)).toBeGreaterThan(1.3 * range(120));
  });

  /**
   * Largest height difference between the terrain as two mesh resolutions draw it, along
   * gentle windward flanks, away from the crests (which each resolution rounds its own way).
   */
  function flankDifference(fine: number, coarse: number): number {
    const world = { ...WORLD, seed: 7 };
    const [wx, wz] = world.wind;
    const h = (i: number, rounding: number) => duneHeight(wx * i, wz * i, world, rounding);
    let largest = 0;
    for (let i = 200; i < 9000; i += 3) {
      const slope = (h(i + 15, 64) - h(i - 15, 64)) / 30;
      const bend = Math.abs(h(i + 15, 64) - 2 * h(i, 64) + h(i - 15, 64));
      if (slope < 0.03 || slope > 0.3 || bend > 0.05) continue;
      largest = Math.max(largest, Math.abs(h(i, fine) - h(i, coarse)));
    }
    return largest;
  }

  it('rides smaller swells, under a meter tall, on the flanks of the dunes', () => {
    const swells = flankDifference(1, 16);
    expect(swells).toBeGreaterThan(0.3);
    expect(swells).toBeLessThan(1);
  });

  it('drops those swells where the terrain mesh is too coarse to draw them', () => {
    expect(flankDifference(16, 64)).toBeLessThan(0.02);
  });

  it('is flat in interdune corridors', () => {
    const world = { ...WORLD, seed: 7 };
    let found = 0;
    for (let i = 0; i < 4000 && found < 20; i++) {
      const x = i * 37.0;
      const z = i * -11.0;
      if (duneAmp(x, z, world) > 0) continue;
      found++;
      const slope = Math.abs(duneHeight(x + 1, z, world) - duneHeight(x, z, world));
      expect(slope).toBeLessThan(0.12);
    }
    expect(found).toBe(20);
  });
});
