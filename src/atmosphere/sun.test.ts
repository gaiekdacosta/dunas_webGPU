import { describe, expect, it } from 'vitest';
import { keyLight, moonDirection, sunDirection } from './sun';

describe('sunDirection', () => {
  it('rises in the east, peaks at noon and sets in the west', () => {
    expect(sunDirection(0.25)[0]).toBeCloseTo(1);
    expect(sunDirection(0.25)[1]).toBeCloseTo(0);
    expect(sunDirection(0.5)[1]).toBeGreaterThan(0.85);
    expect(sunDirection(0.75)[0]).toBeCloseTo(-1);
  });

  it('is below the horizon at midnight and always unit length', () => {
    expect(sunDirection(0)[1]).toBeLessThan(-0.85);
    for (const t of [0, 0.1, 0.37, 0.8]) {
      expect(Math.hypot(...sunDirection(t))).toBeCloseTo(1);
    }
  });
});

describe('moonDirection', () => {
  it('puts a full moon high in the sky at midnight, opposite the sun', () => {
    const sun = sunDirection(0);
    const moon = moonDirection(sun);
    expect(moon[1]).toBeGreaterThan(0.8);
    expect(Math.hypot(...moon)).toBeCloseTo(1);
    expect(moon[0] * sun[0] + moon[1] * sun[1] + moon[2] * sun[2]).toBeLessThan(-0.9);
  });
});

describe('keyLight', () => {
  it('is the sun by day and the moon once the sun is below the horizon', () => {
    expect(keyLight(sunDirection(0.5))).toEqual(sunDirection(0.5));
    expect(keyLight(sunDirection(0.74))).toEqual(sunDirection(0.74));
    expect(keyLight(sunDirection(0))).toEqual(moonDirection(sunDirection(0)));
    expect(keyLight(sunDirection(0.9))[1]).toBeGreaterThan(0);
  });
});
