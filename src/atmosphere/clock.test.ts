import { describe, expect, it } from 'vitest';
import { DARKNESS, DAYLIGHT } from '../config/world';
import { DayClock, PAUSE_LENGTH, WIND_STEP } from './clock';

const DT = 1 / 60;
function run(clock: DayClock, seconds: number): void {
  for (let t = 0; t < seconds - 1e-9; t += DT) clock.advance(DT);
}

describe('DayClock', () => {
  it('runs by itself from sunrise to sunset in the length of the daylight', () => {
    const clock = new DayClock(0.25);
    run(clock, DAYLIGHT);
    expect(clock.timeOfDay).toBeCloseTo(0.75, 4);
    expect(clock.running).toBe(true);
  });

  it('runs from sunset back to sunrise in the length of the darkness', () => {
    const clock = new DayClock(0.75);
    run(clock, DARKNESS);
    expect(clock.timeOfDay).toBeCloseTo(0.25, 4);
  });

  it('goes around midnight back to 0', () => {
    const clock = new DayClock(0.99);
    run(clock, DARKNESS * 0.04);
    expect(clock.timeOfDay).toBeCloseTo(0.01, 4);
  });

  it('changes its pace at sunset inside a single step', () => {
    const clock = new DayClock(0.7);
    clock.advance(DAYLIGHT * 0.1 + DARKNESS * 0.1);
    expect(clock.timeOfDay).toBeCloseTo(0.8, 6);
  });

  it('follows the pace it is given', () => {
    const clock = new DayClock(0.5);
    clock.advance(DAYLIGHT / 5, 0.25);
    expect(clock.timeOfDay).toBeCloseTo(0.525, 6);
  });

  it('holds the sun still for five minutes when paused, then goes on by itself', () => {
    expect(PAUSE_LENGTH).toBe(300);
    const clock = new DayClock(0.5);
    clock.togglePause();
    expect(clock.running).toBe(false);
    run(clock, PAUSE_LENGTH - 1);
    expect(clock.timeOfDay).toBe(0.5);
    expect(clock.running).toBe(false);
    expect(clock.pauseLeft).toBeCloseTo(1, 3);
    run(clock, 2);
    expect(clock.running).toBe(true);
    expect(clock.timeOfDay).toBeCloseTo(0.5 + 0.5 / DAYLIGHT, 4);
  });

  it('lets the day go again when the pause is toggled off early', () => {
    const clock = new DayClock(0.5);
    clock.togglePause();
    run(clock, 10);
    clock.togglePause();
    expect(clock.running).toBe(true);
    run(clock, 6);
    expect(clock.timeOfDay).toBeCloseTo(0.5 + (6 * 0.5) / DAYLIGHT, 4);
  });

  it('is set by winding: the hands sweep to the new time instead of jumping', () => {
    const clock = new DayClock(0.5);
    clock.togglePause(); // only the winding moves it
    clock.wind(3);
    clock.advance(DT);
    expect(clock.timeOfDay).toBeGreaterThan(0.5);
    expect(clock.timeOfDay).toBeLessThan(0.5 + WIND_STEP);
    run(clock, 2);
    expect(clock.timeOfDay).toBeCloseTo(0.5 + 3 * WIND_STEP, 5);
  });

  it('winds backwards too, past midnight', () => {
    const clock = new DayClock(WIND_STEP);
    clock.togglePause();
    clock.wind(-2);
    run(clock, 2);
    expect(clock.timeOfDay).toBeCloseTo(1 - WIND_STEP, 5);
  });
});
