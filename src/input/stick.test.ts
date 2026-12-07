import { describe, expect, it } from 'vitest';
import { RUN_PUSH, stickPush } from './stick';

describe('stickPush', () => {
  it('reads the thumb to the right of the center as a push to the right, and above it as ahead', () => {
    expect(stickPush(30, 0, 60)[0]).toBeCloseTo(0.5);
    expect(stickPush(30, 0, 60)[1]).toBeCloseTo(0);
    const [side, ahead] = stickPush(0, -30, 60);
    expect(side).toBeCloseTo(0);
    expect(ahead).toBeCloseTo(0.5);
  });

  it('never pushes harder than the rim, however far the thumb slides', () => {
    const [side, ahead] = stickPush(300, -400, 60);
    expect(Math.hypot(side, ahead)).toBeCloseTo(1);
    expect(side).toBeCloseTo(0.6);
    expect(ahead).toBeCloseTo(0.8);
  });

  it('stays still while the thumb rests near the center', () => {
    expect(stickPush(3, -4, 60)).toEqual([0, 0]);
    expect(stickPush(0, 0, 60)).toEqual([0, 0]);
  });

  it('runs only with the stick at the rim', () => {
    expect(Math.hypot(...stickPush(0, -60, 60))).toBeGreaterThanOrEqual(RUN_PUSH);
    expect(Math.hypot(...stickPush(0, -40, 60))).toBeLessThan(RUN_PUSH);
  });
});
