import type { Mat4 } from 'wgpu-matrix';
import { COMPASS } from '../config/relics';

/** Direction from one point of the ground to another (world x, z), as a heading like the camera's: 0 towards -z, a quarter turn towards +x. */
export function bearingTo(from: readonly [number, number], to: readonly [number, number]): number {
  return Math.atan2(to[0] - from[0], from[1] - to[1]);
}

/**
 * The needle of the compass. It lives in the world, not in the hand: it swings on its pin
 * towards its target and past it, losing a little on every swing, and keeps its bearing
 * while the player turns under it.
 */
export class Needle {
  /** Where it points now, as a heading in radians. It is not wrapped: a full turn more is the same direction. */
  bearing = 0;
  private rate = 0;

  /** `target`: the heading it is drawn to, or null when nothing draws it and it turns idly. */
  update(dt: number, target: number | null): void {
    const pull = (2 * Math.PI) / COMPASS.swing;
    const friction = 2 * COMPASS.damping * pull;
    if (target === null) {
      this.rate += friction * (COMPASS.idleSpin * 2 * Math.PI - this.rate) * dt;
    } else {
      // The short way around.
      const off = Math.atan2(Math.sin(this.bearing - target), Math.cos(this.bearing - target));
      this.rate -= (pull * pull * off + friction * this.rate) * dt;
    }
    this.bearing += this.rate * dt;
  }
}

/**
 * Angle of the needle on the dial for a heading in the world. `hold` places the hand (arm
 * space: x to the fingers, z to the thumb, the dial square to y) in the world. 0 points to
 * the fingers, a quarter turn to the thumb.
 */
export function dialAngle(bearing: number, hold: Mat4): number {
  const [x, z] = [Math.sin(bearing), -Math.cos(bearing)];
  return Math.atan2(x * hold[8] + z * hold[10], x * hold[0] + z * hold[2]);
}
