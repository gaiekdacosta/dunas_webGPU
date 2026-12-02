import { describe, expect, it } from 'vitest';
import { WIND_SPEED, WORLD } from '../config/world';
import { gustAt } from './wind';

const { wind } = WORLD;

describe('gusts', () => {
  it('stay between a lull and a full gust', () => {
    for (let i = 0; i < 400; i++) {
      const strength = gustAt(i * 37.3, i * -11.9, i * 0.71, wind);
      expect(strength).toBeGreaterThanOrEqual(0);
      expect(strength).toBeLessThanOrEqual(1);
    }
  });

  it('travel with the wind: what blows here now reaches a point downwind when the wind gets there', () => {
    const seconds = 3;
    for (const [x, z, time] of [[0, 0, 10], [420, -130, 55.5], [-900, 2600, 301]]) {
      const downwind = gustAt(x + wind[0] * WIND_SPEED * seconds, z + wind[1] * WIND_SPEED * seconds, time + seconds, wind);
      expect(downwind).toBeCloseTo(gustAt(x, z, time, wind), 5);
    }
  });

  it('come and go at one spot: a minute there has both lulls and gusts', () => {
    const minute = Array.from({ length: 240 }, (_, i) => gustAt(150, -80, i * 0.25, wind));
    expect(Math.min(...minute)).toBeLessThan(0.15);
    expect(Math.max(...minute)).toBeGreaterThan(0.85);
  });

  it('arrive as fronts: wider across the wind than they are deep', () => {
    // Mean change of strength over the same distance, along the wind and across it.
    const step = 30;
    let along = 0;
    let across = 0;
    for (let i = 0; i < 300; i++) {
      const [x, z] = [i * 53.1, i * 17.7];
      const here = gustAt(x, z, 0, wind);
      along += Math.abs(gustAt(x + wind[0] * step, z + wind[1] * step, 0, wind) - here);
      across += Math.abs(gustAt(x - wind[1] * step, z + wind[0] * step, 0, wind) - here);
    }
    expect(along).toBeGreaterThan(across * 1.2);
  });
});
