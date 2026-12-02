import { describe, expect, it } from 'vitest';
import { vec3 } from 'wgpu-matrix';
import { placement } from './placement';

const at = (matrix: Float32Array, point: [number, number, number]) => [...vec3.transformMat4(point, matrix)];
const close = (a: number[], b: number[]) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i], 5));

describe('where a model stands in the world', () => {
  it('puts its origin at the place given', () => {
    close(at(placement([10, 20, 30], 1.1, 0.3), [0, 0, 0]), [10, 20, 30]);
  });

  it('turns its nose (+x) towards +z as the heading grows', () => {
    close(at(placement([0, 0, 0], 0, 0), [1, 0, 0]), [1, 0, 0]);
    close(at(placement([0, 0, 0], Math.PI / 2, 0), [1, 0, 0]), [0, 0, 1]);
  });

  it('drops the wing on its +z side when it banks that way', () => {
    const tip = at(placement([0, 0, 0], 0, 0.4), [0, 0, 1]);
    expect(tip[1]).toBeCloseTo(-Math.sin(0.4), 5);
    // The nose stays where it points.
    close(at(placement([0, 0, 0], 0, 0.4), [1, 0, 0]), [1, 0, 0]);
  });

  it('makes it bigger or smaller about its own origin', () => {
    close(at(placement([5, 0, 0], 0, 0, 3), [1, 2, 0]), [8, 6, 0]);
  });
});
