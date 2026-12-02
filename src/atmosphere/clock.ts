import { DARKNESS, DAYLIGHT } from '../config/world';

/** How long a pause holds the sun still before the day goes on by itself, in seconds. */
export const PAUSE_LENGTH = 300;
/** Day fraction that one notch of winding moves the hands: 20 minutes. */
export const WIND_STEP = 1 / 72;
/** Seconds the hands take to cover about two thirds of what was wound. */
const WIND_TIME = 0.15;

/** The time of day: it runs by itself, can be held still for a while and can be set by hand. */
export class DayClock {
  /** Seconds left of the pause; 0 while the day runs. */
  pauseLeft = 0;
  /** Day fraction already wound that the hands still have to cover. */
  private wound = 0;

  /** `timeOfDay` is in 0..1 (0 = midnight, 0.5 = noon). */
  constructor(public timeOfDay: number) {}

  get running(): boolean {
    return this.pauseLeft === 0;
  }

  /** Holds the sun where it is for a while, or lets it go if it was being held. */
  togglePause(): void {
    this.pauseLeft = this.running ? PAUSE_LENGTH : 0;
  }

  /** Turns the hands by `notches` steps: positive is later, negative earlier. */
  wind(notches: number): void {
    this.wound += notches * WIND_STEP;
  }

  /** `dt` is in seconds; `pace` scales how fast the day runs by itself. */
  advance(dt: number, pace = 1): void {
    const ran = Math.max(dt - this.pauseLeft, 0); // a pause may end inside this step
    this.pauseLeft = Math.max(this.pauseLeft - dt, 0);
    const turned = this.wound * (1 - Math.exp(-dt / WIND_TIME));
    this.wound -= turned;
    const time = run(this.timeOfDay, ran * pace) + turned;
    this.timeOfDay = time - Math.floor(time);
  }
}

/** The time of day `seconds` after `time`: the sun crosses the sky in DAYLIGHT and goes round under it in DARKNESS. */
function run(time: number, seconds: number): number {
  let left = seconds;
  while (left > 0) {
    const day = time >= 0.25 && time < 0.75;
    const rate = 0.5 / (day ? DAYLIGHT : DARKNESS);
    const edge = day ? 0.75 : time < 0.25 ? 0.25 : 1.25;
    const toEdge = (edge - time) / rate;
    if (left < toEdge) return time + left * rate;
    left -= toEdge;
    time = edge >= 1 ? edge - 1 : edge;
  }
  return time;
}
