import { headBob, PACE } from './controller';

/** Largest lean of the head into sideways motion, in radians (about 1.2 degrees). */
export const MAX_LEAN = 0.021;
/** How much the field of view opens at a full run, in radians (about 5 degrees). */
export const MAX_FOV_KICK = 0.09;
/** Seconds to ease most of the way into a lean, and into the wider view of a run. */
const LEAN_TIME = 0.18;
const FOV_TIME = 0.5;
/** Breathing at rest: cycles per second, and how far it moves the head, in meters. */
const BREATH_RATE = 0.25;
const BREATH_LIFT = 0.004;

/** Where the head is relative to the walker: offsets in meters, angles in radians. */
export interface HeadPose {
  /** Sideways and vertical offset. */
  sway: number;
  lift: number;
  /** Tilt of the horizon; positive leans to the right. */
  roll: number;
  /** Extra field of view. */
  fovKick: number;
}

/** What the head needs from the walker. */
interface Mover {
  velocity: [number, number];
  stride: number;
}

/**
 * The small motions that make a first-person view feel carried by a body: the bob of
 * each step, a lean into sideways motion, a wider view at a run and breathing at rest.
 */
export class HeadMotion {
  private roll = 0;
  private fovKick = 0;

  /** `yaw` is where the player faces (0 looks towards -z); `time` is in seconds. */
  update(dt: number, walker: Mover, yaw: number, time: number): HeadPose {
    const [vx, vz] = walker.velocity;
    const speed = Math.hypot(vx, vz);

    const sideways = vx * Math.cos(yaw) + vz * Math.sin(yaw);
    const lean = Math.min(Math.max(sideways / PACE.fast, -1), 1) * MAX_LEAN;
    this.roll += (lean - this.roll) * (1 - Math.exp(-dt / LEAN_TIME));

    const run = Math.min(Math.max((speed - PACE.slow) / (PACE.fast - PACE.slow), 0), 1);
    this.fovKick += (run * MAX_FOV_KICK - this.fovKick) * (1 - Math.exp(-dt / FOV_TIME));

    const [sway, bob] = headBob(walker.stride, speed);
    const atRest = 1 - Math.min(speed / 0.5, 1);
    const breath = Math.sin(time * 2 * Math.PI * BREATH_RATE) * BREATH_LIFT * atRest;
    return { sway, lift: bob + breath, roll: this.roll, fovKick: this.fovKick };
  }
}
