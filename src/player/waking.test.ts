import { describe, expect, it } from 'vitest';
import { WAKING } from '../config/waking';
import { EYE_HEIGHT } from './controller';
import { wakingPose } from './waking';

const STEP = 1 / 60;
const times = (from: number, to: number) => Array.from({ length: Math.round((to - from) / STEP) + 1 }, (_, i) => from + i * STEP);

describe('waking up by the wreck', () => {
  it('begins in the dark, lying on the sand, deaf to the desert', () => {
    const pose = wakingPose(0);
    expect(pose.lids).toBe(0);
    expect(pose.glow).toBe(0);
    expect(pose.height).toBeLessThan(0.35);
    expect(Math.abs(pose.roll)).toBeGreaterThan(1);
    expect(pose.hearing).toBe(0);
    expect(pose.done).toBe(false);
  });

  it('stays black for a moment before the first light comes through the eyelids', () => {
    for (const t of times(0, WAKING.dark - 0.5)) expect(wakingPose(t).lids).toBe(0);
    expect(wakingPose(WAKING.dark - 0.6).glow).toBe(0);
    expect(wakingPose(WAKING.dark).glow).toBeGreaterThan(0.9);
  });

  it('opens the eyes in blinks, each wider than the last, before they stay open', () => {
    const lids = times(0, WAKING.length).map((t) => wakingPose(t).lids);
    // Every stretch with the eyes open, as the widest they got in it.
    const openings: number[] = [];
    let widest = 0;
    for (const lid of lids) {
      if (lid > 0.02) widest = Math.max(widest, lid);
      else if (widest > 0) {
        openings.push(widest);
        widest = 0;
      }
    }
    openings.push(widest);
    expect(openings.length).toBe(WAKING.blinks.length + 1);
    for (let i = 1; i < openings.length; i++) expect(openings[i]).toBeGreaterThan(openings[i - 1]);
    expect(openings[0]).toBeLessThan(0.4);
    expect(openings[openings.length - 1]).toBe(1);
  });

  it('sees double and out of focus at first, dazzled; all of it clears', () => {
    const first = wakingPose(WAKING.blinks[0].at + WAKING.blinks[0].open);
    expect(first.blur).toBeGreaterThan(0.8);
    expect(first.ghost).toBeGreaterThan(0.8);
    expect(first.glare).toBeGreaterThan(1.5);
    const blur = times(0, WAKING.length).map((t) => wakingPose(t).blur);
    for (let i = 1; i < blur.length; i++) expect(blur[i]).toBeLessThanOrEqual(blur[i - 1] + 1e-9);
    const last = wakingPose(WAKING.length);
    expect([last.blur, last.ghost, last.glare, last.hearing]).toEqual([0, 0, 1, 1]);
  });

  it('only lifts the head once the eyes stay open, and never sinks back', () => {
    for (const t of times(0, WAKING.open)) expect(wakingPose(t).height).toBeLessThan(0.35);
    const heights = times(0, WAKING.length).map((t) => wakingPose(t).height);
    for (let i = 1; i < heights.length; i++) expect(heights[i]).toBeGreaterThanOrEqual(heights[i - 1] - 0.004); // but for a breath
  });

  it('ends on its feet, facing the wreck, with nothing left of the daze', () => {
    for (const t of [WAKING.length, WAKING.length + 5]) {
      const pose = wakingPose(t);
      expect(pose.done).toBe(true);
      expect(pose.lids).toBe(1);
      expect(pose.height).toBe(EYE_HEIGHT);
      expect([pose.roll, pose.turn, pose.aside]).toEqual([0, 0, 0]);
      expect(pose.pitch).toBeCloseTo(WAKING.pitch[1], 9);
    }
    expect(wakingPose(WAKING.length - 0.2).done).toBe(false);
  });

  it('moves like a body: no jump from one frame to the next', () => {
    let before = wakingPose(0);
    for (const t of times(STEP, WAKING.length + 0.5)) {
      const pose = wakingPose(t);
      expect(Math.abs(pose.height - before.height)).toBeLessThan(0.02);
      expect(Math.abs(pose.roll - before.roll)).toBeLessThan(0.03);
      expect(Math.abs(pose.pitch - before.pitch)).toBeLessThan(0.02);
      expect(Math.abs(pose.turn - before.turn)).toBeLessThan(0.02);
      expect(Math.abs(pose.aside - before.aside)).toBeLessThan(0.02);
      expect(Math.abs(pose.lids - before.lids)).toBeLessThan(0.12);
      before = pose;
    }
  });

  it('for those who asked for less motion, only the dark lifts: the view is already standing still', () => {
    for (const t of times(0, WAKING.gentle + 0.5)) {
      const pose = wakingPose(t, true);
      expect(pose.height).toBe(EYE_HEIGHT);
      expect([pose.roll, pose.turn, pose.aside, pose.blur, pose.ghost]).toEqual([0, 0, 0, 0, 0]);
    }
    expect(wakingPose(0, true).lids).toBe(0);
    expect(wakingPose(WAKING.gentle, true).lids).toBe(1);
    expect(wakingPose(WAKING.gentle, true).done).toBe(true);
    expect(wakingPose(WAKING.gentle - 0.2, true).done).toBe(false);
  });
});
