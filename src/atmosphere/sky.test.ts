import { describe, expect, it } from 'vitest';
import { needsRefresh } from './sky';

describe('needsRefresh', () => {
  const sun: [number, number, number] = [0, 1, 0];
  const last = { sun, height: 100 };

  it('refreshes on the first frame', () => {
    expect(needsRefresh(undefined, sun, 100)).toBe(true);
  });

  it('refreshes when the sun turns past about 0.25 degrees', () => {
    const turned = (degrees: number): [number, number, number] => {
      const a = (degrees * Math.PI) / 180;
      return [Math.sin(a), Math.cos(a), 0];
    };
    expect(needsRefresh(last, turned(0.3), 100)).toBe(true);
    expect(needsRefresh(last, turned(0.2), 100)).toBe(false);
  });

  it('refreshes when the camera climbs or drops 4 m', () => {
    expect(needsRefresh(last, sun, 104)).toBe(true);
    expect(needsRefresh(last, sun, 96)).toBe(true);
    expect(needsRefresh(last, sun, 103.9)).toBe(false);
  });

  it('keeps the LUTs when neither moved', () => {
    expect(needsRefresh(last, sun, 100)).toBe(false);
  });
});
