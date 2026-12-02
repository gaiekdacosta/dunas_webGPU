import { describe, expect, it } from 'vitest';
import { readModel } from '../world/models.fixture';
import { parsePrefab } from '../world/prefab';
import { COMPASS } from '../config/relics';
import { armMesh, COMPASS_PARTS, compassShape, DIAL } from './arm';

// The arm as Blender exported it (assets/blender/arm.py): these are the things the game counts on.
const data = readModel('arm');
const { vertices, indices } = armMesh(data);
const floats = new Float32Array(vertices);
const count = floats.length / 8;
const position = (v: number) => [floats[v * 8], floats[v * 8 + 1], floats[v * 8 + 2]];
const normal = (v: number) => [floats[v * 8 + 3], floats[v * 8 + 4], floats[v * 8 + 5]];
const all = Array.from({ length: count }, (_, v) => v);

describe('the arm', () => {
  it('is a mesh of whole triangles with unit normals, light enough to draw every frame', () => {
    expect(count).toBeGreaterThan(10000);
    expect(count).toBeLessThan(40000);
    expect(indices.length % 3).toBe(0);
    expect(indices.reduce((most, index) => Math.max(most, index), 0)).toBeLessThan(count);
    for (const v of all) expect(Math.hypot(...normal(v))).toBeCloseTo(1, 3);
  });

  it('has the hand ahead of the watch and the sleeve behind it, all within reach of a forearm', () => {
    const xs = all.map((v) => position(v)[0]);
    const tip = xs.reduce((a, b) => Math.max(a, b));
    expect(tip).toBeGreaterThan(0.17); // fingertips of a relaxed hand
    expect(tip).toBeLessThan(0.24);
    expect(xs.reduce((a, b) => Math.min(a, b))).toBeLessThan(-0.26); // the sleeve goes past the elbow
    for (const v of all) expect(Math.hypot(position(v)[1], position(v)[2])).toBeLessThan(0.12);
  });

  it('is a left hand seen from its back: skin faces the way the watch does, the thumb is on the +z side', () => {
    const back = all.filter((v) => {
      const [x, y, z] = position(v);
      return x > 0.06 && x < 0.1 && Math.abs(z) < 0.02 && y > 0;
    });
    expect(back.length).toBeGreaterThan(20);
    for (const v of back) expect(normal(v)[1]).toBeGreaterThan(0.5);
    // Beside the palm, short of the knuckles, only the thumb sticks out.
    const beside = all.map(position).filter(([x, , z]) => x > 0.06 && x < 0.1 && Math.abs(z) > 0.05);
    expect(beside.length).toBeGreaterThan(20);
    for (const [, , z] of beside) expect(z).toBeGreaterThan(0);
  });

  it('leaves the watch face where the shader paints it, with nothing over it', () => {
    expect(parsePrefab(data).header.dial).toEqual(DIAL);
    const onFace = all.filter((v) => Math.abs(position(v)[1] - DIAL.height) < 1e-6 && Math.hypot(position(v)[0], position(v)[2]) <= DIAL.radius + 0.0005);
    expect(onFace.length).toBeGreaterThan(8);
    const over = all.filter((v) => position(v)[1] > DIAL.height + 0.0003 && Math.hypot(position(v)[0], position(v)[2]) < DIAL.radius);
    expect(over).toEqual([]);
  });
});

describe('the hand with the compass', () => {
  // As Blender exported it (assets/blender/compass.py).
  const mesh = armMesh(readModel('compass'));
  const { face, hinge } = compassShape(mesh.header);
  const floats = new Float32Array(mesh.vertices);
  const bytes = new Uint8Array(mesh.vertices);
  const count = floats.length / 8;
  const all = Array.from({ length: count }, (_, v) => v);
  const position = (v: number) => [floats[v * 8], floats[v * 8 + 1], floats[v * 8 + 2]];
  /** Which part a vertex belongs to, 0..1. */
  const part = (v: number) => bytes[v * 32 + 28] / 255;
  const is = (v: number, wanted: number) => Math.abs(part(v) - wanted) < 0.01;
  /** Distance from the axis of the dial. */
  const fromAxis = (v: number) => Math.hypot(position(v)[0] - face[0], position(v)[2] - face[2]);
  const lid = all.filter((v) => is(v, COMPASS_PARTS.lid));

  it('is the same arm, light enough to draw every frame', () => {
    expect(count).toBeGreaterThan(10000);
    expect(count).toBeLessThan(45000);
    expect(mesh.indices.length % 3).toBe(0);
    const xs = all.map((v) => position(v)[0]);
    expect(xs.reduce((a, b) => Math.min(a, b))).toBeLessThan(-0.26); // the sleeve goes past the elbow
  });

  it('marks every vertex as skin and cloth, brass, lid or dial', () => {
    for (const v of all) expect([0, COMPASS_PARTS.brass, COMPASS_PARTS.lid, COMPASS_PARTS.dial].some((wanted) => is(v, wanted))).toBe(true);
    expect(all.filter((v) => is(v, COMPASS_PARTS.brass)).length).toBeGreaterThan(100);
    expect(lid.length).toBeGreaterThan(50);
  });

  it('has a flat dial in the palm, the size of a pocket compass, facing out of it', () => {
    const dial = all.filter((v) => is(v, COMPASS_PARTS.dial));
    expect(dial.length).toBeGreaterThan(8);
    for (const v of dial) {
      expect(position(v)[1]).toBeCloseTo(face[1], 5);
      expect(fromAxis(v)).toBeLessThan(face[3] + 0.0005);
      expect(floats[v * 8 + 4]).toBeLessThan(-0.99); // its normal
    }
    expect(face[3]).toBeGreaterThan(0.017);
    expect(face[3]).toBeLessThan(0.03);
    expect(face[1]).toBeLessThan(0); // on the palm side of the wrist
    expect(face[0]).toBeGreaterThan(0.05); // in the hand, not on the forearm
  });

  it('shuts its lid over the dial and swings it clear of it, with no finger in the way', () => {
    // Shut: the lid covers the dial, and nothing else is over it.
    expect(lid.some((v) => fromAxis(v) < 0.3 * face[3] && position(v)[1] < face[1])).toBe(true);
    const over = all.filter((v) => !is(v, COMPASS_PARTS.lid) && position(v)[1] < face[1] - 0.0003 && fromAxis(v) < 0.9 * face[3]);
    expect(over).toEqual([]);
    // Open: turned about its hinge, on the fingers' side, it stands beyond the dial.
    expect(hinge[0]).toBeGreaterThan(face[0] + face[3]);
    const [c, s] = [Math.cos(COMPASS.lidAngle), Math.sin(COMPASS.lidAngle)];
    for (const v of lid) {
      const [dx, dy] = [position(v)[0] - hinge[0], position(v)[1] - hinge[1]];
      expect(hinge[0] + c * dx - s * dy).toBeGreaterThan(face[0] + 0.6 * face[3]);
    }
  });
});

