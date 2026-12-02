import { describe, expect, it } from 'vitest';
import { mat4 } from 'wgpu-matrix';
import { bearingTo, dialAngle, Needle } from './compass';

const DT = 1 / 60;
/** Smallest turn from one angle to another. */
const turn = (from: number, to: number) => Math.atan2(Math.sin(to - from), Math.cos(to - from));

function run(needle: Needle, target: number | null, seconds: number): number[] {
  const bearings: number[] = [];
  for (let t = 0; t < seconds - 1e-9; t += DT) {
    needle.update(DT, target);
    bearings.push(needle.bearing);
  }
  return bearings;
}

describe('bearingTo', () => {
  it('is measured like the heading of the camera: 0 towards -z, a quarter turn towards +x', () => {
    expect(bearingTo([5, 5], [5, -20])).toBeCloseTo(0);
    expect(bearingTo([5, 5], [30, 5])).toBeCloseTo(Math.PI / 2);
    expect(Math.abs(bearingTo([5, 5], [5, 30]))).toBeCloseTo(Math.PI);
    expect(bearingTo([5, 5], [-20, 5])).toBeCloseTo(-Math.PI / 2);
  });
});

describe('Needle', () => {
  it('comes to rest pointing at its target', () => {
    const needle = new Needle();
    const bearings = run(needle, 2, 6);
    expect(turn(bearings.at(-1)!, 2)).toBeCloseTo(0, 2);
    expect(Math.abs(bearings.at(-1)! - bearings.at(-2)!)).toBeLessThan(1e-4);
  });

  it('swings past it before settling, as a needle on a pin does', () => {
    const bearings = run(new Needle(), 1, 6);
    const most = Math.max(...bearings);
    expect(most).toBeGreaterThan(1.1);
    expect(most).toBeLessThan(1.9);
  });

  it('takes the short way around', () => {
    const needle = new Needle();
    run(needle, 3, 6);
    const bearings = run(needle, -3, 6); // 0.28 rad away through the south, not 6 rad back through the north
    for (const bearing of bearings) expect(Math.abs(turn(bearing, Math.PI))).toBeLessThan(0.5);
    expect(turn(bearings.at(-1)!, -3)).toBeCloseTo(0, 2);
  });

  it('turns idly when there is nothing left to point to', () => {
    const needle = new Needle();
    run(needle, 1, 6);
    const bearings = run(needle, null, 6);
    const [a, b, c] = bearings.slice(-3);
    expect(b - a).toBeGreaterThan(0.01);
    expect(c - b).toBeCloseTo(b - a, 4); // at a steady rate
  });
});

describe('dialAngle', () => {
  it('is 0 when the needle points to where the fingers do, a quarter turn towards the thumb', () => {
    // Held with the fingers (model x) to the east and the thumb (model z) to the south.
    const hold = mat4.identity();
    expect(dialAngle(Math.PI / 2, hold)).toBeCloseTo(0);
    expect(dialAngle(Math.PI, hold)).toBeCloseTo(Math.PI / 2);
  });

  it('stays on its bearing in the world when the hand turns under it', () => {
    const turned = mat4.rotationY(-0.4); // the fingers swing 0.4 rad from east towards south
    expect(dialAngle(Math.PI / 2, turned)).toBeCloseTo(-0.4);
  });

  it('is read on the dial as it is held, tilted included', () => {
    const tilted = mat4.rotationZ(0.5); // the fingers lifted half a radian
    expect(dialAngle(Math.PI / 2, tilted)).toBeCloseTo(0);
    expect(dialAngle(Math.PI, tilted)).toBeCloseTo(Math.PI / 2);
  });
});
