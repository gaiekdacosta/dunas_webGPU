import { describe, expect, it } from 'vitest';
import { clipmapIndices, coveredQuads } from './clipmap';

/** The quads a triangle list draws, as "x,z" of their lowest corner, for a grid of `quads` per side. */
function quadsDrawn(indices: Uint32Array, quads: number): string[] {
  const row = quads + 1;
  const drawn: string[] = [];
  for (let i = 0; i < indices.length; i += 6) drawn.push(`${indices[i] % row},${Math.floor(indices[i] / row)}`);
  return drawn;
}

describe('coveredQuads', () => {
  it('leaves out what a finer level may miss: its skirt ring and the snapping of both centers', () => {
    // The finer level covers 86.5 of its own quads from its center (43.25 of these), and the
    // two centers can be 1.5 of these quads apart.
    expect(coveredQuads(176)).toBe(41);
  });

  it('is nothing for a mesh too small to have a covered middle', () => {
    expect(coveredQuads(8)).toBe(0);
  });
});

describe('clipmapIndices', () => {
  const quads = 176;
  const { indices, ringCount } = clipmapIndices(quads);

  it('draws every quad of the grid once', () => {
    const drawn = quadsDrawn(indices, quads);
    expect(drawn).toHaveLength(quads * quads);
    expect(new Set(drawn).size).toBe(quads * quads);
  });

  it('puts the ring first and leaves the covered middle for the end', () => {
    const hole = coveredQuads(quads);
    expect(ringCount).toBe((quads * quads - (2 * hole) ** 2) * 6);
    for (const quad of quadsDrawn(indices.subarray(0, ringCount), quads)) {
      const [x, z] = quad.split(',').map(Number);
      const inside = x >= quads / 2 - hole && x < quads / 2 + hole && z >= quads / 2 - hole && z < quads / 2 + hole;
      expect(inside).toBe(false);
    }
  });

  it('splits every quad along the same diagonal', () => {
    const row = quads + 1;
    for (let i = 0; i < indices.length; i += 6) {
      const v = indices[i];
      expect([...indices.subarray(i, i + 6)]).toEqual([v, v + row, v + row + 1, v, v + row + 1, v + 1]);
    }
  });
});
