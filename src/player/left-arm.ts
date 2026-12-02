import { mat4, type Mat4 } from 'wgpu-matrix';
import { PACE } from './controller';

type Vec3 = [number, number, number];

// Everything here is in view space, in meters: x to the right, y up, -z ahead, the eyes at the origin.

/** Where the left arm hangs from. */
export const SHOULDER: Vec3 = [-0.19, -0.22, 0.1];
/** Bone lengths: shoulder to elbow, and elbow to the watch. */
export const UPPER_ARM = 0.29;
export const FOREARM = 0.26;
/** Where the watch is held to be read. */
export const READING: Vec3 = [0.01, -0.075, -0.27];
/** Where the wrist is while the compass lies in the palm, lower and farther out than the watch. */
const HOLDING: Vec3 = [-0.06, -0.2, -0.3];
/** Where the wrist is while the arm hangs. */
const HANGING: Vec3 = [-0.22, -0.74, 0.06];
/** The wrist is pulled towards this point on its way: the hand swings forwards before it comes in. */
const SWING: Vec3 = [-0.2, -0.45, -0.32];
/** Side the elbow bends to: backwards while the arm hangs, out and forwards once it is lifted to read. */
const ELBOW_HANGING: Vec3 = [0, -0.2, 1];
const ELBOW_READING: Vec3 = [-0.8, 0.15, -0.5];
const ELBOW_HOLDING: Vec3 = [-0.8, -0.55, 0.2];
/** Where the back of the hand faces while the arm hangs. */
const OUTWARDS: Vec3 = [-1, 0.1, -0.3];
/** The watch face is aimed a little above the eyes, as a wrist is never turned all the way. */
const AIM_ABOVE = 0.05;
/** Where the back of the hand faces under the compass: down, and away from the eyes so the dial tips towards them. */
const PALM_DOWN: Vec3 = [0, -1, -0.4];

/** What the arm can bring up to the eyes. */
export type Item = 'watch' | 'compass';

/** How each is shown: where the wrist is held, the side the elbow bends to, and where the back of the wrist is turned, given the wrist. */
const SHOWN: Record<Item, { wrist: Vec3; elbow: Vec3; back: (wrist: Vec3) => Vec3 }> = {
  watch: { wrist: READING, elbow: ELBOW_READING, back: (wrist) => [-wrist[0], AIM_ABOVE - wrist[1], -wrist[2]] },
  compass: { wrist: HOLDING, elbow: ELBOW_HOLDING, back: () => PALM_DOWN },
};

/** Rates of the springs, in 1/s: the arm, the turn of the wrist that follows it, and the head. */
const ARM_RATE = 10;
const TWIST_RATE = 16;
const GLANCE_RATE = 8;
const LID_RATE = 10;
/** Share of the way up at which the lid of the compass springs open. */
const LID_START = 0.9;
/** Share of the way up below which the arm is out of sight. */
const HIDDEN = 0.005;
/** Share of the way up at which the wrist starts to turn. */
const TWIST_START = 0.3;
/** How far the arm trails a turn of the head, in meters, and how soon it gets there. */
const TRAIL_REACH = 0.025;
const TRAIL_GAIN = 0.5;
const TRAIL_TIME = 0.12;
/** Sway of the arm with each step, in meters: sideways and vertical. */
const STEP_SWAY = 0.004;
const STEP_LIFT = 0.007;
/** Breathing, in cycles per second and meters, and the slow drift of a hand that is never quite still. */
const BREATH_RATE = 0.25;
const BREATH_LIFT = 0.0015;
const DRIFT = 0.0008;

/** What the arm needs to know about the rest of the body. */
export interface BodyMotion {
  /** Steps taken so far, with fraction, and speed in m/s. */
  stride: number;
  speed: number;
  /** How fast the view turns, in radians per second: to the right, and up. */
  turn: [number, number];
  /** Seconds since the start. */
  time: number;
}

export interface ArmPose {
  /** False while the arm hangs out of sight. */
  visible: boolean;
  /** What it is showing, or would if it were up. */
  item: Item;
  /**
   * Places the forearm in view space. In its own space the watch is at the origin,
   * x runs to the fingers and y comes out of the watch face.
   */
  forearm: Mat4;
  /** How far the head has dropped towards it, 0..1. */
  glance: number;
  /** How far the lid of the compass has opened, 0..1. */
  open: number;
}

const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scale = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const normalize = (a: Vec3): Vec3 => scale(a, 1 / Math.hypot(a[0], a[1], a[2]));
/** The part of `a` that is square to the unit vector `axis`, as a unit vector. */
const squareTo = (a: Vec3, axis: Vec3): Vec3 => normalize(sub(a, scale(axis, dot(a, axis))));

/** A value that chases a target like a critically damped spring: it never jumps in speed and never overshoots. */
class Spring {
  value = 0;
  private velocity = 0;

