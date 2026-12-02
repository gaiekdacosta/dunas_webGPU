import { describe, expect, it } from 'vitest';
import { HeadMotion, MAX_FOV_KICK, MAX_LEAN } from './animation';
import { PACE } from './controller';

const DT = 1 / 60;
/** Runs the head for a while with a constant walker state and returns the last pose. */
function settle(velocity: [number, number], yaw = 0, seconds = 3) {
  const head = new HeadMotion();
  let pose = head.update(DT, { velocity, stride: 0 }, yaw, 0);
  for (let t = DT; t < seconds; t += DT) pose = head.update(DT, { velocity, stride: t * 2 }, yaw, t);
  return pose;
}

describe('HeadMotion', () => {
  it('leans into sideways motion, and not at all when going straight ahead', () => {
    // Facing -z (yaw 0), +x is to the right.
    const right = settle([PACE.slow, 0]);
    const left = settle([-PACE.slow, 0]);
    expect(right.roll).toBeGreaterThan(0);
    expect(left.roll).toBeCloseTo(-right.roll, 5);
    expect(Math.abs(right.roll)).toBeLessThanOrEqual(MAX_LEAN);
    expect(settle([0, -PACE.fast]).roll).toBeCloseTo(0, 5);
  });

  it('eases into the lean instead of snapping to it', () => {
    const head = new HeadMotion();
    const first = head.update(DT, { velocity: [PACE.fast, 0], stride: 0 }, 0, 0);
    expect(Math.abs(first.roll)).toBeLessThan(0.3 * MAX_LEAN);
  });

  it('widens the view a little at a run, not at a walk', () => {
    expect(settle([0, -PACE.slow]).fovKick).toBeCloseTo(0, 3);
    expect(settle([0, -PACE.fast]).fovKick).toBeCloseTo(MAX_FOV_KICK, 3);
    expect(MAX_FOV_KICK).toBeLessThan(0.12); // under 7 degrees: felt, not seen
  });

  it('breathes when standing still: a few millimeters, slowly', () => {
    const head = new HeadMotion();
    const lifts: number[] = [];
    for (let t = 0; t < 8; t += DT) lifts.push(head.update(DT, { velocity: [0, 0], stride: 0 }, 0, t).lift);
    expect(Math.max(...lifts) - Math.min(...lifts)).toBeGreaterThan(0.003);
    expect(Math.max(...lifts.map(Math.abs))).toBeLessThan(0.01);
  });

  it('bobs with the steps while moving', () => {
    const head = new HeadMotion();
    const lifts: number[] = [];
    for (let i = 0; i < 120; i++) lifts.push(head.update(DT, { velocity: [0, -PACE.slow], stride: i / 30 }, 0, i * DT).lift);
    expect(Math.max(...lifts) - Math.min(...lifts)).toBeGreaterThan(0.01);
  });
});
