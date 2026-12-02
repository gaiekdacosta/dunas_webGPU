import { describe, expect, it } from 'vitest';
import { detectPreset, parsePreset, PRESETS, renderRatio } from './presets';

describe('detectPreset', () => {
  const gpu = { vendor: 'nvidia', fallback: false, touch: false };

  it('starts dedicated-class GPUs on high', () => {
    expect(detectPreset(gpu)).toBe('high');
    expect(detectPreset({ ...gpu, vendor: 'amd' })).toBe('high');
    expect(detectPreset({ ...gpu, vendor: 'apple' })).toBe('high');
  });

  it('starts integrated and unknown GPUs on medium', () => {
    expect(detectPreset({ ...gpu, vendor: 'intel' })).toBe('medium');
    expect(detectPreset({ ...gpu, vendor: '' })).toBe('medium');
  });

  it('starts software rendering and touch devices on low, whatever the vendor', () => {
    expect(detectPreset({ ...gpu, fallback: true })).toBe('low');
    expect(detectPreset({ ...gpu, vendor: 'apple', touch: true })).toBe('low');
  });
});

describe('renderRatio', () => {
  const FULL_HD = 1920 * 1080;

  it('renders at the display ratio while the image fits the pixel budget', () => {
    expect(renderRatio(FULL_HD, 1920, 1080, 1)).toBe(1);
    expect(renderRatio(Infinity, 1280, 720, 1.5)).toBe(1.5);
  });

  it('never goes above two pixels per CSS pixel', () => {
    expect(renderRatio(Infinity, 400, 800, 3)).toBe(2);
  });

  it('shrinks the image to the pixel budget on any window shape', () => {
    expect(renderRatio(960 * 540, 1920, 1080, 1)).toBeCloseTo(0.5);
    expect(renderRatio(960 * 540, 1080, 1920, 2)).toBeCloseTo(0.5);
    expect(renderRatio(FULL_HD, 1440, 900, 2)).toBeCloseTo(Math.sqrt(FULL_HD / (1440 * 900)));
  });

  it('keeps the display ratio for a canvas without layout size', () => {
    expect(renderRatio(FULL_HD, 0, 0, 1)).toBe(1);
  });
});

describe('parsePreset', () => {
  it('accepts the name of a preset', () => {
    expect(parsePreset('low')).toBe('low');
    expect(parsePreset('ultra')).toBe('ultra');
  });

  it('rejects anything else', () => {
    expect(parsePreset(null)).toBeNull();
    expect(parsePreset('')).toBeNull();
    expect(parsePreset('extreme')).toBeNull();
    expect(parsePreset('toString')).toBeNull();
  });
});

describe('PRESETS', () => {
  it('marches the clouds at half resolution only on the light presets, so High and Ultra keep their look', () => {
    expect(PRESETS.low.halfResClouds).toBe(true);
    expect(PRESETS.medium.halfResClouds).toBe(true);
    expect(PRESETS.high.halfResClouds).toBe(false);
    expect(PRESETS.ultra.halfResClouds).toBe(false);
  });
});
