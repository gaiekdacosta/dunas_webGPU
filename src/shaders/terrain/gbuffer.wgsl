// Terrain into the G-buffer. Requires clipmap.wgsl, atmosphere.wgsl, the detail noise
// helper, pool.wgsl and sand.wgsl to be prepended.

@group(0) @binding(3) var normal_tex: texture_2d_array<f32>;
@group(0) @binding(4) var normal_sampler: sampler;
@group(0) @binding(5) var detail_tex: texture_2d<f32>;
@group(0) @binding(6) var detail_sampler: sampler;
@group(0) @binding(7) var<storage, read> scene_light: SceneLight;
@group(0) @binding(8) var footprint_tex: texture_2d<f32>;
@group(0) @binding(9) var footprint_sampler: sampler;

// Wet sand reflects about half as much as dry sand, and more like a smooth surface.
const WET_DARKENING = 0.5;
const WET_ROUGHNESS = 0.35;

struct VsOut {
  @builtin(position) position: vec4f,
  @location(0) world: vec3f,
  @location(1) @interpolate(flat) level: u32,
  @location(2) wind_distance: f32, // distance along the wind, relative to the camera
}

@vertex
fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) level: u32) -> VsOut {
  var out: VsOut;
  out.world = clipmap_vertex(vi, level);
  out.position = frame.view_proj * vec4f(out.world - frame.camera_pos, 1.0);
  out.level = level;
  out.wind_distance = dot(out.world.xz - frame.camera_pos.xz, frame.wind);
  return out;
}

fn sample_normal(xz: vec2f, level: u32) -> vec2f {
  let uv = (xz / levels[level].texel + 0.5) / f32(TEX_SIZE);
  return textureSampleLevel(normal_tex, normal_sampler, uv, level, 0.0).xy;
}

struct GBuffer {
  @location(0) albedo: vec4f, // rgb albedo, a roughness
  @location(1) normal: vec4f, // xyz world-space normal; a: 0.02..1 = key light let through by the ripples (0 and below mark what is not sand)
}

@fragment
fn fs(in: VsOut) -> GBuffer {
  let xz = in.world.xz;
  // Each ripple scale fades out before it gets thinner than a pixel, so it never shimmers.
  let pixel_span = fwidth(in.wind_distance);
  let ripple_fade = 1.0 - smoothstep(0.1, 0.28, pixel_span / RIPPLE_WAVELENGTH);
  let wave_fade = 1.0 - smoothstep(0.1, 0.28, pixel_span / WAVE_WAVELENGTH);
  let grain_fade = 1.0 - smoothstep(0.1, 0.28, pixel_span / GRAIN_PATCH);
  let flow_fade = 1.0 - smoothstep(0.1, 0.28, pixel_span / FLOW_WIDTH);

  var out: GBuffer;
  if (in.level > 0u && covered_by_finer(xz, in.level)) {
    discard;
    return out; // skip the material work for pixels the finer level draws
  }
  // The ground ends in a circle just short of the draw distance. By then the dust has hidden
  // it and the lighting pass has let it give way to the sky, so the end never shows.
  if (distance(in.world, frame.camera_pos) > 0.99 * DRAW_DISTANCE) {
    discard;
    return out;
  }

  var n_xz = sample_normal(xz, in.level);
  let morph = morph_at(xz, in.level);
  if (morph > 0.0) {
    n_xz = mix(n_xz, sample_normal(xz, in.level + 1u), morph);
  }
  let normal = normalize(vec3f(n_xz.x, sqrt(max(1.0 - dot(n_xz, n_xz), 0.0)), n_xz.y));

  // The ripple relief tilts the normal as if it had displaced the height field.
  let sand = sand_surface(in.world, normal, ripple_fade, wave_fade, grain_fade, flow_fade);
  let detail = normalize(vec3f(normal.x / normal.y - sand.gradient.x, 1.0, normal.z / normal.y - sand.gradient.y));

  // Around the pool of an oasis the sand is soaked: darker and smoother the closer to the
  // water line, and all of it under the water.
  let wet = 1.0 - smoothstep(0.03, 0.5, -pool_depth(in.world));
  out.albedo = vec4f(sand.albedo * (1.0 - WET_DARKENING * wet), mix(sand.roughness, WET_ROUGHNESS, wet));
  out.normal = vec4f(detail, 0.02 + 0.98 * sand.visibility);
  return out;
}
