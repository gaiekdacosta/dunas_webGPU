// Lays the sand drawn at half resolution (draw.wgsl) over the full-resolution scene. Each
// pixel blends the four nearest half-resolution texels, favoring those whose scene depth
// matches its own, so the mist does not bleed across the edges of what stands in front.
// Requires fullscreen.wgsl and CAMERA_NEAR to be prepended.

@group(0) @binding(0) var sand: texture_2d<f32>;
@group(0) @binding(1) var g_depth: texture_depth_2d;

// Relative difference in view distance at which a texel counts half as much.
const DEPTH_TOLERANCE = 0.02;

// Reversed infinite depth: view distance = near / depth.
fn view_distance(pixel: vec2i) -> f32 {
  return CAMERA_NEAR / max(textureLoad(g_depth, pixel, 0), 1e-7);
}

@fragment
fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let last_half = vec2i(textureDimensions(sand)) - 1;
  let at = pos.xy * 0.5 - 0.5;
  let base = vec2i(floor(at));
  var texels: array<vec2i, 4>;
  var colors: array<vec4f, 4>;
  var most = 0.0;
  for (var k = 0; k < 4; k++) {
    texels[k] = clamp(base + vec2i(k & 1, k >> 1), vec2i(0), last_half);
    colors[k] = textureLoad(sand, texels[k], 0);
    most = max(most, colors[k].a);
  }
  // Most of the picture has no sand in front of it: nothing to blend there.
  if (most < 1.0 / 1024.0) {
    discard;
  }

  let last_full = vec2i(textureDimensions(g_depth)) - 1;
  let own = view_distance(vec2i(pos.xy));
  let f = fract(at);
  var sum = vec4f(0.0);
  var weight = 0.0;
  for (var k = 0; k < 4; k++) {
    let bilinear = select(1.0 - f.x, f.x, (k & 1) == 1) * select(1.0 - f.y, f.y, (k >> 1) == 1);
    // The scene depth the texel was drawn against (draw.wgsl reads the same pixel).
    let seen = view_distance(min(texels[k] * 2 + 1, last_full));
    let w = bilinear / (1.0 + abs(seen - own) / (own * DEPTH_TOLERANCE)) + 1e-5;
    sum += colors[k] * w;
    weight += w;
  }
  return sum / weight; // premultiplied
}
