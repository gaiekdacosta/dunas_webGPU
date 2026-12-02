import { describe, expect, it } from 'vitest';
import { FOREARM, LeftArm, READING, SHOULDER, UPPER_ARM, type ArmPose, type BodyMotion, type Item } from './left-arm';

const DT = 1 / 60;
const still: BodyMotion = { stride: 0, speed: 0, turn: [0, 0], time: 0 };

type Vec3 = [number, number, number];
const wrist = (pose: ArmPose): Vec3 => [pose.forearm[12], pose.forearm[13], pose.forearm[14]];
/** Unit vector from the elbow to the wrist. */
const along = (pose: ArmPose): Vec3 => [pose.forearm[0], pose.forearm[1], pose.forearm[2]];
/** Unit vector out of the watch face. */
const face = (pose: ArmPose): Vec3 => [pose.forearm[4], pose.forearm[5], pose.forearm[6]];
const distance = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
/** How squarely the watch face is turned to the eyes (1 = straight at them). */
function facing(pose: ArmPose): number {
  const w = wrist(pose);
  const length = Math.hypot(...w);
  return dot(face(pose), [-w[0] / length, -w[1] / length, -w[2] / length]);
}

function run(arm: LeftArm, held: Item | null, seconds: number, body: BodyMotion = still): ArmPose[] {
  const poses: ArmPose[] = [];
  for (let t = 0; t < seconds - 1e-9; t += DT) poses.push(arm.update(DT, held, { ...body, time: body.time + t }));
  return poses;
}

describe('LeftArm, raising the watch', () => {
  it('hangs out of sight until it is raised', () => {
    const pose = new LeftArm().update(DT, null, still);
    expect(pose.visible).toBe(false);
    expect(pose.glance).toBe(0);
  });

  it('comes up in front of the eyes in about a second, face turned to them', () => {
    const pose = run(new LeftArm(), 'watch', 1.2).at(-1)!;
    expect(pose.visible).toBe(true);
    expect(distance(wrist(pose), READING)).toBeLessThan(0.006);
    expect(wrist(pose)[2]).toBeLessThan(-0.2); // ahead of the eyes
    expect(facing(pose)).toBeGreaterThan(0.9);
    expect(pose.glance).toBeGreaterThan(0.95);
  });

  it('starts and stops gently, like a hand: no jump in position or in speed', () => {
    const watch = new LeftArm();
    const points = [...run(watch, 'watch', 0.3), ...run(watch, null, 0.3), ...run(watch, 'watch', 1)].map(wrist);
    expect(distance(points[0], points[1])).toBeLessThan(0.001);
    for (let i = 2; i < points.length; i++) {
      const step = distance(points[i], points[i - 1]);
      const before = distance(points[i - 1], points[i - 2]);
      expect(step).toBeLessThan(0.05); // under 3 m/s
      expect(Math.abs(step - before)).toBeLessThan(0.006); // changing direction midway included
    }
  });

  it('turns the wrist towards the eyes after the arm is already on its way up', () => {
    const poses = run(new LeftArm(), 'watch', 1.5);
    const end = poses.at(-1)!;
    const halfway = poses.find((pose) => distance(wrist(pose), READING) < 0.5 * distance(wrist(poses[0]), READING))!;
    expect(facing(halfway)).toBeLessThan(facing(end) - 0.25);
  });

  it('keeps the bones of the arm at their length whatever the body does', () => {
    const watch = new LeftArm();
    const poses: ArmPose[] = [];
    for (let i = 0; i < 150; i++) {
      // Walking fast while turning, raising the arm, dropping it for a moment and raising it again.
      const body: BodyMotion = { stride: i * 0.05, speed: 8, turn: [4, -2], time: i * DT };
      poses.push(watch.update(DT, i < 40 || i > 55 ? 'watch' : null, body));
    }
    for (const pose of poses) {
      const w = wrist(pose);
      const a = along(pose);
      const elbow: Vec3 = [w[0] - a[0] * FOREARM, w[1] - a[1] * FOREARM, w[2] - a[2] * FOREARM];
      expect(distance(elbow, SHOULDER)).toBeCloseTo(UPPER_ARM, 4);
      expect(Math.hypot(...a)).toBeCloseTo(1, 4);
      expect(Math.hypot(...face(pose))).toBeCloseTo(1, 4);
      expect(Math.abs(dot(a, face(pose)))).toBeLessThan(1e-4);
    }
  });

  it('goes back down and out of sight', () => {
    const watch = new LeftArm();
    run(watch, 'watch', 1.2);
    const pose = run(watch, null, 1.5).at(-1)!;
    expect(pose.visible).toBe(false);
    expect(pose.glance).toBeLessThan(0.01);
  });

  it('is held almost still while reading, breathing included', () => {
    const watch = new LeftArm();
    run(watch, 'watch', 2);
    const points = run(watch, 'watch', 6, { ...still, time: 2 }).map(wrist);
    const spread = Math.max(...points.map((p) => distance(p, points[0])));
    expect(spread).toBeGreaterThan(0.0005);
    expect(spread).toBeLessThan(0.005);
  });

  it('trails behind a quick turn of the head and catches up', () => {
    const watch = new LeftArm();
    const rest = run(watch, 'watch', 2).at(-1)!;
    const turning = run(watch, 'watch', 0.4, { ...still, turn: [3, 0], time: 2 }).at(-1)!;
    expect(wrist(turning)[0]).toBeLessThan(wrist(rest)[0] - 0.005); // turning right leaves it to the left
    const after = run(watch, 'watch', 1.5, { ...still, time: 2.4 }).at(-1)!;
    expect(Math.abs(wrist(after)[0] - wrist(rest)[0])).toBeLessThan(0.004);
  });
});