  step(target: number, rate: number, dt: number): number {
    const offset = this.value - target;
    const change = (this.velocity + rate * offset) * dt;
    const decay = Math.exp(-rate * dt);
    this.velocity = (this.velocity - rate * change) * decay;
    this.value = target + (offset + change) * decay;
    return this.value;
  }
}

/**
 * The left arm: it raises the watch on its wrist to the eyes, or brings up the compass in
 * its palm. Raising it is not an interpolation between two poses: the wrist follows a curve
 * that starts and ends without a jolt, the elbow is found from the lengths of the bones, the
 * wrist turns only once the arm is on its way, and the head drops after it. Held up, the arm
 * still breathes, sways with the steps and trails behind a quick turn. To show the other
 * thing it goes down first: the compass comes out of a pocket, out of sight.
 */
export class LeftArm {
  // One spring chasing another gives the slow start and slow end of a real reach.
  private readonly lead = new Spring();
  private readonly reach = new Spring();
  private readonly twist = new Spring();
  private readonly glance = new Spring();
  private readonly lid = new Spring();
  private item: Item = 'watch';
  private readonly turn: [number, number] = [0, 0];

  /** `wanted`: what the player wants to see, or null to let the arm hang. */
  update(dt: number, wanted: Item | null, body: BodyMotion): ArmPose {
    if (wanted && this.reach.value <= HIDDEN) this.item = wanted;
    const raised = wanted === this.item;
    const shown = SHOWN[this.item];
    const lead = this.lead.step(raised ? 1 : 0, ARM_RATE, dt);
    const reach = this.reach.step(lead, ARM_RATE, dt);
    const twist = this.twist.step(reach, TWIST_RATE, dt);
    const glance = this.glance.step(lead, GLANCE_RATE, dt);
    const open = this.lid.step(raised && this.item === 'compass' && reach > LID_START ? 1 : 0, LID_RATE, dt);

    // The wrist's way up: a curve from the hip, out ahead and in to where it is held.
    const stay = 1 - reach;
    let wrist = add(add(scale(HANGING, stay * stay), scale(SWING, 2 * stay * reach)), scale(shown.wrist, reach * reach));

    // What the rest of the body does to an arm held up.
    const blend = 1 - Math.exp(-dt / TRAIL_TIME);
    this.turn[0] += (body.turn[0] - this.turn[0]) * blend;
    this.turn[1] += (body.turn[1] - this.turn[1]) * blend;
    const trail = (rate: number) => TRAIL_REACH * Math.tanh(rate * TRAIL_GAIN);
    const steps = Math.min(body.speed / PACE.fast, 1);
    const phase = body.stride * Math.PI;
    const breath = Math.sin(body.time * 2 * Math.PI * BREATH_RATE - 0.8) * BREATH_LIFT;
    const held: Vec3 = [
      -trail(this.turn[0]) + Math.sin(phase - 0.6) * STEP_SWAY * steps + Math.sin(body.time * 0.83) * DRIFT,
      -trail(this.turn[1]) + Math.sin(2 * phase - 1) * STEP_LIFT * steps + breath,
      Math.sin(body.time * 0.57 + 2) * DRIFT,
    ];
    wrist = add(wrist, scale(held, reach));

    // The elbow, from the two bone lengths: it swings out to the side as the arm comes up.
    const side = add(scale(ELBOW_HANGING, stay), scale(shown.elbow, reach));
    const toWrist = sub(wrist, SHOULDER);
    const span = Math.min(Math.hypot(...toWrist), UPPER_ARM + FOREARM - 1e-3);
    const direction = normalize(toWrist);
    wrist = add(SHOULDER, scale(direction, span));
    const along = (UPPER_ARM * UPPER_ARM - FOREARM * FOREARM + span * span) / (2 * span);
    const out = Math.sqrt(Math.max(UPPER_ARM * UPPER_ARM - along * along, 0));
    const elbow = add(add(SHOULDER, scale(direction, along)), scale(squareTo(side, direction), out));

    // The forearm rolls about its own length: the watch face from the outside to the eyes, or the palm up.
    const x = normalize(sub(wrist, elbow));
    const hanging = squareTo(OUTWARDS, x);
    const read = squareTo(shown.back(wrist), x);
    const roll = Math.atan2(dot(cross(hanging, read), x), dot(hanging, read));
    const turned = Math.min(Math.max((twist - TWIST_START) / (1 - TWIST_START), 0), 1);
    const angle = roll * turned * turned * (3 - 2 * turned);
    const y = add(scale(hanging, Math.cos(angle)), scale(cross(x, hanging), Math.sin(angle)));
    const z = cross(x, y);

    return {
      visible: reach > HIDDEN,
      item: this.item,
      forearm: mat4.create(...x, 0, ...y, 0, ...z, 0, ...wrist, 1),
      glance,
      open,
    };
  }
}
