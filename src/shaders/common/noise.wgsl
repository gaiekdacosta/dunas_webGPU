// GPU mirror of world/noise.ts. Keep both in sync.

const GRADS = array<vec2f, 8>(
  vec2f(1.0, 0.0), vec2f(0.70710678, 0.70710678), vec2f(0.0, 1.0), vec2f(-0.70710678, 0.70710678),
  vec2f(-1.0, 0.0), vec2f(-0.70710678, -0.70710678), vec2f(0.0, -1.0), vec2f(0.70710678, -0.70710678),
);

fn hash_u32(p: vec2i, seed: u32) -> u32 {
  var h = (bitcast<u32>(p.x) * 0x9e3779b1u) ^ (bitcast<u32>(p.y) * 0x85ebca77u) ^ (seed * 0xc2b2ae3du);
  h ^= h >> 15u;
  h *= 0x2c1b3c6du;
  h ^= h >> 12u;
  h *= 0x297a2d39u;
  h ^= h >> 15u;
  return h;
}

fn hash01(p: vec2i, seed: u32) -> f32 {
  return f32(hash_u32(p, seed) >> 8u) / 16777216.0;
}

fn grad_dot(i: vec2i, f: vec2f, seed: u32) -> f32 {
  return dot(GRADS[hash_u32(i, seed) >> 29u], f);
}

// Gradient noise in about [-1, 1].
fn gnoise(p: vec2f, seed: u32) -> f32 {
  let fl = floor(p);
  let i = vec2i(fl);
  let f = p - fl;
  let u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  let a = grad_dot(i, f, seed);
  let b = grad_dot(i + vec2i(1, 0), f - vec2f(1.0, 0.0), seed);
  let c = grad_dot(i + vec2i(0, 1), f - vec2f(0.0, 1.0), seed);
  let d = grad_dot(i + vec2i(1, 1), f - vec2f(1.0, 1.0), seed);
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y) * 1.4142;
}

fn fbm(p: vec2f, octaves: u32, seed: u32) -> f32 {
  var sum = 0.0;
  var amp = 0.5;
  var q = p;
  for (var o = 0u; o < octaves; o++) {
    sum += amp * gnoise(q, seed + o);
    q = q * 2.03 + vec2f(17.3, -9.1);
    amp *= 0.5;
  }
  return sum;
}
