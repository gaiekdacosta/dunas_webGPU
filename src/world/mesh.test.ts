import { describe, expect, it } from 'vitest';
import { boundingSphere, MeshBuilder } from './mesh';

describe('boundingSphere', () => {
  it('holds every vertex of a packed mesh', () => {
    const mesh = new MeshBuilder();
    mesh.box([100, 5, -40], [2, 5, 1], 0.3, { color: [0.5, 0.5, 0.5] });
    mesh.box([110, 1, -35], [1, 1, 1], 0, { color: [0.5, 0.5, 0.5] });
    const { vertices } = mesh.build();
    const { center, radius } = boundingSphere(vertices);

    const floats = new Float32Array(vertices);
    for (let v = 0; v < floats.length / 8; v++) {
      const d = Math.hypot(floats[v * 8] - center[0], floats[v * 8 + 1] - center[1], floats[v * 8 + 2] - center[2]);
      expect(d).toBeLessThanOrEqual(radius + 1e-4);
    }
    expect(radius).toBeLessThan(10);
  });
});
