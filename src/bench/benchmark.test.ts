import { describe, expect, it } from 'vitest';
import { Benchmark } from './benchmark';

const SETTINGS = { warmup: 1, duration: 2 };
const timings = (gbuffer: number, lighting: number) => new Map([['gbuffer', gbuffer], ['lighting', lighting]]);

describe('Benchmark', () => {
  it('holds the camera still through the warm-up, then turns it once around over the run', () => {
    const bench = new Benchmark(SETTINGS);
    bench.step(500, null);
    expect(bench.yawOffset).toBe(0);
    bench.step(500, null);
    bench.step(1000, null);
    expect(bench.yawOffset).toBeCloseTo(Math.PI);
    bench.step(1000, null);
    expect(bench.yawOffset).toBeCloseTo(2 * Math.PI);
    bench.step(1000, null);
    expect(bench.yawOffset).toBeCloseTo(2 * Math.PI);
  });

  it('reports progress and ends after warm-up plus duration', () => {
    const bench = new Benchmark(SETTINGS);
    bench.step(1500, null);
    expect(bench.progress).toBeCloseTo(0.5);
    expect(bench.done).toBe(false);
    bench.step(1500, null);
    expect(bench.done).toBe(true);
    expect(bench.progress).toBe(1);
  });

  it('keeps only the frames after the warm-up, and fresh GPU readings with their total', () => {
    const bench = new Benchmark(SETTINGS);
    bench.step(1000, timings(9, 9)); // warm-up: left out
    bench.step(400, timings(2, 1));
    bench.step(600, null); // no new GPU reading this frame
    bench.step(1000, timings(4, 3));
    const summary = bench.summary();
    expect(summary.frames).toBe(3);
    expect(summary.fps).toBeCloseTo(1.5);
    expect(summary.frameMs.p50).toBe(600);
    expect(summary.gpuMs).toEqual({ mean: 5, p50: 3, p95: 7 });
    expect(summary.passes.gbuffer).toEqual({ mean: 3, p50: 2, p95: 4 });
    expect(summary.passes.lighting).toEqual({ mean: 2, p50: 1, p95: 3 });
  });

  it('leaves GPU times out when the device has no timestamp queries', () => {
    const bench = new Benchmark(SETTINGS);
    bench.step(1000, null);
    bench.step(2000, null);
    const summary = bench.summary();
    expect(summary.gpuMs).toBeNull();
    expect(summary.passes).toEqual({});
  });

  it('settles its promise with the summary once, when the run ends', async () => {
    const bench = new Benchmark(SETTINGS);
    bench.step(1000, null);
    bench.step(2000, timings(1, 1));
    bench.step(1000, timings(5, 5)); // after the end: ignored
    const summary = await bench.finished;
    expect(summary.frames).toBe(1);
    expect(bench.summary().frames).toBe(1);
  });
});
