/** Steps in the water still drawn as rings: `rings` in shaders/common/frame.wgsl. */
export const WAKE_RINGS = 4;

/** The rings that spread over a pool from the walker's latest steps in the water. */
export class Wake {
  /** For each ring: where it started (world x, z), when (seconds) and its strength (0 = none). */
  readonly rings = new Float32Array(WAKE_RINGS * 4);
  private next = 0;

  /** A foot went into the water. */
  add(x: number, z: number, time: number): void {
    this.rings.set([x, z, time, 1], this.next * 4);
    this.next = (this.next + 1) % WAKE_RINGS;
  }
}
