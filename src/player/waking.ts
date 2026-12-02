// Coming to beside the wreck: what the survivor sees and where their head is, second by second.
import { WAKING } from '../config/waking';
import { EYE_HEIGHT } from './controller';

export interface WakingPose {
  /** The eyelids: 0 shut .. 1 open. */
  lids: number;
  /** Light coming through the shut eyelids: 0 while out cold .. 1. */
  glow: number;
  /** How far out of focus the eyes are, and how far apart the two images of double vision: 0 clear .. 1. */
  blur: number;
  ghost: number;
  /** How much brighter than normal the world looks to eyes that were shut: 1 once they have adapted. */
  glare: number;
  /** 0 deaf but for a ringing .. 1 hearing the desert. */
  hearing: number;
  /** Height of the eyes above the sand, in meters. */
  height: number;
  /** Lean of the head (positive to the right), where it looks up from level and to the right of the wreck, in radians. */
  roll: number;
  pitch: number;
  turn: number;
  /** How far to the right of where the survivor will stand the head is, in meters. */
  aside: number;
  /** True once the survivor is on their feet: the walk is the player's. */
  done: boolean;
}

const STANDING: WakingPose = { lids: 1, glow: 1, blur: 0, ghost: 0, glare: 1, hearing: 1, height: EYE_HEIGHT, roll: 0, pitch: WAKING.pitch[1], turn: 0, aside: 0, done: true };

/** 0 before `from`, 1 after `to`, easing in and out between them. */
function ease(from: number, to: number, t: number): number {
  const s = Math.min(Math.max((t - from) / (to - from), 0), 1);
  return s * s * (3 - 2 * s);
}

/** The eyelids `t` seconds into the wake-up, and when they last began to open. */
function eyelids(t: number): { lids: number; since: number; opening: number } {
  if (t >= WAKING.open) return { lids: ease(0, WAKING.opening, t - WAKING.open), since: WAKING.open, opening: WAKING.blinks.length };
  for (let i = WAKING.blinks.length - 1; i >= 0; i--) {
    const blink = WAKING.blinks[i];
    if (t < blink.at) continue;
    const shutting = blink.at + blink.open + blink.hold;
    return { lids: blink.wide * ease(0, blink.open, t - blink.at) * (1 - ease(shutting, shutting + blink.shut, t)), since: blink.at, opening: i };
  }
  return { lids: 0, since: Infinity, opening: 0 };
}

/**
 * The survivor `t` seconds after the walk begins: out cold, then blinking awake on the sand,
 * dazzled and seeing double, then sitting up and getting to their feet as it all clears.
 * `gentle`: for those who asked for less motion, only the dark lifts.
 */
export function wakingPose(t: number, gentle = false): WakingPose {
  if (gentle) {
    if (t >= WAKING.gentle) return STANDING;
    return { ...STANDING, lids: ease(0.6, WAKING.gentle, t), glow: 0, hearing: ease(0, WAKING.gentle, t), done: false };
  }
  if (t >= WAKING.length) return STANDING;

  const { lids, since, opening } = eyelids(t);
  const [up, risen] = WAKING.rise;
  const sat = ease(up, up + 1.7, t);
  const stood = ease(risen - 1.5, risen, t);
  // Lying still, the head moves with each breath.
  const breath = 0.004 * Math.sin(t * 1.9) * (1 - sat);
  // Sitting up, the world still swims.
  const dizzy = Math.sin(t * 2.3) * sat * (1 - stood);
  return {
    lids,
    glow: ease(WAKING.dark - 0.5, WAKING.dark - 0.1, t),
    blur: 1 - ease(WAKING.open + 0.3, up + 2.2, t),
    ghost: 1 - ease(WAKING.open, up + 1.2, t),
    glare: 1 + WAKING.glare[opening] * (1 - ease(0, WAKING.adapt, t - since)),
    hearing: ease(WAKING.open, risen, t),
    height: WAKING.lying + breath + (WAKING.sitting - WAKING.lying) * sat + (EYE_HEIGHT - WAKING.sitting) * stood,
    roll: WAKING.roll * (1 - sat) + (WAKING.sittingRoll + 0.03 * dizzy) * sat * (1 - stood),
    // Getting to their feet, the head goes down before it comes up.
    pitch: WAKING.pitch[0] + (WAKING.pitch[1] - WAKING.pitch[0]) * sat - WAKING.stoop * Math.sin(Math.PI * stood) ** 2,
    turn: WAKING.turn * (1 - ease(up + 0.3, up + 2.2, t)) + 0.025 * dizzy,
    aside: WAKING.aside * (1 - ease(up, risen, t)),
    done: false,
  };
}
