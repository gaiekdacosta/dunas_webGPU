import { describe, expect, it } from 'vitest';
import { Walker } from '../player/controller';
import { Footsteps, STANCE } from './footprints';

const flat = () => 0;
const DT = 1 / 60;

/** Walks straight towards +x for a while and collects the footprints left behind. */
function walk(seconds: number, fast = false) {
  const walker = new Walker(0, 0, flat);
  const steps = new Footsteps(walker);
  const prints = [];
  for (let t = 0; t < seconds; t += DT) {
    walker.step(DT, { ahead: 1, side: 0, yaw: Math.PI / 2, fast }, flat);
    prints.push(...steps.update(walker));
  }
  return { walker, prints };
}

describe('Footsteps', () => {
  it('leaves nothing while the player stands still', () => {
    const walker = new Walker(0, 0, flat);
    const steps = new Footsteps(walker);
    for (let i = 0; i < 120; i++) {
      walker.step(DT, { ahead: 0, side: 0, yaw: 0, fast: false }, flat);
      expect(steps.update(walker)).toHaveLength(0);
    }
  });

  it('leaves one footprint for every step taken', () => {
    const { walker, prints } = walk(6);
    expect(prints.length).toBe(Math.floor(walker.stride));
    expect(prints.length).toBeGreaterThan(8);
  });

  it('alternates left and right of the path, a stance apart', () => {
    const { prints } = walk(6);
    for (let i = 1; i < prints.length; i++) {
      expect(Math.sign(prints[i].z)).toBe(-Math.sign(prints[i - 1].z));
      expect(Math.abs(prints[i].z - prints[i - 1].z)).toBeCloseTo(STANCE, 2);
    }
  });

  it('points each footprint the way the player is going', () => {
    const { prints } = walk(3);
    for (const print of prints) {
      expect(print.dirX).toBeCloseTo(1, 3);
      expect(print.dirZ).toBeCloseTo(0, 3);
    }
  });

  it('spaces the footprints further apart when moving fast', () => {
    const spacing = (prints: { x: number }[]) => prints[prints.length - 1].x - prints[prints.length - 2].x;
    expect(spacing(walk(6, true).prints)).toBeGreaterThan(1.3 * spacing(walk(6).prints));
  });
});