describe('the gloves', () => {
  // Both models of the arm: the hand that raises the watch and the hand that holds the compass.
  const models = ['arm', 'compass'].map((name) => {
    const mesh = armMesh(readModel(name));
    const floats = new Float32Array(mesh.vertices);
    const bytes = new Uint8Array(mesh.vertices);
    return Array.from({ length: floats.length / 8 }, (_, v) => ({
      position: [floats[v * 8], floats[v * 8 + 1], floats[v * 8 + 2]],
      color: [bytes[v * 32 + 24], bytes[v * 32 + 25], bytes[v * 32 + 26]].map((c) => c / 255),
      roughness: bytes[v * 32 + 27] / 255,
      part: bytes[v * 32 + 28],
    }));
  });
  /** The hand ahead of the wrist, without the compass in it. */
  const hand = (vertices: (typeof models)[number]) => vertices.filter((v) => v.part === 0 && v.position[0] > 0.04);
  const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;
  const luminance = ([r, g, b]: number[]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

  it('covers both hands in dark leather, a little shiny', () => {
    for (const vertices of models) {
      const glove = hand(vertices);
      expect(glove.length).toBeGreaterThan(3000);
      for (const v of glove) expect(luminance(v.color)).toBeLessThan(0.12);
      expect(mean(glove.map((v) => luminance(v.color)))).toBeLessThan(0.05);
      expect(mean(glove.map((v) => v.roughness))).toBeGreaterThan(0.4);
      expect(mean(glove.map((v) => v.roughness))).toBeLessThan(0.65);
    }
  });

  it('leaves no skin bare: the pilot is covered from the fingertips to past the elbow', () => {
    // Skin is the one warm, light material: clearly redder than green. Leather, the green cloth
    // of the suit, its dust, thread and steel are not.
    const skin = (v: (typeof models)[number][number]) => v.part === 0 && v.color[0] > 0.3 && v.color[0] > 1.4 * v.color[1];
    for (const vertices of models) expect(vertices.filter(skin)).toEqual([]);
  });

  it('runs up the wrist as a gauntlet: leather under the watch and into the cuff of the sleeve', () => {
    for (const vertices of models) {
      // Inside the cuff, where the wrist used to be bare: the leather of the gauntlet.
      const wrist = vertices.filter((v) => v.part === 0 && v.position[0] < -0.03 && v.position[0] > -0.045 && Math.hypot(v.position[1], v.position[2]) < 0.03);
      expect(wrist.filter((v) => luminance(v.color) < 0.12).length).toBeGreaterThan(20);
    }
  });

  it('wears the sleeve of a flight suit: sage green cloth with a cuff that closes right behind the watch', () => {
    for (const vertices of models) {
      const cloth = vertices.filter((v) => v.part === 0 && v.position[0] < -0.13);
      const [r, g, b] = [0, 1, 2].map((channel) => mean(cloth.map((v) => v.color[channel])));
      expect(g).toBeGreaterThan(r);
      expect(r).toBeGreaterThan(b);
      expect(mean(cloth.map((v) => v.roughness))).toBeGreaterThan(0.8);
      // The cuff: green cloth around the wrist from just behind the watch case, never over it.
      const green = vertices.filter((v) => v.part === 0 && v.color[1] > 1.05 * v.color[0] && v.color[1] > 0.1 && v.roughness > 0.8);
      const edge = green.map((v) => v.position[0]).reduce((a, b) => Math.max(a, b));
      expect(edge).toBeLessThan(-0.022);
      expect(edge).toBeGreaterThan(-0.032);
    }
  });

  it('is the same glove and the same sleeve on both: only the pose of the hand changes', () => {
    const [watch, compass] = models.map(hand);
    for (let channel = 0; channel < 3; channel++) {
      expect(mean(compass.map((v) => v.color[channel]))).toBeCloseTo(mean(watch.map((v) => v.color[channel])), 2);
    }
    // Past the end of the skin inside it (assets/blender/arm.py lengthens the forearm to 12 cm), only the sleeve is left.
    const sleeve = (vertices: (typeof models)[number]) =>
      vertices.filter((v) => v.position[0] < -0.125).map((v) => [...v.position.map((c) => c.toFixed(5)), ...v.color.map((c) => c.toFixed(3))].join()).sort();
    expect(sleeve(models[1])).toEqual(sleeve(models[0]));
  });
});
