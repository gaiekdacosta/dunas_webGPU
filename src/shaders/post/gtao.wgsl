// Ground-truth ambient occlusion (Jimenez et al. 2016): for a few screen-space
// slices through each pixel, finds the horizon on both sides and integrates the
// cosine-weighted visible arc. Works in camera-relative world space.

@group(0) @binding(0) var<uniform> frame: Frame;
@group(0) @binding(1) var g_normal: texture_2d<f32>;
@group(0) @binding(2) var g_depth: texture_depth_2d;

const PI = 3.14159265;
const HALF_PI = 1.57079633;
// World radius occluders are searched in, in meters.
const RADIUS = 2.0;
const MAX_RADIUS_PIXELS = 96.0;
const SLICES = 3;
const STEPS = 4;

// xyz: camera-relative position of a pixel; w: 0 where there is only sky.
fn position_at(pixel: vec2i) -> vec4f {
  let depth = textureLoad(g_depth, pixel, 0);
  if (depth == 0.0) {
    return vec4f(0.0);
  }
  let uv = (vec2f(pixel) + 0.5) / frame.resolution;
  let p = frame.inv_view_proj * vec4f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0, depth, 1.0);
  return vec4f(p.xyz / p.w, 1.0);
}

@fragment
fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let pixel = vec2i(pos.xy);
  let center = position_at(pixel);
  if (center.w == 0.0) {
    return vec4f(1.0);
  }
  let p = center.xyz;
  let v = -normalize(p);
  let n = textureLoad(g_normal, pixel, 0).xyz;

  // Camera axes and field of view straight from the inverse view-projection.
  let right_scaled = (frame.inv_view_proj * vec4f(1.0, 0.0, 0.0, 0.0)).xyz;
  let up_scaled = (frame.inv_view_proj * vec4f(0.0, 1.0, 0.0, 0.0)).xyz;
  let right = normalize(right_scaled);
  let up = normalize(up_scaled);
  let view_depth = dot(p, cross(up, right));
  let radius_pixels = min(RADIUS * 0.5 * frame.resolution.y / (length(up_scaled) * view_depth), MAX_RADIUS_PIXELS);
  if (radius_pixels < 2.0) {
    return vec4f(1.0); // too far away for the radius to cover any pixel
  }

  // 4x4 interleaved noise, shifted every frame: the denoise pass averages one tile of it
  // and temporal anti-aliasing averages the frames.
  let noise_slice = fract(f32((((pixel.x + pixel.y) & 3) << 2u) + (pixel.x & 3)) / 16.0 + frame.frame_index * 0.61803399);
  let noise_step = fract(f32((pixel.y - pixel.x) & 3) / 4.0 + frame.frame_index * 0.75487766);
  let screen_max = vec2i(frame.resolution) - 1;

  var visibility = 0.0;
  for (var s = 0; s < SLICES; s++) {
    let phi = (f32(s) + noise_slice) / f32(SLICES) * PI;
    let omega = vec2f(cos(phi), -sin(phi)); // slice direction on screen (y down)
    let dir = right * cos(phi) + up * sin(phi); // the same direction in the world

    let ortho_dir = dir - dot(dir, v) * v;
    let axis = normalize(cross(ortho_dir, v));
    let proj_n = n - axis * dot(n, axis);
    let proj_len = length(proj_n);
    let cos_n = clamp(dot(proj_n, v) / proj_len, 0.0, 1.0);
    let gamma = sign(dot(ortho_dir, proj_n)) * acos(cos_n);

    // Highest horizon found on each side, starting at the tangent plane.
    let low = vec2f(cos(gamma + HALF_PI), cos(gamma - HALF_PI));
    var horizon = low;
    for (var j = 0; j < STEPS; j++) {
      let t = (f32(j) + noise_step) / f32(STEPS);
      let offset = omega * (1.0 + t * t * (radius_pixels - 1.0));
      for (var side = 0; side < 2; side++) {
        let sample_pixel = pixel + vec2i(round(offset * (1.0 - 2.0 * f32(side))));
        if (any(sample_pixel < vec2i(0)) || any(sample_pixel > screen_max)) {
          continue;
        }
        let sample = position_at(sample_pixel);
        if (sample.w == 0.0) {
          continue;
        }
        let h = sample.xyz - p;
        let dist = length(h);
        // Occluders fade out over the outer part of the radius.
        let weight = clamp((RADIUS - dist) / (RADIUS * 0.4), 0.0, 1.0);
        horizon[side] = max(horizon[side], mix(low[side], dot(h / dist, v), weight));
      }
    }

    let h0 = gamma + clamp(-acos(horizon.y) - gamma, -HALF_PI, HALF_PI);
    let h1 = gamma + clamp(acos(horizon.x) - gamma, -HALF_PI, HALF_PI);
    let arc0 = (cos_n + 2.0 * h0 * sin(gamma) - cos(2.0 * h0 - gamma)) / 4.0;
    let arc1 = (cos_n + 2.0 * h1 * sin(gamma) - cos(2.0 * h1 - gamma)) / 4.0;
    visibility += proj_len * (arc0 + arc1);
  }
  return vec4f(clamp(visibility / f32(SLICES), 0.0, 1.0));
}
