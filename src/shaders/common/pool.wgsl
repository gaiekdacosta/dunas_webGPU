// The pools of the oases nearest to the camera (frame.pools). Requires the SITE_* constants
// and shore_stretch() (world/sites.ts) and a `frame` uniform.

// How far under the water of a pool a point is, in meters: negative above it, and far
// above it (-1000) outside every basin, where low ground is only a dry hollow.
fn pool_depth(world: vec3f) -> f32 {
  for (var i = 0; i < 2; i++) {
    let pool = frame.pools[i];
    let offset = world.xz - pool.xy;
    let away = length(offset);
    // The outline stretches the distance by at most 27%: beyond that there is no need to measure.
    if (away > 0.0 && away < pool.w * 1.4 && away * shore_stretch(offset, pool.xy) < pool.w) {
      return pool.z - world.y;
    }
  }
  return -1000.0;
}
