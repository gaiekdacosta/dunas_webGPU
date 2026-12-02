type Vec3 = [number, number, number];
type Ground = (x: number, z: number) => number;
/** Something solid standing on the sand: a circle the walker cannot enter. */
type Obstacle = { x: number; z: number; radius: number };

/** Height of the eyes above the sand, in meters. */
export const EYE_HEIGHT = 1.7;
/** Speeds on flat ground, in m/s: a jog by default, a sprint while Shift is held. */
export const PACE = { slow: 5, fast: 10 };

/** Seconds to close about two thirds of the gap to the wanted speed, when moving and when stopping. */
const SPEED_UP_TIME = 0.18;
const STOP_TIME = 0.25;
/** Seconds the eyes take to follow a change in ground height: hides small bumps, not the dunes. */
const HEIGHT_TIME = 0.05;
/** Distance to each side used to measure the ground slope, in meters. */
const SLOPE_SAMPLE = 0.5;
/** How much a climb slows the pace, per unit of slope, and how much a descent speeds it up. */
const CLIMB_DRAG = 3;
const DESCENT_BOOST = 0.4;
/** Slope (rise over run) beyond which loose sand gives way, and how fast it carries you, in m/s per unit of slope. */
const SLIDE_SLOPE = 0.5;
const SLIDE_SPEED = 10;

export interface WalkInput {
  /** -1..1 from the back/forward and left/right keys. */
  ahead: number;
  side: number;
  /** Direction the player faces, in radians (0 looks towards -z). */
  yaw: number;
  /** True while Shift is held: walk fast. */
  fast: boolean;
}

/**
 * The player, always on foot: follows the sand at eye height, with weight in how it
 * starts, stops and climbs. There is no way to leave the ground.
 */
export class Walker {
  /** Eye position. */
  position: Vec3;
  /** Horizontal velocity (x, z), in m/s. */
  velocity: [number, number] = [0, 0];
  /** Steps taken so far, with fraction; drives the head bob. */
  stride = 0;

  constructor(x: number, z: number, ground: Ground) {
    this.position = [x, ground(x, z) + EYE_HEIGHT, z];
  }

  step(dt: number, input: WalkInput, ground: Ground, obstacles: readonly Obstacle[] = []): void {
    const [x, y, z] = this.position;
    const slopeX = (ground(x + SLOPE_SAMPLE, z) - ground(x - SLOPE_SAMPLE, z)) / (2 * SLOPE_SAMPLE);
    const slopeZ = (ground(x, z + SLOPE_SAMPLE) - ground(x, z - SLOPE_SAMPLE)) / (2 * SLOPE_SAMPLE);

    // Wanted velocity: the keys, relative to where the player faces.
    let dirX = Math.sin(input.yaw) * input.ahead + Math.cos(input.yaw) * input.side;
    let dirZ = -Math.cos(input.yaw) * input.ahead + Math.sin(input.yaw) * input.side;
    const length = Math.hypot(dirX, dirZ);
    const moving = length > 0;
    let wantX = 0;
    let wantZ = 0;
    if (moving) {
      dirX /= length;
      dirZ /= length;
      // Sand is heavy going uphill and gives a little push downhill.
      const climb = slopeX * dirX + slopeZ * dirZ;
      const effort = climb > 0 ? 1 / (1 + CLIMB_DRAG * climb) : 1 + DESCENT_BOOST * Math.min(-climb, 0.5);
      const pace = (input.fast ? PACE.fast : PACE.slow) * effort * Math.min(length, 1);
      wantX = dirX * pace;
      wantZ = dirZ * pace;
    }

    // On a slip face the sand slides away underfoot and takes the player down with it.
    const steepness = Math.hypot(slopeX, slopeZ);
    if (steepness > SLIDE_SLOPE) {
      const slide = ((steepness - SLIDE_SLOPE) * SLIDE_SPEED) / steepness;
      wantX -= slopeX * slide;
      wantZ -= slopeZ * slide;
    }

    const blend = 1 - Math.exp(-dt / (moving ? SPEED_UP_TIME : STOP_TIME));
    this.velocity[0] += (wantX - this.velocity[0]) * blend;
    this.velocity[1] += (wantZ - this.velocity[1]) * blend;

    let newX = x + this.velocity[0] * dt;
    let newZ = z + this.velocity[1] * dt;
    // Solid things push the walker back to their edge, which lets it slide around them.
    for (const obstacle of obstacles) {
      const [awayX, awayZ] = [newX - obstacle.x, newZ - obstacle.z];
      const distance = Math.hypot(awayX, awayZ);
      if (distance >= obstacle.radius || distance === 0) continue;
      newX = obstacle.x + (awayX / distance) * obstacle.radius;
      newZ = obstacle.z + (awayZ / distance) * obstacle.radius;
    }
    const eyes = ground(newX, newZ) + EYE_HEIGHT;
    this.position = [newX, y + (eyes - y) * (1 - Math.exp(-dt / HEIGHT_TIME)), newZ];

    const speed = Math.hypot(this.velocity[0], this.velocity[1]);
    this.stride += (speed * dt) / stepLength(speed);
  }
}

/** Steps get longer with speed: about 1.4 m at a jog, 2.4 m sprinting. */
function stepLength(speed: number): number {
  return 0.4 + 0.2 * speed;
}

/**
 * Sideways sway and vertical lift of the head, in meters, for the steps taken so far.
 * Fades in with speed, so it is still when the player stands.
 */
export function headBob(stride: number, speed: number): [number, number] {
  const amount = Math.min(speed / PACE.fast, 1);
  if (amount === 0) return [0, 0];
  const phase = stride * Math.PI;
  return [Math.sin(phase) * 0.02 * amount, Math.sin(phase * 2) * 0.03 * amount];
}
