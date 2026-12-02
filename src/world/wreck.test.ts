import { describe, expect, it } from 'vitest';
import { WRECK } from '../config/wreck';
import { WORLD } from '../config/world';
import { findStart, spawnCenter } from '../player/spawn';
import { readModel } from './models.fixture';
import { parsePrefab, placedObstacles } from './prefab';
import { clearOfSites, terrainHeight } from './sites';
import { fitGround, layCrash } from './wreck';

const dunes = (x: number, z: number) => terrainHeight(x, z, WORLD);
const anywhere = () => true;
const noSun = 0;

/** Farthest the ground strays from a plane within `reach` of a point, sampled finely. */
function unevenness(ground: (x: number, z: number) => number, x: number, z: number, reach: number): number {
  return fitGround(ground, x, z, reach, 1).uneven;
}

describe('fitGround', () => {
  it('finds the slope and the height of a tilted plane, with nothing left over', () => {
    const fit = fitGround((x, z) => 40 + 0.1 * x - 0.05 * z, 200, -300, 9, 3);
    expect(fit.height).toBeCloseTo(40 + 20 + 15, 6);
    const length = Math.hypot(0.1, 1, 0.05);
    expect(fit.up[0]).toBeCloseTo(-0.1 / length, 6);
    expect(fit.up[1]).toBeCloseTo(1 / length, 6);
    expect(fit.up[2]).toBeCloseTo(0.05 / length, 6);
    expect(fit.slope).toBeCloseTo(Math.hypot(0.1, 0.05), 6);
    expect(fit.uneven).toBeLessThan(1e-6);
  });

  it('measures how far a bump stands out of the plane around it', () => {
    const fit = fitGround((x, z) => (Math.hypot(x, z) < 2 ? 0.5 : 0), 0, 0, 9, 1.5);
    expect(fit.uneven).toBeGreaterThan(0.4);
  });
});

describe('layCrash', () => {
  it('lays the wreck on a slope as the slope lies: set a little into it, leaning with it', () => {
    const slope = (x: number, z: number) => 10 + 0.08 * x + 0.03 * z;
    const { wreck } = layCrash([50, 60], slope, anywhere, noSun);
    expect(wreck.y).toBeCloseTo(slope(wreck.x, wreck.z) - WRECK.sunk, 6);
    const length = Math.hypot(0.08, 1, 0.03);
    expect(wreck.up![0]).toBeCloseTo(-0.08 / length, 6);
    expect(wreck.up![1]).toBeCloseTo(1 / length, 6);
    expect(wreck.up![2]).toBeCloseTo(-0.03 / length, 6);
  });

  it('keeps to even ground: off the crest it was sent to, onto the nearest patch a plane fits', () => {
    // A knife-edge crest along z through the start: flat ground begins 20 m to either side.
    const crest = (x: number, _z: number) => Math.max(20 - Math.abs(x), 0) * 0.6;
    const { wreck } = layCrash([0, 0], crest, anywhere, noSun);
    expect(Math.abs(wreck.x)).toBeGreaterThanOrEqual(20 + WRECK.reach);
    expect(Math.hypot(wreck.x, wreck.z)).toBeLessThan(20 + WRECK.reach + 2 * WRECK.step);
  });

  it('never lies on ground that is taken', () => {
    const flat = () => 5;
    const { wreck } = layCrash([0, 0], flat, (x) => x > 30, noSun);
    expect(wreck.x).toBeGreaterThan(30);
  });

  it('in the dunes, wherever the walk begins, the ground under the wreck is close to a plane and gentle', () => {
    let state = 2024;
    const random = () => (state = (state * 1664525 + 1013904223) % 4294967296) / 4294967296;
    const clear = (x: number, z: number) => clearOfSites(x, z, WORLD);
    const uneven: number[] = [];
    for (let n = 0; n < 40; n++) {
      const start = findStart(dunes, ...spawnCenter(random), clear);
      const { wreck } = layCrash(start, dunes, clear, noSun);
      uneven.push(unevenness(dunes, wreck.x, wreck.z, WRECK.reach));
      expect(Math.acos(wreck.up![1])).toBeLessThan(Math.atan(WRECK.maxSlope) + 0.02);
      expect(clear(wreck.x, wreck.z)).toBe(true);
    }
    uneven.sort((a, b) => a - b);
    expect(uneven[Math.floor(uneven.length * 0.9)]).toBeLessThan(0.15);
    expect(uneven[uneven.length - 1]).toBeLessThan(0.3);
  });

  it('brings the survivor to beside the wreck, looking at it', () => {
    const { wreck, survivor } = layCrash([100, -40], () => 0, anywhere, noSun);
    const away = Math.hypot(survivor.x - wreck.x, survivor.z - wreck.z);
    expect(away).toBeCloseTo(Math.hypot(WRECK.survivor.ahead, WRECK.survivor.left), 6);
    // Forward for a yaw is (sin, -cos): it points from the survivor to the wreck.
    expect(Math.sin(survivor.yaw)).toBeCloseTo((wreck.x - survivor.x) / away, 6);
    expect(-Math.cos(survivor.yaw)).toBeCloseTo((wreck.z - survivor.z) / away, 6);
  });

  it('turns the wreck so the sun stands at the chosen angle from the survivor\'s first look', () => {
    for (const sun of [0, 1.3, -2.4]) {
      const { survivor } = layCrash([0, 0], () => 0, anywhere, sun);
      // The look, as an angle in the ground plane measured like the sun's (from +x towards +z).
      const look = Math.atan2(-Math.cos(survivor.yaw), Math.sin(survivor.yaw));
      const between = Math.atan2(Math.sin(sun - look), Math.cos(sun - look));
      expect(between).toBeCloseTo(WRECK.sunAngle, 6);
    }
  });

  it('leaves the survivor room: nothing of the wreck stands where they come to', () => {
    const prefab = parsePrefab(readModel(WRECK.model));
    const { wreck, survivor } = layCrash([0, 0], () => 0, anywhere, 0.7);
    const nearest = Math.min(...placedObstacles(prefab, wreck).map((o) => Math.hypot(o.x - survivor.x, o.z - survivor.z) - o.radius));
    expect(nearest).toBeGreaterThan(1.5);
    // And it is close enough to fill the first look.
    expect(nearest).toBeLessThan(6);
  });
});
