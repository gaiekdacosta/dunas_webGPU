import { describe, expect, it } from 'vitest';
import { EAGLES } from '../config/wildlife';
import { Eagles, wingPose } from './eagles';

/** Rolling ground, up to 60 m high. */
const hills = (x: number, z: number) => 30 + 30 * Math.sin(x / 90) * Math.cos(z / 130);
const SEED = 1337;
const GRAVITY = 9.81;

describe('the eagles over the dunes', () => {
  it('are the same birds in the same sky for a given world and time', () => {
    const a = new Eagles(SEED, hills).around(500, -800, 12.5);
    const b = new Eagles(SEED, hills).around(500, -800, 12.5);
    expect(a.length).toBeGreaterThan(0);
    expect(a).toEqual(b);
    expect(new Eagles(SEED + 1, hills).around(500, -800, 12.5)).not.toEqual(a);
  });

  it('are in sight from most places, a few at a time', () => {
    const eagles = new Eagles(SEED, hills);
    let seen = 0;
    for (let i = 0; i < 40; i++) {
      const birds = eagles.around(i * 2311, i * -1789, 0);
      expect(birds.length).toBeLessThanOrEqual(EAGLES.maxInSight);
      if (birds.length > 0) seen++;
    }
    expect(seen).toBeGreaterThan(34);
  });

  it('glide at their speed, nose first', () => {
    const eagles = new Eagles(SEED, hills);
    const dt = 0.01;
    const before = eagles.around(0, 0, 100);
    const after = eagles.around(0, 0, 100 + dt);
    expect(before.length).toBeGreaterThan(0);
    before.forEach((bird, i) => {
      const [dx, dz] = [after[i].x - bird.x, after[i].z - bird.z];
      expect(Math.hypot(dx, dz) / dt).toBeCloseTo(EAGLES.speed, 1);
      // The nose (the model's +x, turned by `heading` about the vertical) points where it goes.
      expect(Math.cos(bird.heading)).toBeCloseTo(dx / Math.hypot(dx, dz), 2);
      expect(Math.sin(bird.heading)).toBeCloseTo(dz / Math.hypot(dx, dz), 2);
    });
  });

  it('lean into their circles, as much as the turn asks for', () => {
    const eagles = new Eagles(SEED, hills);
    const dt = 0.05;
    const before = eagles.around(0, 0, 40);
    const after = eagles.around(0, 0, 40 + dt);
    const tightest = Math.atan(EAGLES.speed ** 2 / (EAGLES.radius[0] * GRAVITY));
    const widest = Math.atan(EAGLES.speed ** 2 / (EAGLES.radius[1] * GRAVITY));
    before.forEach((bird, i) => {
      const turn = Math.sin(after[i].heading - bird.heading); // positive: the nose swings from +x to +z
      expect(Math.sign(bird.bank)).toBe(Math.sign(turn));
      expect(Math.abs(bird.bank)).toBeGreaterThanOrEqual(widest - 1e-6);
      expect(Math.abs(bird.bank)).toBeLessThanOrEqual(tightest + 1e-6);
    });
  });

  it('stay well above the ground all the way around', () => {
    const eagles = new Eagles(SEED, hills);
    for (let time = 0; time < 120; time += 3) {
      for (const bird of eagles.around(3000, 2000, time)) {
        expect(bird.y - hills(bird.x, bird.z)).toBeGreaterThan(EAGLES.clearance[0] - EAGLES.bob - 1e-6);
      }
    }
  });
});

describe('the wings of an eagle', () => {
  const REST = 20;
  const burst = EAGLES.beats / EAGLES.beatRate;

  it('are held still in a shallow V while it glides', () => {
    for (const time of [0, 5, REST - 0.01]) {
      const wings = wingPose(time, REST);
      expect(wings.shoulder).toBeCloseTo(EAGLES.dihedral, 6);
      expect(wings.wrist).toBeCloseTo(EAGLES.tipLift, 6);
    }
  });

  it('beat a few times now and then, up and down, then are still again', () => {
    let [highest, lowest, downstrokes] = [-Infinity, Infinity, 0];
    let last = wingPose(REST, REST).shoulder;
    for (let time = REST; time <= REST + burst; time += 0.005) {
      const { shoulder } = wingPose(time, REST);
      highest = Math.max(highest, shoulder);
      lowest = Math.min(lowest, shoulder);
      if (last >= EAGLES.dihedral && shoulder < EAGLES.dihedral) downstrokes++;
      last = shoulder;
    }
    expect(highest).toBeGreaterThan(EAGLES.dihedral + 0.7 * EAGLES.beatSwing);
    expect(lowest).toBeLessThan(EAGLES.dihedral - 0.7 * EAGLES.beatSwing);
    expect(downstrokes).toBe(EAGLES.beats);
    // And the whole of it repeats.
    expect(wingPose(REST + burst + 3, REST)).toEqual(wingPose(3, REST));
  });

  it('bend at the wrist after the shoulder: the tip trails the stroke', () => {
    // A quarter of a beat in, the shoulder is at the top of its swing and the wrist still on its way.
    const quarter = wingPose(REST + (1.25 / EAGLES.beatRate), REST);
    const later = wingPose(REST + (1.25 / EAGLES.beatRate) + 0.05, REST);
    expect(later.shoulder).toBeLessThan(quarter.shoulder);
    expect(later.wrist).toBeGreaterThan(quarter.wrist);
  });
});
