import { describe, expect, it } from 'vitest';
import { MOUNTAINS } from '../config/wildlife';
import { mountainRanges } from './mountains';

describe('the mountain ranges on the horizon', () => {
  const ranges = mountainRanges(1337);

  it('are the same for the same world', () => {
    expect(mountainRanges(1337)).toEqual(ranges);
    expect(mountainRanges(7)).not.toEqual(ranges);
  });

  it('stand beyond the dunes, all around the horizon', () => {
    expect(ranges).toHaveLength(MOUNTAINS.count);
    const bearings = ranges.map((range) => Math.atan2(range.z, range.x)).sort((a, b) => a - b);
    bearings.forEach((bearing, i) => {
      const next = i + 1 < bearings.length ? bearings[i + 1] : bearings[0] + 2 * Math.PI;
      // No two in the same direction, and no half of the horizon left empty.
      expect(next - bearing).toBeGreaterThan(0.5);
      expect(next - bearing).toBeLessThan(Math.PI);
    });
    for (const range of ranges) {
      const away = Math.hypot(range.x, range.z);
      expect(away).toBeGreaterThanOrEqual(MOUNTAINS.distance[0]);
      expect(away).toBeLessThanOrEqual(MOUNTAINS.distance[1]);
    }
  });

  it('show their long side to the player, give or take', () => {
    for (const range of ranges) {
      // The model's length runs along its x, which `yaw` turns towards z.
      const along = [Math.cos(range.yaw), Math.sin(range.yaw)];
      const away = Math.hypot(range.x, range.z);
      const facing = Math.abs((along[0] * range.x + along[1] * range.z) / away);
      expect(facing).toBeLessThan(Math.sin(0.5));
    }
  });

  it('come in more than one shape and size', () => {
    expect(new Set(ranges.map((range) => range.model)).size).toBe(2);
    for (const range of ranges) {
      expect(range.scale).toBeGreaterThanOrEqual(MOUNTAINS.scale[0]);
      expect(range.scale).toBeLessThanOrEqual(MOUNTAINS.scale[1]);
    }
  });
});
