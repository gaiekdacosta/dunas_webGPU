const SEQUENCE_LENGTH = 16;

/** Element `index` (from 1) of the Halton low-discrepancy sequence, in 0..1. */
export function halton(index: number, base: number): number {
  let result = 0;
  let fraction = 1;
  for (let i = index; i > 0; i = Math.floor(i / base)) {
    fraction /= base;
    result += fraction * (i % base);
  }
  return result;
}

/**
 * Sub-pixel offset for temporal anti-aliasing, in clip units (to add to clip.xy / w).
 * Each frame samples a different point inside the pixel; the sequence repeats every 16 frames.
 */
export function jitterOffset(frame: number, width: number, height: number): [number, number] {
  const i = (frame % SEQUENCE_LENGTH) + 1;
  return [((halton(i, 2) - 0.5) * 2) / width, ((halton(i, 3) - 0.5) * 2) / height];
}
