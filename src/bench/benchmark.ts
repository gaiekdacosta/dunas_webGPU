import { BENCH, type BenchSettings } from '../config/bench';
import { summarize, type Summary } from './stats';

export interface BenchSummary {
  frames: number;
  fps: number;
  /** Time between frames as the browser paced them (CPU, GPU and vsync together). */
  frameMs: Summary;
  /** Sum of the timed passes per GPU reading; null without `timestamp-query`. */
  gpuMs: Summary | null;
  passes: Record<string, Summary>;
}

/**
 * A repeatable run: after a warm-up the camera turns once around the start point while every
 * frame time and GPU reading is kept.
 */
export class Benchmark {
  /** Settles with the summary when the run ends. */
  readonly finished: Promise<BenchSummary>;
  private elapsed = 0;
  private readonly frameMs: number[] = [];
  private readonly gpuMs: number[] = [];
  private readonly passes = new Map<string, number[]>();
  private finish!: (summary: BenchSummary) => void;

  constructor(private readonly settings: BenchSettings = BENCH) {
    this.finished = new Promise((resolve) => (this.finish = resolve));
  }

  get done(): boolean {
    return this.elapsed >= this.settings.warmup + this.settings.duration;
  }

  /** Share of the run (warm-up included) already gone, 0..1. */
  get progress(): number {
    return Math.min(this.elapsed / (this.settings.warmup + this.settings.duration), 1);
  }

  /** How far the camera has turned from where it started, in radians. */
  get yawOffset(): number {
    const turned = (this.elapsed - this.settings.warmup) / this.settings.duration;
    return 2 * Math.PI * Math.min(Math.max(turned, 0), 1);
  }

  /** One frame that took `frameMs`; `timings` only when the profiler has a new reading. */
  step(frameMs: number, timings: ReadonlyMap<string, number> | null): void {
    if (this.done) return;
    if (this.elapsed >= this.settings.warmup) {
      this.frameMs.push(frameMs);
      if (timings && timings.size > 0) {
        let total = 0;
        for (const [label, ms] of timings) {
          total += ms;
          const samples = this.passes.get(label) ?? [];
          samples.push(ms);
          this.passes.set(label, samples);
        }
        this.gpuMs.push(total);
      }
    }
    this.elapsed += frameMs / 1000;
    if (this.done) this.finish(this.summary());
  }

  summary(): BenchSummary {
    const passes: Record<string, Summary> = {};
    for (const [label, samples] of this.passes) passes[label] = summarize(samples);
    const total = this.frameMs.reduce((sum, ms) => sum + ms, 0);
    return {
      frames: this.frameMs.length,
      fps: (this.frameMs.length * 1000) / total,
      frameMs: summarize(this.frameMs),
      gpuMs: this.gpuMs.length > 0 ? summarize(this.gpuMs) : null,
      passes,
    };
  }
}
