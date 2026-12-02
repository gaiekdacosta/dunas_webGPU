/**
 * Quads from the middle of a level's mesh, on each side, that the next finer level always
 * covers. That level covers its own mesh short of the skirt ring (covered_by_finer in
 * shaders/terrain/clipmap.wgsl: 1.5 of its quads, each half of one of these), and the two
 * meshes are centered up to 1.5 of these quads apart.
 */
export function coveredQuads(quads: number): number {
  return Math.max(Math.floor((quads / 2 - 1.5) / 2 - 1.5), 0);
}

/**
 * Triangle list for a quads x quads grid, every quad split along the same diagonal. The
 * first `ringCount` indices leave out the middle that a finer level covers: a level drawn
 * under a finer one only needs those.
 */
export function clipmapIndices(quads: number): { indices: Uint32Array; ringCount: number } {
  const row = quads + 1;
  const hole = coveredQuads(quads);
  const covered = (x: number, z: number) => Math.abs(x + 0.5 - quads / 2) < hole && Math.abs(z + 0.5 - quads / 2) < hole;
  const indices = new Uint32Array(quads * quads * 6);
  let i = 0;
  for (const middle of [false, true]) {
    for (let z = 0; z < quads; z++) {
      for (let x = 0; x < quads; x++) {
        if (covered(x, z) !== middle) continue;
        const v = z * row + x;
        indices.set([v, v + row, v + row + 1, v, v + row + 1, v + 1], i);
        i += 6;
      }
    }
  }
  return { indices, ringCount: (quads * quads - (2 * hole) ** 2) * 6 };
}
