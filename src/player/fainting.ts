// Passing out with the last relic in hand: what the survivor sees and hears, second by second.
import { FAINTING } from '../config/fainting';

export interface FaintingPose {
  /** How far out of focus the eyes are, and how far apart the two images of double vision: 0 clear .. 1. */
  blur: number;
  ghost: number;
  /** How much brighter than normal the world looks: 1 as usual. */
  glare: number;
  /** 1 hearing the desert .. 0 deaf but for a ringing. */
  hearing: number;
  /** How much of the view the white has taken: 0 none .. 1 all of it. */
  white: number;
  /** How far the head has sunk, in meters, and leaned, in radians. */
  sink: number;
  roll: number;
  /** True once the knees give: the walk is no longer the player's. */
  fallen: boolean;
  /** True once the survivor is out: the walk is over. */
  done: boolean;
}

/** 0 before `from`, 1 after `to`, easing in and out between them. */
function ease(from: number, to: number, t: number): number {
  const s = Math.min(Math.max((t - from) / (to - from), 0), 1);
  return s * s * (3 - 2 * s);
}

/**
 * The survivor `t` seconds after finding the last relic: the view doubles, blurs and burns
 * out, the desert fades behind a ringing, the knees give and all goes white.
 * `gentle`: for those who asked for less motion, only the white comes.
 */
export function faintingPose(t: number, gentle = false): FaintingPose {
  const { delay, fall, white, length } = FAINTING;
  const going = gentle ? 0 : ease(fall, white, t);
  return {
    blur: gentle ? 0 : ease(delay + 0.5, white, t),
    ghost: gentle ? 0 : ease(delay, fall, t),
    glare: gentle ? 1 : 1 + FAINTING.glare * ease(delay, white, t) ** 2,
    hearing: 1 - ease(delay, white, t),
    white: ease(fall, white, t),
    sink: FAINTING.sink * going,
    roll: FAINTING.roll * going,
    fallen: t >= fall,
    done: t >= length,
  };
}
