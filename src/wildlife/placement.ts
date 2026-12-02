type Vec3 = [number, number, number];

/**
 * The matrix that takes a model (nose along +x, y up) to a place: scaled, rolled about its
 * length by `bank`, turned about the vertical by `heading` (which takes +x towards +z) and
 * moved to `position`. Column-major, as the shaders read it.
 */
export function placement(position: Vec3, heading: number, bank = 0, scale = 1): Float32Array<ArrayBuffer> {
  const [ch, sh] = [Math.cos(heading), Math.sin(heading)];
  const [cb, sb] = [Math.cos(bank), Math.sin(bank)];
  // prettier-ignore
  return new Float32Array([
    ch * scale, 0, sh * scale, 0,
    -sh * sb * scale, cb * scale, ch * sb * scale, 0,
    -sh * cb * scale, -sb * scale, ch * cb * scale, 0,
    position[0], position[1], position[2], 1,
  ]);
}
