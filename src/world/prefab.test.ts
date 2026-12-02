import { describe, expect, it } from 'vitest';
import { MeshBuilder, VERTEX_BYTES } from './mesh';
import { parsePrefab, placedObstacles } from './prefab';

interface Corner {
  position: [number, number, number];
  normal: [number, number, number];
  color: [number, number, number, number]; // rgb, roughness: bytes
  sway: number; // byte
  light: number; // byte
}

/** Packs a model the way assets/blender/common.py writes it. */
function encode(corners: Corner[], indices: number[], header: object = {}, indexBytes: 2 | 4 = 2): ArrayBuffer {
  let text = JSON.stringify({ vertices: corners.length, indices: indices.length, indexBytes, obstacles: [], ...header });
  text += ' '.repeat((4 - (text.length % 4)) % 4);
  const data = new ArrayBuffer(8 + text.length + corners.length * 24 + indices.length * indexBytes);
  const view = new DataView(data);
  view.setUint32(0, 0x48534d44, true);
  view.setUint32(4, text.length, true);
  new Uint8Array(data, 8, text.length).set(new TextEncoder().encode(text));
  corners.forEach((corner, i) => {
    const at = 8 + text.length + i * 24;
    corner.position.forEach((v, k) => view.setFloat32(at + k * 4, v, true));
    corner.normal.forEach((v, k) => view.setInt8(at + 12 + k, Math.round(v * 127)));
    view.setUint8(at + 15, corner.sway);
    corner.color.forEach((v, k) => view.setUint8(at + 16 + k, v));
    view.setUint8(at + 20, corner.light);
  });
  const at = 8 + text.length + corners.length * 24;
  indices.forEach((index, i) => (indexBytes === 2 ? view.setUint16(at + i * 2, index, true) : view.setUint32(at + i * 4, index, true)));
  return data;
}

const corner = (position: [number, number, number], normal: [number, number, number] = [0, 1, 0]): Corner => ({ position, normal, color: [200, 100, 50, 230], sway: 51, light: 128 });
const triangle = [corner([1, 0, 0]), corner([0, 2, 0], [1, 0, 0]), corner([0, 0, 3])];

/** The vertices of a built mesh, unpacked. */
function unpack(mesh: MeshBuilder) {
  const { vertices, indices } = mesh.build();
  const floats = new Float32Array(vertices);
  const bytes = new Uint8Array(vertices);
  return Array.from({ length: vertices.byteLength / VERTEX_BYTES }, (_, v) => ({
    position: [...floats.slice(v * 8, v * 8 + 3)],
    normal: [...floats.slice(v * 8 + 3, v * 8 + 6)],
    bytes: [...bytes.slice(v * VERTEX_BYTES + 24, v * VERTEX_BYTES + 32)],
    indices,
  }));
}

