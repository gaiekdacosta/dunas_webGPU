import { describe, expect, it } from 'vitest';
import { DATASET } from './dataset';
import { GRID, gridConditions, luminanceErrors, summarize } from './grid';

describe('gridConditions', () => {
  const conditions = gridConditions();

  it('crosses every altitude with every sun elevation, elevation by elevation', () => {
    expect(conditions).toHaveLength(GRID.altitudes.length * GRID.elevations.length);
    expect(conditions.slice(0, GRID.altitudes.length).map((c) => c.altitude)).toEqual(GRID.altitudes);
    const elevation = (i: number) => (Math.asin(conditions[i].sun[1]) * 180) / Math.PI;
    expect(elevation(0)).toBeCloseTo(GRID.elevations[0]);
    expect(elevation(conditions.length - 1)).toBeCloseTo(GRID.elevations.at(-1)!);
  });

  it('keeps the sun off the column boundaries of the LUT', () => {
    const [sun] = conditions.map((c) => c.sun);
    const column = (Math.atan2(sun[2], sun[0]) / (2 * Math.PI) + 0.5) * DATASET.lut[0];
    expect(Math.abs(column - Math.round(column))).toBeGreaterThan(0.25);
  });
});

describe('luminanceErrors', () => {
  it('compares the luminance of rgba texels, relative to at least the floor', () => {
    // Texel 1: luminance 1 against 1.01. Texel 2: black against 1e-5 everywhere, floor 1e-4.
    const truth = [1, 1, 1, 1, 0, 0, 0, 1];
    const pred = [1.01, 1.01, 1.01, 1, 1e-5, 1e-5, 1e-5, 1];
    const errors = luminanceErrors(pred, truth, 1e-4);
    expect(errors).toHaveLength(2);
    expect(errors[0]).toBeCloseTo(0.01, 9);
    expect(errors[1]).toBeCloseTo(0.1, 9);
  });
});

describe('summarize', () => {
  it('gives the mean, median, 95th percentile and maximum', () => {
    const values = Array.from({ length: 101 }, (_, i) => i / 100);
    expect(summarize(values)).toEqual({ mean: 0.5, p50: 0.5, p95: 0.95, max: 1 });
  });
});
