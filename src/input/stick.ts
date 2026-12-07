/** Share of the radius around the center where a resting thumb moves nothing. */
const DEAD_ZONE = 0.15;
/** How hard the stick must be pushed (0..1) for the walk to turn into a run: all the way to the rim. */
export const RUN_PUSH = 0.9;

/**
 * The push of the on-screen stick, from where the thumb is relative to its center, in pixels
 * (y grows down the screen): [to the right, ahead], no longer than 1.
 */
export function stickPush(dx: number, dy: number, radius: number): [number, number] {
  const length = Math.hypot(dx, dy);
  if (length < radius * DEAD_ZONE) return [0, 0];
  const scale = Math.min(length, radius) / radius / length;
  return [dx * scale, -dy * scale];
}
