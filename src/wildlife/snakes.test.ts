import { describe, expect, it } from 'vitest';
import { SNAKES } from '../config/wildlife';
import { bodyAt, crossing, Snakes, SPINE_POINTS, type Crossing } from './snakes';

const flat = () => 0;
const LENGTH = 1.25;
/** A fixed sequence instead of chance. */
const sequence = (...values: number[]) => {
  let i = 0;
  return () => values[i++ % values.length];
};
const straight: Crossing = { x: 0, z: 0, dirX: 1, dirZ: 0, length: 2 * SNAKES.range, phase: 0 };

/** The points of a body as [x, y, z] rows. */
const rows = (spine: Float64Array) => Array.from({ length: spine.length / 4 }, (_, i) => [...spine.slice(i * 4, i * 4 + 3)]);

describe('the path of a snake across the sand', () => {
  it('passes in front of the player, within reach of the eye', () => {
    for (const draw of [0.1, 0.5, 0.9]) {
      const path = crossing([100, -40], 0.6, sequence(draw, 0.3, 0.7, 0.2));
      // Nearest point of the path to the player.
      const along = (100 - path.x) * path.dirX + (-40 - path.z) * path.dirZ;
      const nearest = [path.x + path.dirX * along, path.z + path.dirZ * along];
      const away = Math.hypot(nearest[0] - 100, nearest[1] + 40);
      expect(away).toBeGreaterThanOrEqual(SNAKES.pass[0] - 1e-6);
      expect(away).toBeLessThanOrEqual(SNAKES.pass[1] + 1e-6);
      // Ahead of the player: yaw 0.6 looks towards (sin, -cos).
      const ahead = (nearest[0] - 100) * Math.sin(0.6) + (nearest[1] + 40) * -Math.cos(0.6);
      expect(ahead).toBeGreaterThan(0);
    }
  });

  it('begins and ends too far away to be seen appearing', () => {
    const path = crossing([0, 0], 0, sequence(0.4, 0.6, 0.1, 0.8));
    expect(Math.hypot(path.x, path.z)).toBeGreaterThanOrEqual(SNAKES.range);
    const end = [path.x + path.dirX * path.length, path.z + path.dirZ * path.length];
    expect(Math.hypot(end[0], end[1])).toBeGreaterThanOrEqual(SNAKES.range);
    expect(Math.hypot(path.dirX, path.dirZ)).toBeCloseTo(1, 6);
  });
});

describe('the body of a snake', () => {
  it('keeps its length however it bends: the points stay evenly spaced along it', () => {
    const spine = rows(bodyAt(straight, 20, LENGTH, flat));
    expect(spine).toHaveLength(SPINE_POINTS);
    const spacing = LENGTH / (SPINE_POINTS - 1);
    for (let i = 1; i < spine.length; i++) {
      const gap = Math.hypot(spine[i][0] - spine[i - 1][0], spine[i][2] - spine[i - 1][2]);
      expect(gap).toBeGreaterThan(spacing * 0.97);
      expect(gap).toBeLessThan(spacing * 1.03);
    }
  });

  it('swings to both sides of its path, the head less than the body', () => {
    const spine = rows(bodyAt(straight, 20, LENGTH, flat));
    const side = spine.map((p) => p[2]);
    expect(Math.max(...side)).toBeGreaterThan(SNAKES.amplitude * 0.8);
    expect(Math.min(...side)).toBeLessThan(-SNAKES.amplitude * 0.8);
    for (let traveled = 20; traveled < 20.4; traveled += 0.03) {
      const head = rows(bodyAt(straight, traveled, LENGTH, flat))[0];
      expect(Math.abs(head[2])).toBeLessThanOrEqual(SNAKES.amplitude * SNAKES.headSwing + 1e-6);
    }
  });

  it('follows its own track: where the middle of the body is, the part behind it comes next', () => {
    const now = rows(bodyAt(straight, 20, LENGTH, flat));
    const later = rows(bodyAt(straight, 20.2, LENGTH, flat));
    // Distance on the sand from a spot to the body, taken as straight pieces between its points.
    const toBody = (spot: number[], body: number[][]) =>
      Math.min(
        ...body.slice(1).map((b, i) => {
          const a = body[i];
          const [dx, dz] = [b[0] - a[0], b[2] - a[2]];
          const t = Math.min(Math.max(((spot[0] - a[0]) * dx + (spot[2] - a[2]) * dz) / (dx * dx + dz * dz), 0), 1);
          return Math.hypot(spot[0] - a[0] - dx * t, spot[2] - a[2] - dz * t);
        }),
      );
    for (const spot of now.slice(12, 24)) expect(toBody(spot, later)).toBeLessThan(0.003);
  });

  it('lies on the ground, head first along the path', () => {
    const slope = (x: number, z: number) => 0.3 * x + 0.1 * z;
    const spine = rows(bodyAt(straight, 20, LENGTH, slope));
    for (const [x, y, z] of spine) expect(y).toBeCloseTo(slope(x, z), 5);
    expect(spine[0][0]).toBeCloseTo(20, 6);
    expect(spine.at(-1)![0]).toBeLessThan(20 - LENGTH * 0.8);
  });
});

