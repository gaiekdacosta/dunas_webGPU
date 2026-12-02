import { describe, expect, it } from 'vitest';
import { Wake, WAKE_RINGS } from './wake';

/** The rings as rows of (x, z, start time, strength), leaving out the unused ones. */
function rings(wake: Wake): number[][] {
  const rows: number[][] = [];
  for (let i = 0; i < WAKE_RINGS; i++) rows.push([...wake.rings.slice(i * 4, i * 4 + 4)]);
  return rows.filter((row) => row[3] > 0);
}

describe('the wake of the walker in the pool', () => {
  it('starts with still water', () => {
    expect(rings(new Wake())).toEqual([]);
  });

  it('starts a ring where a step lands, at the time it lands', () => {
    const wake = new Wake();
    wake.add(12, -7, 3.5);
    expect(rings(wake)).toEqual([[12, -7, 3.5, 1]]);
  });

  it('keeps only the latest steps: the oldest ring gives its place', () => {
    const wake = new Wake();
    for (let step = 0; step < WAKE_RINGS + 2; step++) wake.add(step, 0, step);
    const started = rings(wake).map((row) => row[2]).sort((a, b) => a - b);
    expect(started).toEqual(Array.from({ length: WAKE_RINGS }, (_, i) => i + 2));
  });
});
