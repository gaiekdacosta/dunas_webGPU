import { describe, expect, it } from 'vitest';
import { ChunkWindow } from './chunks';

describe('ChunkWindow', () => {
  it('requests every chunk of the window on the first update', () => {
    const jobs = new ChunkWindow().update(0.2, 0.2);
    expect(jobs).toHaveLength(16);
  });

  it('requests nothing while the camera stays in the same window', () => {
    const w = new ChunkWindow();
    w.update(0.2, 0.2);
    expect(w.update(0.4, -0.3)).toHaveLength(0);
  });

  it('requests only the entering column when moving one chunk east', () => {
    const w = new ChunkWindow();
    w.update(0, 0);
    const jobs = w.update(1, 0);
    expect(jobs).toHaveLength(4);
    expect(new Set(jobs.map((j) => j.cx))).toEqual(new Set([2]));
  });

  it('maps chunks to toroidal slots, including negative coordinates', () => {
    const jobs = new ChunkWindow().update(0, 0);
    for (const j of jobs) {
      expect(j.slotX).toBe(((j.cx % 4) + 4) % 4);
      expect(j.slotZ).toBe(((j.cz % 4) + 4) % 4);
    }
    expect(new Set(jobs.map((j) => `${j.slotX},${j.slotZ}`)).size).toBe(16);
  });

  it('always covers the camera by at least 1.5 chunks on each side', () => {
    const w = new ChunkWindow();
    for (const cam of [-3.49, -0.5, 0.49, 7.51]) {
      w.update(cam, cam);
      expect(cam - w.originX).toBeGreaterThanOrEqual(1.5);
      expect(w.originX + 4 - cam).toBeGreaterThanOrEqual(1.5);
    }
  });
});
