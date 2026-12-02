import { describe, expect, it } from 'vitest';
import { WORLD } from '../config/world';
import { terrainHeight } from '../world/sites';
import { findStart, SPAWN_RANGE, spawnCenter, viewpoint } from './spawn';

describe('spawnCenter', () => {
  it('picks a different place of the map for different draws, always within range', () => {
    const draws = [0.01, 0.2, 0.37, 0.5, 0.81, 0.99];
    const centers = draws.map((a) => spawnCenter(() => a));
    for (const [x, z] of centers) expect(Math.hypot(x, z)).toBeLessThanOrEqual(SPAWN_RANGE);
    expect(new Set(centers.map(([x, z]) => `${Math.round(x)},${Math.round(z)}`)).size).toBe(draws.length);
  });

  it('spreads over the whole range instead of clustering at the origin', () => {
    let state = 12345;
    const random = () => (state = (state * 1664525 + 1013904223) % 4294967296) / 4294967296;
    const distances = Array.from({ length: 400 }, () => Math.hypot(...spawnCenter(random)));
    expect(distances.filter((d) => d > SPAWN_RANGE / 2).length).toBeGreaterThan(200);
  });
});

describe('findStart', () => {
  const ground = (x: number, z: number) => terrainHeight(x, z, { ...WORLD, seed: 7 });
  const clear = () => true;

  it('begins the walk on high ground near the given place', () => {
    const [x, z] = findStart(ground, 3000, -2000, clear);
    expect(Math.hypot(x - 3000, z + 2000)).toBeLessThan(2200);
    const heights: number[] = [];
    for (let gx = 1500; gx <= 4500; gx += 150) {
      for (let gz = -3500; gz <= -500; gz += 150) heights.push(ground(gx, gz));
    }
    heights.sort((a, b) => a - b);
    expect(ground(x, z)).toBeGreaterThan(heights[Math.floor(heights.length * 0.9)]);
  });

  it('stands on a gentle slope, not on a slip face', () => {
    const [x, z] = findStart(ground, 0, 0, clear);
    const slope = Math.hypot(ground(x + 1, z) - ground(x - 1, z), ground(x, z + 1) - ground(x, z - 1)) / 2;
    expect(slope).toBeLessThan(0.2);
  });

  it('never starts on a spot that is not clear, such as inside a structure', () => {
    const [x0, z0] = findStart(ground, 0, 0, clear);
    const [x, z] = findStart(ground, 0, 0, (px, pz) => Math.hypot(px - x0, pz - z0) > 300);
    expect(Math.hypot(x - x0, z - z0)).toBeGreaterThan(300);
  });
});

describe('viewpoint', () => {
  it('stands the given distance away from a place, looking at it', () => {
    for (const angle of [0, 1.3, 2.9, 4.4]) {
      const view = viewpoint(120, -40, angle, 45);
      expect(Math.hypot(view.x - 120, view.z + 40)).toBeCloseTo(45, 6);
      // Yaw 0 looks towards -z: the forward vector is (sin yaw, -cos yaw).
      expect(view.x + Math.sin(view.yaw) * 45).toBeCloseTo(120, 6);
      expect(view.z - Math.cos(view.yaw) * 45).toBeCloseTo(-40, 6);
    }
  });

  it('stands on the side the place faces', () => {
    const view = viewpoint(0, 0, 0, 10);
    expect(view.x).toBeCloseTo(10, 6);
    expect(view.z).toBeCloseTo(0, 6);
  });
});