describe('the snakes around the player', () => {
  const everywhere = () => true;

  it('has none at first, then one sets out across the sand', () => {
    const snakes = new Snakes(LENGTH, sequence(0.5));
    snakes.update(0.016, [0, 0], 0, flat, everywhere);
    expect(snakes.count).toBe(0);
    snakes.update(SNAKES.pause[1], [0, 0], 0, flat, everywhere);
    expect(snakes.count).toBe(1);
  });

  it('moves it at a snake\'s pace and lets it go at the end of its path', () => {
    const snakes = new Snakes(LENGTH, sequence(0.5));
    snakes.update(SNAKES.pause[1], [0, 0], 0, flat, everywhere);
    const before = [...snakes.spines.slice(0, 3)];
    snakes.update(0.5, [0, 0], 0, flat, everywhere);
    const after = [...snakes.spines.slice(0, 3)];
    const moved = Math.hypot(after[0] - before[0], after[2] - before[2]);
    expect(moved).toBeGreaterThan(SNAKES.speed * 0.5 * 0.9);
    expect(moved).toBeLessThan(SNAKES.speed * 0.5 * 1.1);
    // Long enough to finish the crossing; no other sets out in so short a wait.
    const crossingTime = (2 * SNAKES.range + LENGTH + 2) / SNAKES.speed;
    for (let t = 0; t < crossingTime; t += 0.1) snakes.update(0.1, [0, 0], 0, flat, () => false);
    expect(snakes.count).toBe(0);
  });

  it('can be told to send one at once, already on its way', () => {
    const snakes = new Snakes(LENGTH, sequence(0.5));
    snakes.send([0, 0], 0, SNAKES.range - 2);
    snakes.update(0, [0, 0], 0, flat, everywhere);
    expect(snakes.count).toBe(1);
    // Two meters short of the point of its path nearest to the player, which is straight ahead (-z).
    const [x, , z] = snakes.spines;
    expect(Math.abs(x)).toBeGreaterThan(1.9);
    expect(Math.abs(x)).toBeLessThan(2.1);
    expect(z).toBeLessThan(-SNAKES.pass[0] + 0.1);
  });

  it('never sends one over a place that is taken, such as a pool', () => {
    const snakes = new Snakes(LENGTH, sequence(0.5));
    for (let i = 0; i < 20; i++) snakes.update(SNAKES.pause[1], [0, 0], 0, flat, () => false);
    expect(snakes.count).toBe(0);
  });

  it('never has more than a few at once', () => {
    const snakes = new Snakes(LENGTH, sequence(0.2, 0.7, 0.4, 0.9));
    for (let i = 0; i < 40; i++) snakes.update(SNAKES.pause[1] / 4, [0, 0], 0, flat, everywhere);
    expect(snakes.count).toBeLessThanOrEqual(SNAKES.max);
  });
});