describe('a model exported from Blender', () => {
  it('is read back whole: counts, triangles and whatever else its header says', () => {
    const prefab = parsePrefab(encode(triangle, [0, 1, 2], { dial: { height: 0.03 } }));
    expect(prefab.vertexCount).toBe(3);
    expect([...prefab.indices]).toEqual([0, 1, 2]);
    expect(prefab.header.dial).toEqual({ height: 0.03 });
  });

  it('reads long models too, with four bytes per index', () => {
    expect([...parsePrefab(encode(triangle, [2, 1, 0], {}, 4)).indices]).toEqual([2, 1, 0]);
  });

  it('refuses a file that is not a model', () => {
    expect(() => parsePrefab(new TextEncoder().encode('<!doctype html><html>not found</html>').buffer as ArrayBuffer)).toThrow(/model/);
  });

  it('is placed in the world where asked: moved, turned about the vertical and scaled', () => {
    const mesh = new MeshBuilder();
    mesh.place(parsePrefab(encode(triangle, [0, 1, 2])), { x: 10, y: 5, z: -20, yaw: Math.PI / 2, scale: 2 });
    const [a, b, c] = unpack(mesh);
    // A quarter turn takes +x to +z and +z to -x.
    expect(a.position[0]).toBeCloseTo(10, 5);
    expect(a.position[1]).toBeCloseTo(5, 5);
    expect(a.position[2]).toBeCloseTo(-18, 5);
    expect(b.position).toEqual([10, 9, -20]);
    expect(c.position[0]).toBeCloseTo(4, 5);
    expect(c.position[2]).toBeCloseTo(-20, 5);
    // Normals turn with it and stay unit vectors, whatever the scale.
    expect(b.normal[0]).toBeCloseTo(0, 5);
    expect(b.normal[2]).toBeCloseTo(1, 5);
    expect(a.normal).toEqual([0, 1, 0]);
  });

  it('leans with the ground it is set on: its vertical goes where `up` points, after the turn', () => {
    const mesh = new MeshBuilder();
    mesh.place(parsePrefab(encode(triangle, [0, 1, 2])), { x: 10, y: 5, z: -20, yaw: Math.PI / 2, up: [0.6, 0.8, 0] });
    const [a, b, c] = unpack(mesh);
    // The point two meters up the model's own vertical lies two meters along `up`.
    expect(b.position[0]).toBeCloseTo(10 + 1.2, 5);
    expect(b.position[1]).toBeCloseTo(5 + 1.6, 5);
    expect(b.position[2]).toBeCloseTo(-20, 5);
    // What lay across the lean (+x turned to +z) stays where it was; the rest tips over with it.
    expect(a.position[0]).toBeCloseTo(10, 5);
    expect(a.position[1]).toBeCloseTo(5, 5);
    expect(a.position[2]).toBeCloseTo(-19, 5);
    expect(c.position[0]).toBeCloseTo(10 - 3 * 0.8, 5);
    expect(c.position[1]).toBeCloseTo(5 + 3 * 0.6, 5);
    // Normals lean too.
    expect(a.normal[0]).toBeCloseTo(0.6, 5);
    expect(a.normal[1]).toBeCloseTo(0.8, 5);
    expect(Math.hypot(...b.normal)).toBeCloseTo(1, 5);
  });

  it('keeps its look: color, roughness, sway and light, with an optional tint', () => {
    const plain = new MeshBuilder();
    plain.place(parsePrefab(encode(triangle, [0, 1, 2])), { x: 0, y: 0, z: 0, yaw: 0 });
    expect(unpack(plain)[0].bytes).toEqual([200, 100, 50, 230, 51, 0, 128, 0]);
    const tinted = new MeshBuilder();
    tinted.place(parsePrefab(encode(triangle, [0, 1, 2])), { x: 0, y: 0, z: 0, yaw: 0, tint: [0.5, 1, 2] });
    expect(unpack(tinted)[0].bytes.slice(0, 4)).toEqual([100, 100, 100, 230]);
  });

  it('adds its triangles after what the mesh already holds', () => {
    const mesh = new MeshBuilder();
    const prefab = parsePrefab(encode(triangle, [0, 1, 2]));
    mesh.place(prefab, { x: 0, y: 0, z: 0, yaw: 0 });
    mesh.place(prefab, { x: 5, y: 0, z: 0, yaw: 0 });
    expect([...mesh.build().indices]).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it('carries what the walker bumps into, placed with it', () => {
    const prefab = parsePrefab(encode(triangle, [0, 1, 2], { obstacles: [[1, 0, 0.4], [0, 2, 0.4]] }));
    const [first, second] = placedObstacles(prefab, { x: 10, y: 0, z: -20, yaw: Math.PI / 2, scale: 2 });
    expect(first.x).toBeCloseTo(10, 5);
    expect(first.z).toBeCloseTo(-18, 5);
    expect(first.radius).toBeCloseTo(0.8, 5);
    expect(second.x).toBeCloseTo(6, 5);
    expect(second.z).toBeCloseTo(-20, 5);
  });
});
