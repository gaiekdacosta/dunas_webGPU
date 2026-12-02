import { describe, expect, it } from 'vitest';
import { cameraHeight, DATASET, datasetConditions, halfToFloat, lightDirection } from './dataset';

describe('cameraHeight', () => {
  it('inverts camera_radius in atmosphere.wgsl (altitude = 0.3 km + height / 1000)', () => {
    expect(cameraHeight(0.3)).toBeCloseTo(0);
    expect(cameraHeight(0.8)).toBeCloseTo(500);
    expect(cameraHeight(0.2)).toBeCloseTo(-100);
  });
});

describe('lightDirection', () => {
  it('is a unit vector with the asked height, azimuth measured like skyview_uv', () => {
    const d = lightDirection(0.5, Math.PI / 2);
    expect(Math.hypot(...d)).toBeCloseTo(1);
    expect(d[1]).toBeCloseTo(0.5);
    expect(d[0]).toBeCloseTo(0);
    expect(d[2]).toBeGreaterThan(0);
  });
});

describe('datasetConditions', () => {
  const conditions = datasetConditions();
  const random = conditions.filter((c) => !c.mirrored);
  const mirrored = conditions.filter((c) => c.mirrored);

  it('is repeatable', () => {
    expect(datasetConditions()).toEqual(conditions);
  });

  it('has the asked number of random and mirrored conditions', () => {
    expect(random).toHaveLength(DATASET.conditions);
    expect(mirrored).toHaveLength(DATASET.mirrored);
  });

  it('stays inside the altitude and light ranges, with unit light directions', () => {
    for (const { altitude, sun } of conditions) {
      expect(altitude).toBeGreaterThanOrEqual(DATASET.altitude[0]);
      expect(altitude).toBeLessThanOrEqual(DATASET.altitude[1]);
      expect(sun[1]).toBeGreaterThanOrEqual(DATASET.lightY[0]);
      expect(sun[1]).toBeLessThanOrEqual(DATASET.lightY[1]);
      expect(Math.hypot(...sun)).toBeCloseTo(1);
    }
  });

  it('puts half of the random conditions in the twilight band, where the sky changes fastest', () => {
    const [low, high] = DATASET.twilightY;
    const twilight = random.filter((c) => c.sun[1] >= low && c.sun[1] <= high);
    expect(twilight.length).toBeGreaterThanOrEqual(random.length / 2);
  });

  it('puts the light of a mirrored condition on a column boundary, so columns mirror exactly', () => {
    for (const { sun } of mirrored) {
      const column = (Math.atan2(sun[2], sun[0]) / (2 * Math.PI) + 0.5) * DATASET.lut[0];
      expect(Math.abs(column - Math.round(column))).toBeLessThan(1e-6);
    }
  });
});

describe('halfToFloat', () => {
  it('decodes IEEE half floats as rgba16float stores them', () => {
    expect(halfToFloat(0x3c00)).toBe(1);
    expect(halfToFloat(0xc000)).toBe(-2);
    expect(halfToFloat(0x3555)).toBeCloseTo(0.333251953125, 12);
    expect(halfToFloat(0x7bff)).toBe(65504);
    expect(halfToFloat(0x0001)).toBe(2 ** -24); // smallest subnormal
    expect(halfToFloat(0x0400)).toBe(2 ** -14); // smallest normal
    expect(halfToFloat(0x0000)).toBe(0);
  });
});
