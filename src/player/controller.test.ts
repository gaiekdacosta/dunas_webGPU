import { describe, expect, it } from 'vitest';
import { EYE_HEIGHT, headBob, PACE, Walker, type WalkInput } from './controller';

const flat = () => 0;
const ahead: WalkInput = { ahead: 1, side: 0, yaw: Math.PI / 2, fast: false }; // facing +x
const idle: WalkInput = { ahead: 0, side: 0, yaw: Math.PI / 2, fast: false };
const DT = 1 / 60;

function run(walker: Walker, input: WalkInput, seconds: number, ground: (x: number, z: number) => number): void {
  for (let t = 0; t < seconds; t += DT) walker.step(DT, input, ground);
}
const speed = (w: Walker) => Math.hypot(w.velocity[0], w.velocity[1]);

describe('Walker', () => {
  it('stands at eye height above the ground', () => {
    const walker = new Walker(3, -2, () => 10);
    expect(walker.position).toEqual([3, 10 + EYE_HEIGHT, -2]);
  });

  it('picks up speed gradually and settles at a walking pace', () => {
    const walker = new Walker(0, 0, flat);
    walker.step(DT, ahead, flat);
    expect(speed(walker)).toBeGreaterThan(0);
    expect(speed(walker)).toBeLessThan(0.2 * PACE.slow);
    run(walker, ahead, 2, flat);
    expect(speed(walker)).toBeCloseTo(PACE.slow, 1);
    expect(walker.position[0]).toBeGreaterThan(2); // went the way it faces
    expect(walker.position[2]).toBeCloseTo(0, 6);
  });

  it('moves fast while Shift is held', () => {
    const walker = new Walker(0, 0, flat);
    run(walker, { ...ahead, fast: true }, 2, flat);
    expect(speed(walker)).toBeCloseTo(PACE.fast, 1);
    expect(PACE.fast).toBeGreaterThan(PACE.slow);
    // Fast enough to cross a dune a kilometer long in under two minutes, yet still a person on foot.
    expect(PACE.slow).toBeGreaterThanOrEqual(4.5);
    expect(PACE.fast).toBeGreaterThanOrEqual(9);
    expect(PACE.fast).toBeLessThanOrEqual(10.5);
  });

  it('eases to a stop instead of halting at once', () => {
    const walker = new Walker(0, 0, flat);
    run(walker, ahead, 2, flat);
    walker.step(DT, idle, flat);
    expect(speed(walker)).toBeGreaterThan(0.8 * PACE.slow);
    run(walker, idle, 2, flat);
    expect(speed(walker)).toBeLessThan(0.02);
  });

  it('is no faster on a diagonal', () => {
    const walker = new Walker(0, 0, flat);
    run(walker, { ...ahead, side: 1 }, 2, flat);
    expect(speed(walker)).toBeCloseTo(PACE.slow, 1);
  });

  it('keeps the eyes at head height while the ground rises', () => {
    const ramp = (x: number) => 0.2 * x;
    const walker = new Walker(0, 0, ramp);
    run(walker, ahead, 3, ramp);
    expect(walker.position[1]).toBeCloseTo(ramp(walker.position[0]) + EYE_HEIGHT, 1);
  });

  it('climbs a dune much slower than it comes down', () => {
    const slope = (x: number) => 0.36 * x; // about 20 degrees
    const up = new Walker(0, 0, slope);
    run(up, ahead, 3, slope);
    const down = new Walker(0, 0, slope);
    run(down, { ...ahead, yaw: -Math.PI / 2 }, 3, slope);
    expect(speed(up)).toBeLessThan(0.6 * speed(down));
  });

  it('slides down sand steeper than it can hold', () => {
    const slipFace = (x: number) => 0.65 * x; // about 33 degrees
    const walker = new Walker(0, 0, slipFace);
    run(walker, idle, 2, slipFace);
    expect(walker.position[0]).toBeLessThan(-0.5);
  });
});

describe('Walker stays on the ground', () => {
  it('has no way to rise above eye height, whatever the input', () => {
    const hills = (x: number, z: number) => 20 * Math.sin(x / 40) * Math.cos(z / 55);
    const walker = new Walker(0, 0, hills);
    for (let i = 0; i < 1200; i++) {
      walker.step(DT, { ahead: 1, side: Math.sin(i / 90), yaw: i / 200, fast: i % 300 < 150 }, hills);
      const height = walker.position[1] - hills(walker.position[0], walker.position[2]);
      expect(height).toBeGreaterThan(EYE_HEIGHT - 0.25);
      expect(height).toBeLessThan(EYE_HEIGHT + 0.25);
    }
  });
});

describe('Walker and obstacles', () => {
  const tower = [{ x: 10, z: 0, radius: 3 }];

  it('cannot walk through an obstacle', () => {
    const walker = new Walker(0, 0, flat);
    for (let t = 0; t < 8; t += DT) {
      walker.step(DT, ahead, flat, tower);
      expect(Math.hypot(walker.position[0] - 10, walker.position[2])).toBeGreaterThanOrEqual(3 - 1e-6);
    }
  });

  it('slides around it when coming at an angle, instead of sticking', () => {
    const walker = new Walker(0, 1.5, flat);
    run(walker, ahead, 0, flat);
    for (let t = 0; t < 8; t += DT) walker.step(DT, ahead, flat, tower);
    expect(walker.position[0]).toBeGreaterThan(14); // got past it
  });
});

describe('headBob', () => {
  it('is still at rest and stays within a few centimeters while moving', () => {
    expect(headBob(12.3, 0)).toEqual([0, 0]);
    for (let stride = 0; stride < 5; stride += 0.07) {
      const [sway, lift] = headBob(stride, PACE.fast);
      expect(Math.abs(sway)).toBeLessThanOrEqual(0.03);
      expect(Math.abs(lift)).toBeLessThanOrEqual(0.05);
    }
  });
});
