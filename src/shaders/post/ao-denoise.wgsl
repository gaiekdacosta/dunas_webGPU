// Averages one 4x4 tile of the ambient occlusion noise, skipping pixels across depth edges.

@group(0) @binding(0) var ao_noisy: texture_2d<f32>;
@group(0) @binding(1) var g_depth: texture_depth_2d;

// Relative depth difference at which a neighbor stops contributing.
const DEPTH_TOLERANCE = 0.08;

@fragment
fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let pixel = vec2i(pos.xy);
  let last = vec2i(textureDimensions(ao_noisy)) - 1;
  let depth = textureLoad(g_depth, pixel, 0);

  var sum = 0.0;
  var total = 0.0;
  for (var y = -2; y < 2; y++) {
    for (var x = -2; x < 2; x++) {
      let q = clamp(pixel + vec2i(x, y), vec2i(0), last);
      // Reversed depth is proportional to 1 / distance, so this is a relative distance difference.
      let difference = abs(textureLoad(g_depth, q, 0) - depth) / max(depth, 1e-9);
      let weight = max(1.0 - difference / DEPTH_TOLERANCE, 0.0);
      sum += textureLoad(ao_noisy, q, 0).r * weight;
      total += weight;
    }
  }
  return vec4f(select(1.0, sum / total, total > 0.0));
}
