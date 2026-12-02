import { describe, expect, it } from 'vitest';
import { halton, jitterOffset } from './jitter';

describe('halton', () => {
  it('follows the radical inverse sequence', () => {
    expect([1, 2, 3, 4].map((i) => halton(i, 2))).toEqual([0.5, 0.25, 0.75, 0.125]);
    expect(halton(1, 3)).toBeCloseTo(1 / 3);
    expect(halton(2, 3)).toBeCloseTo(2 / 3);
  });
});

describe('jitterOffset', () => {
  it('stays within half a pixel, in clip units', () => {
    for (let frame = 0; frame < 32; frame++) {
      const [x, y] = jitterOffset(frame, 1280, 720);
      expect(Math.abs(x)).toBeLessThanOrEqual(1 / 1280);
      expect(Math.abs(y)).toBeLessThanOrEqual(1 / 720);
    }
  });

  it('repeats after 16 frames and covers the pixel evenly', () => {
    expect(jitterOffset(3, 800, 600)).toEqual(jitterOffset(19, 800, 600));
    const xs = Array.from({ length: 16 }, (_, f) => jitterOffset(f, 2, 2)[0]);
    expect(xs.reduce((a, b) => a + b, 0) / 16).toBeCloseTo(0, 1);
    expect(new Set(xs).size).toBe(16);
  });
});
