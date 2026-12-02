// Fills the tiling noise texture used for surface detail (world/detail.ts):
//   r: smooth noise in about -1..1   gb: its gradient, per noise unit   a: a second, independent noise
// Requires noise.wgsl and the DETAIL_CELLS constant to be prepended.

@group(0) @binding(0) var out_tex: texture_storage_2d<rgba16float, write>;

// Gradient noise that repeats every `period` cells (a power of two).
fn tile_noise(p: vec2f, period: i32, seed: u32) -> f32 {
  let fl = floor(p);
  let i = vec2i(fl);
  let f = p - fl;
  let u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  let wrap = vec2i(period - 1);
  let a = dot(GRADS[hash_u32(i & wrap, seed) >> 29u], f);
  let b = dot(GRADS[hash_u32((i + vec2i(1, 0)) & wrap, seed) >> 29u], f - vec2f(1.0, 0.0));
  let c = dot(GRADS[hash_u32((i + vec2i(0, 1)) & wrap, seed) >> 29u], f - vec2f(0.0, 1.0));
  let d = dot(GRADS[hash_u32((i + vec2i(1, 1)) & wrap, seed) >> 29u], f - vec2f(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y) * 1.4142;
}

// Two octaves, both tiling.
fn layered(p: vec2f, seed: u32) -> f32 {
  return tile_noise(p, DETAIL_CELLS, seed) * 0.7 + tile_noise(p * 2.0, DETAIL_CELLS * 2, seed + 1u) * 0.3;
}

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let size = vec2f(textureDimensions(out_tex));
  let p = (vec2f(id.xy) + 0.5) / size * f32(DETAIL_CELLS);
  let e = 0.5 * f32(DETAIL_CELLS) / size.x;
  let gradient = vec2f(
    layered(p + vec2f(e, 0.0), 900u) - layered(p - vec2f(e, 0.0), 900u),
    layered(p + vec2f(0.0, e), 900u) - layered(p - vec2f(0.0, e), 900u),
  ) / (2.0 * e);
  textureStore(out_tex, id.xy, vec4f(layered(p, 900u), gradient, layered(p, 950u)));
}