describe('LeftArm, holding the compass', () => {
  /** Roughly where the compass lies in the palm (assets/blender/compass.py): along the hand from the wrist and above the palm, in meters. */
  const PALM = { along: 0.1, above: 0.04 };
  /** Unit vector out of the palm. */
  const palm = (pose: ArmPose): Vec3 => [-pose.forearm[4], -pose.forearm[5], -pose.forearm[6]];
  /** The middle of the palm, where the compass lies, in view space. */
  const inPalm = (pose: ArmPose): Vec3 => {
    const [w, x, out] = [wrist(pose), along(pose), palm(pose)];
    return [0, 1, 2].map((i) => w[i] + x[i] * PALM.along + out[i] * PALM.above) as Vec3;
  };

  it('comes up palm up, the compass in view below the middle of it', () => {
    const pose = run(new LeftArm(), 'compass', 1.5).at(-1)!;
    expect(pose.visible).toBe(true);
    expect(pose.item).toBe('compass');
    expect(palm(pose)[1]).toBeGreaterThan(0.6); // nothing slides off
    const at = inPalm(pose);
    expect(at[2]).toBeLessThan(-0.25);
    const below = Math.atan2(-at[1], -at[2]);
    expect(below).toBeGreaterThan(0.1);
    expect(below).toBeLessThan(0.42); // inside a 60 degree view, with room for the hand under it
    expect(Math.abs(at[0] / at[2])).toBeLessThan(0.2);
    // Turned enough to the eyes to be read.
    const length = Math.hypot(...at);
    expect(dot(palm(pose), [-at[0] / length, -at[1] / length, -at[2] / length])).toBeGreaterThan(0.7);
  });

  it('keeps the bones of the arm at their length', () => {
    for (const pose of run(new LeftArm(), 'compass', 1.5)) {
      const [w, a] = [wrist(pose), along(pose)];
      const elbow: Vec3 = [w[0] - a[0] * FOREARM, w[1] - a[1] * FOREARM, w[2] - a[2] * FOREARM];
      expect(distance(elbow, SHOULDER)).toBeCloseTo(UPPER_ARM, 4);
    }
  });

  it('opens its lid once the hand is up and shuts it before the hand goes down', () => {
    const arm = new LeftArm();
    const up = run(arm, 'compass', 2);
    const half = up.find((pose) => distance(wrist(pose), wrist(up.at(-1)!)) < 0.5 * distance(wrist(up[0]), wrist(up.at(-1)!)))!;
    expect(half.open).toBeLessThan(0.05);
    expect(up.at(-1)!.open).toBeGreaterThan(0.98);
    const down = run(arm, null, 2);
    const gone = down.find((pose) => !pose.visible)!;
    expect(gone.open).toBeLessThan(0.05);
    for (let i = 1; i < up.length; i++) expect(Math.abs(up[i].open - up[i - 1].open)).toBeLessThan(0.08); // no snap
  });

  it('is put away before the watch comes up: the arm changes what it shows out of sight', () => {
    const arm = new LeftArm();
    run(arm, 'compass', 1.5);
    const poses = run(arm, 'watch', 3);
    const hidden = poses.findIndex((pose) => !pose.visible);
    expect(hidden).toBeGreaterThan(0);
    for (const pose of poses.slice(0, hidden)) expect(pose.item).toBe('compass');
    for (const pose of poses.slice(hidden + 1)) expect(pose.item).toBe('watch');
    const end = poses.at(-1)!;
    expect(distance(wrist(end), READING)).toBeLessThan(0.006);
    expect(facing(end)).toBeGreaterThan(0.9);
    expect(end.open).toBeLessThan(0.01);
  });
});
