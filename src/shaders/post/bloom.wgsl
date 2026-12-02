// Bloom: the HDR image is blurred through a chain of halvings and a little of it is
// added back, like light scattering inside a lens and the eye (Jimenez 2014).

@group(0) @binding(0) var source: texture_2d<f32>;
@group(0) @binding(1) var bloom_sampler: sampler;

// Brightest value let into the chain: keeps a single pixel from flooding the frame.
const MAX_INPUT = 400.0;

struct BloomVs {
  @builtin(position) position: vec4f,
  @location(0) uv: vec2f,
}

@vertex
fn vs(@builtin(vertex_index) vi: u32) -> BloomVs {
  let uv = vec2f(f32((vi << 1u) & 2u), f32(vi & 2u));
  var out: BloomVs;
  out.position = vec4f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0, 0.0, 1.0);
  out.uv = uv;
  return out;
}

fn tap(uv: vec2f) -> vec3f {
  return min(textureSampleLevel(source, bloom_sampler, uv, 0.0).rgb, vec3f(MAX_INPUT));
}

// Halves the image with 13 taps arranged as overlapping boxes, which stays stable under motion.
@fragment
fn downsample(in: BloomVs) -> @location(0) vec4f {
  let t = 1.0 / vec2f(textureDimensions(source));
  let uv = in.uv;
  let center = tap(uv);
  let inner = tap(uv + t * vec2f(-1.0, -1.0)) + tap(uv + t * vec2f(1.0, -1.0))
    + tap(uv + t * vec2f(-1.0, 1.0)) + tap(uv + t * vec2f(1.0, 1.0));
  let corners = tap(uv + t * vec2f(-2.0, -2.0)) + tap(uv + t * vec2f(2.0, -2.0))
    + tap(uv + t * vec2f(-2.0, 2.0)) + tap(uv + t * vec2f(2.0, 2.0));
  let edges = tap(uv + t * vec2f(0.0, -2.0)) + tap(uv + t * vec2f(-2.0, 0.0))
    + tap(uv + t * vec2f(2.0, 0.0)) + tap(uv + t * vec2f(0.0, 2.0));
  return vec4f(center * 0.125 + inner * 0.125 + corners * 0.03125 + edges * 0.0625, 1.0);
}

// Doubles the image with a 3x3 tent; drawn additively over the level it blends into.
@fragment
fn upsample(in: BloomVs) -> @location(0) vec4f {
  let t = 1.0 / vec2f(textureDimensions(source));
  let uv = in.uv;
  var sum = tap(uv) * 4.0;
  sum += (tap(uv + t * vec2f(-1.0, 0.0)) + tap(uv + t * vec2f(1.0, 0.0))
    + tap(uv + t * vec2f(0.0, -1.0)) + tap(uv + t * vec2f(0.0, 1.0))) * 2.0;
  sum += tap(uv + t * vec2f(-1.0, -1.0)) + tap(uv + t * vec2f(1.0, -1.0))
    + tap(uv + t * vec2f(-1.0, 1.0)) + tap(uv + t * vec2f(1.0, 1.0));
  return vec4f(sum / 16.0, 1.0);
}
