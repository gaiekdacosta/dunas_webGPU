export interface Summary {
  mean: number;
  p50: number;
  p95: number;
}

/** Mean and nearest-rank percentiles of a non-empty list of samples. */
export function summarize(values: readonly number[]): Summary {
  const sorted = [...values].sort((a, b) => a - b);
  const rank = (p: number) => sorted[Math.ceil(p * sorted.length) - 1];
  return { mean: sorted.reduce((sum, v) => sum + v, 0) / sorted.length, p50: rank(0.5), p95: rank(0.95) };
}
