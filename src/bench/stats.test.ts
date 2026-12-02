import { describe, expect, it } from 'vitest';
import { summarize } from './stats';

describe('summarize', () => {
  it('gives the mean and the nearest-rank median and 95th percentile', () => {
    const values = Array.from({ length: 20 }, (_, i) => 20 - i); // 20..1, unsorted on purpose
    expect(summarize(values)).toEqual({ mean: 10.5, p50: 10, p95: 19 });
  });

  it('reads a single sample as every statistic', () => {
    expect(summarize([4])).toEqual({ mean: 4, p50: 4, p95: 4 });
  });
});
