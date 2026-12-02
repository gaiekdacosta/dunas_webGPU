/** The benchmark run (`?bench`), in seconds. */
export interface BenchSettings {
  /** Left out of the numbers: pipelines compile and the terrain around the start streams in. */
  warmup: number;
  /** Measured: the camera turns once around the start point in this time. */
  duration: number;
}

export const BENCH: BenchSettings = { warmup: 3, duration: 20 };
