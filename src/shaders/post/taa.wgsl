// Temporal anti-aliasing: every frame samples a different point inside each pixel,
// and this pass blends it with the reprojected result of the previous frames.
// History is clamped to the colors around the pixel, so stale values cannot ghost.

@group(0) @binding(0) var<uniform> frame: Frame;
@group(0) @binding(1) var current_tex: texture_2d<f32>;
@group(0) @binding(2) var history_tex: texture_2d<f32>;
@group(0) @binding(3) var g_depth: texture_depth_2d;
@group(0) @binding(4) var history_sampler: sampler;
@group(0) @binding(5) var g_normal: texture_2d<f32>;
// Takes a point carried by the player (the arm and the watch) to its clip position in the previous frame.
@group(0) @binding(6) var<uniform> held_prev: mat4x4f;

// Share of the usual history kept on things that move by themselves.
const MOVING_HISTORY = 0.4;

fn luminance(c: vec3f) -> f32 {
  return dot(c, vec3f(0.2126, 0.7152, 0.0722));
}

// Catmull-Rom filtering of the history with 9 bilinear taps (Jimenez, "Filmic SMAA").
// Plain bilinear reads would blur the image a little more on every frame the camera moves.
fn sample_history(uv: vec2f) -> vec3f {
  let size = frame.resolution;
  let position = uv * size;
  let center = floor(position - 0.5) + 0.5;
  let f = position - center;
  let w0 = f * (-0.5 + f * (1.0 - 0.5 * f));
  let w1 = 1.0 + f * f * (-2.5 + 1.5 * f);
  let w2 = f * (0.5 + f * (2.0 - 1.5 * f));
  let w3 = f * f * (-0.5 + 0.5 * f);
  let w12 = w1 + w2;
  let t0 = (center - 1.0) / size;
  let t12 = (center + w2 / w12) / size;
  let t3 = (center + 2.0) / size;

  var color = vec3f(0.0);
  color += textureSampleLevel(history_tex, history_sampler, vec2f(t0.x, t0.y), 0.0).rgb * (w0.x * w0.y);
  color += textureSampleLevel(history_tex, history_sampler, vec2f(t12.x, t0.y), 0.0).rgb * (w12.x * w0.y);
  color += textureSampleLevel(history_tex, history_sampler, vec2f(t3.x, t0.y), 0.0).rgb * (w3.x * w0.y);
  color += textureSampleLevel(history_tex, history_sampler, vec2f(t0.x, t12.y), 0.0).rgb * (w0.x * w12.y);
  color += textureSampleLevel(history_tex, history_sampler, vec2f(t12.x, t12.y), 0.0).rgb * (w12.x * w12.y);
  color += textureSampleLevel(history_tex, history_sampler, vec2f(t3.x, t12.y), 0.0).rgb * (w3.x * w12.y);
  color += textureSampleLevel(history_tex, history_sampler, vec2f(t0.x, t3.y), 0.0).rgb * (w0.x * w3.y);
  color += textureSampleLevel(history_tex, history_sampler, vec2f(t12.x, t3.y), 0.0).rgb * (w12.x * w3.y);
  color += textureSampleLevel(history_tex, history_sampler, vec2f(t3.x, t3.y), 0.0).rgb * (w3.x * w3.y);
  return color;
}

@fragment
fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let pixel = vec2i(pos.xy);
  let last = vec2i(frame.resolution) - 1;

  // Color range of the 3x3 neighborhood, and its nearest depth: edges follow the foreground.
  let center = textureLoad(current_tex, pixel, 0).rgb;
  var lowest = center;
  var highest = center;
  var nearest_depth = 0.0;
  var nearest_pixel = pixel;
  for (var y = -1; y <= 1; y++) {
    for (var x = -1; x <= 1; x++) {
      let q = clamp(pixel + vec2i(x, y), vec2i(0), last);
      let c = textureLoad(current_tex, q, 0).rgb;
      lowest = min(lowest, c);
      highest = max(highest, c);
      let depth = textureLoad(g_depth, q, 0);
      if (depth > nearest_depth) { // reversed depth: larger is nearer
        nearest_depth = depth;
        nearest_pixel = q;
      }
    }
  }

  // Where that surface point was on screen in the previous frame. The sky is treated as very far.
  let uv = (vec2f(nearest_pixel) + 0.5) / frame.resolution;
  let p = frame.inv_view_proj * vec4f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0, max(nearest_depth, 1e-7), 1.0);
  var previous = frame.prev_view_proj * vec4f(p.xyz / p.w + frame.camera_delta, 1.0);
  // What the player carries (marked with -2 in the G-buffer) moves with the view, not with the world.
  if (textureLoad(g_normal, nearest_pixel, 0).a < -1.5) {
    previous = held_prev * vec4f(p.xyz / p.w, 1.0);
  }
  let previous_uv = vec2f(previous.x, -previous.y) / previous.w * 0.5 + 0.5;
  // Motion excludes this frame's jitter, so a still camera reads history exactly at pixel centers.
  let motion = previous_uv - (uv - frame.jitter * vec2f(0.5, -0.5));
  let history_uv = pos.xy / frame.resolution + motion;

  let history = clamp(sample_history(history_uv), lowest, highest);
  let visible = previous.w > 0.0 && all(history_uv > vec2f(0.0)) && all(history_uv < vec2f(1.0));
  var keep = select(0.0, frame.history_weight, visible);
  // What moves by itself (animals, marked with -1) was somewhere else in the frame before:
  // little of the history is kept there, so it leaves no trail.
  let marker = textureLoad(g_normal, nearest_pixel, 0).a;
  if (marker < -0.5 && marker > -1.5) {
    keep *= MOVING_HISTORY;
  }

  // Blend in a compressed range, so very bright pixels (sun, glitter) do not flicker.
  let w_current = (1.0 - keep) / (1.0 + luminance(center));
  let w_history = keep / (1.0 + luminance(history));
  return vec4f((center * w_current + history * w_history) / (w_current + w_history), 1.0);
}
