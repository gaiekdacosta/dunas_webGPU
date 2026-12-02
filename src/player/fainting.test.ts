import { describe, expect, it } from 'vitest';
import { FAINTING } from '../config/fainting';
import { faintingPose } from './fainting';

const STEP = 1 / 60;
const times = (from: number, to: number) => Array.from({ length: Math.round((to - from) / STEP) + 1 }, (_, i) => from + i * STEP);

describe('passing out with the last relic found', () => {
  it('leaves a moment for the news of the find: nothing changes yet', () => {
    for (const t of times(0, FAINTING.delay)) {
      const pose = faintingPose(t);
      expect([pose.blur, pose.ghost, pose.glare, pose.hearing, pose.white, pose.sink, pose.roll]).toEqual([0, 0, 1, 1, 0, 0, 0]);
      expect(pose.fallen).toBe(false);
      expect(pose.done).toBe(false);
    }
  });

  it('sees double and dazzled while still on its feet', () => {
    const pose = faintingPose(FAINTING.fall);
    expect(pose.ghost).toBeGreaterThan(0.5);
    expect(pose.glare).toBeGreaterThan(1.5);
    expect(pose.hearing).toBeLessThan(0.5);
    expect(pose.sink).toBe(0);
    expect(faintingPose(FAINTING.fall - STEP).fallen).toBe(false);
    expect(pose.fallen).toBe(true);
  });

  it('goes all white before the walk is over, and stays white', () => {
    expect(faintingPose(FAINTING.fall).white).toBeLessThan(0.2);
    for (const t of times(FAINTING.white, FAINTING.length + 1)) expect(faintingPose(t).white).toBe(1);
    expect(faintingPose(FAINTING.length - STEP).done).toBe(false);
    expect(faintingPose(FAINTING.length).done).toBe(true);
    expect(FAINTING.length).toBeGreaterThan(FAINTING.white);
  });

  it('only gets worse: no step back towards clear sight, and no jump from one frame to the next', () => {
    let before = faintingPose(0);
    for (const t of times(STEP, FAINTING.length + 0.5)) {
      const pose = faintingPose(t);
      for (const key of ['blur', 'ghost', 'glare', 'white', 'sink', 'roll'] as const) expect(pose[key]).toBeGreaterThanOrEqual(before[key]);
      expect(pose.hearing).toBeLessThanOrEqual(before.hearing);
      expect(pose.white - before.white).toBeLessThan(0.05);
      expect(pose.sink - before.sink).toBeLessThan(0.02);
      expect(pose.roll - before.roll).toBeLessThan(0.02);
      before = pose;
    }
    expect(before.sink).toBe(FAINTING.sink);
    expect(before.hearing).toBe(0);
  });

  it('for those who asked for less motion, only the white comes: the view stays still and sharp', () => {
    for (const t of times(0, FAINTING.length + 0.5)) {
      const pose = faintingPose(t, true);
      expect([pose.blur, pose.ghost, pose.glare, pose.sink, pose.roll]).toEqual([0, 0, 1, 0, 0]);
    }
    expect(faintingPose(FAINTING.white, true).white).toBe(1);
    expect(faintingPose(FAINTING.length, true).done).toBe(true);
  });
});
