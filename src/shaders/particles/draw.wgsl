// Draws the wind-blown sand as a mist that hugs the ground: each puff is a soft, flat
// cloud stretched along the wind, lit by the key light and the sky, shaded by the dunes
// and dissolved where it meets the sand. Many of them overlap into drifting veils, and
// the billows of dust the gusts lift drift over them, larger and thinner.
// Requires the wind and CAMERA_NEAR constants, Frame, atmosphere.wgsl, noise.wgsl,
// blown-sand.wgsl and the detail noise helper to be prepended.

struct Particle {
  position: vec3f,
  life: f32,
  velocity: vec3f,
  shade: f32,
}

struct Shadows {
  matrices: array<mat4x4f, 4>,
  texel: vec4f,
  range: vec4f,
  caster_range: f32,
}

@group(0) @binding(0) var<uniform> frame: Frame;
@group(0) @binding(1) var<storage, read> particles: array<Particle>;
@group(0) @binding(2) var<storage, read> scene_light: SceneLight;
@group(0) @binding(3) var<uniform> shadows: Shadows;
@group(0) @binding(4) var shadow_map: texture_depth_2d_array;
@group(0) @binding(5) var shadow_sampler: sampler_comparison;
@group(0) @binding(6) var g_depth: texture_depth_2d;
@group(0) @binding(7) var detail_tex: texture_2d<f32>;
@group(0) @binding(8) var detail_sampler: sampler;

// Must match RANGE in simulate.wgsl: puffs fade out before they reach the edge of the simulation.
const RANGE = 56.0;
// How much one fresh puff hides of what is behind it, and the share kept under moonlight.
const OPACITY = 0.12;
const OPACITY_BY_MOON = 0.45;
// Half sizes of a fresh puff, in meters: along the wind, across it, and up.
const PUFF_SIZE = vec3f(0.55, 0.22, 0.09);
// Puffs spread as they travel: growth per second of age.
const SPREAD = 0.15;
// Puffs fade out as they come this close to the eye, so none fills the screen.
const NEAR_FADE = vec2f(0.8, 2.5);
// Distance over which a puff dissolves into the sand behind it, in meters.
const SOFTNESS = 0.2;
// One particle in this many is a billow of dust (simulate.wgsl). The same measures for it:
// a cloud the size of a person that spreads fast and is nearly transparent on its own.
const DUST_EVERY = 32u;
const DUST_OPACITY = 0.05;
const DUST_SIZE = vec3f(1.3, 0.8, 0.45);
const DUST_SPREAD = 0.35;
const DUST_NEAR_FADE = vec2f(2.0, 7.0);
const DUST_SOFTNESS = 0.6;

struct VsOut {
  @builtin(position) position: vec4f,
  @location(0) corner: vec2f,
  @location(1) color: vec3f,
  @location(2) alpha: f32,
  @location(3) wisp: vec2f, // where to read the noise that tears the puff into wisps
  @location(4) softness: f32, // distance over which it dissolves into what is behind it
}

// Is this point lit by the key light, or in the shade of a dune?
fn key_visibility(rel: vec3f) -> f32 {
  for (var i = 0u; i < 4u; i++) {
    let clip = shadows.matrices[i] * vec4f(rel, 1.0);
    if (max(abs(clip.x), abs(clip.y)) < 0.95 && clip.z > 0.0 && clip.z < 1.0) {
      let uv = vec2f(clip.x, -clip.y) * 0.5 + 0.5;
      return textureSampleCompareLevel(shadow_map, shadow_sampler, uv, i, clip.z - 0.15 / shadows.range[i]);
    }
  }
  return 1.0;
}

@vertex
fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) instance: u32) -> VsOut {
  let particle = particles[instance];
  var out: VsOut;
  if (particle.life <= 0.0) {
    out.position = vec4f(0.0, 0.0, 2.0, 1.0); // waiting for the wind: outside the view volume
    return out;
  }

  let corner = vec2f(f32(vi & 1u), f32(vi >> 1u)) * 2.0 - 1.0;
  let dust = instance % DUST_EVERY == 0u;
  let age = 2.0 + 4.0 * particle.shade - particle.life; // lifetimes are set from the shade in simulate.wgsl
  let spread = select(SPREAD, DUST_SPREAD, dust);
  let size = select(PUFF_SIZE, DUST_SIZE, dust) * (0.7 + 0.6 * particle.shade) * (1.0 + spread * age);

  // The puff is a flat ellipsoid lying on the sand. Draw the upright rectangle that bounds
  // it as seen from the camera: as wide as the ellipsoid looks from this side.
  let center = particle.position - frame.camera_pos + vec3f(0.0, size.z * 0.8, 0.0);
  let dist = length(center);
  let view = center / dist;
  let side = normalize(vec3f(view.z, 0.0, -view.x) + vec3f(1e-5, 0.0, 0.0));
  let heading = normalize(particle.velocity.xz + vec2f(1e-4));
  let along = dot(side.xz, heading);
  let half_width = sqrt(size.x * size.x * along * along + size.y * size.y * (1.0 - along * along));
  let rel = center + side * (corner.x * half_width) + vec3f(0.0, corner.y * size.z, 0.0);
  out.position = frame.view_proj * vec4f(rel, 1.0);
  out.corner = corner;

  // Noise that drifts with the wind tears each puff into wisps, larger ones for the dust,
  // which travels at the speed of the air.
  let world = frame.camera_pos.xz + rel.xz;
  let wind = frame.wind;
  let pace = WIND_SPEED * select(0.5, 0.9, dust);
  out.wisp = vec2f(dot(world, vec2f(-wind.y, wind.x)) / 0.35, (dot(world, wind) - frame.time * pace) / 1.6 + rel.y * 2.0) / select(1.0, 4.0, dust);
  out.softness = select(SOFTNESS, DUST_SOFTNESS, dust);

  // Dust lights up when seen against the light, and catches the sky from every side.
  let scatter = dust_glow(view, scene_light.key_dir);
  var sky = vec3f(0.0);
  let up = sh_basis(vec3f(0.0, 1.0, 0.0));
  for (var k = 0; k < 9; k++) {
    sky += scene_light.ambient_sh[k].rgb * up[k];
  }
  let light = scene_light.key_color * key_visibility(center) * scatter + max(sky, vec3f(0.0));
  out.color = DUST_ALBEDO / PI * light * scene_light.exposure;

  let from_camera = abs(center.xz);
  let edge = 1.0 - smoothstep(0.75 * RANGE, RANGE, max(from_camera.x, from_camera.y));
  let near_fade = select(NEAR_FADE, DUST_NEAR_FADE, dust);
  let near = smoothstep(near_fade.x, near_fade.y, dist);
  let born = min(age / 0.4, 1.0) * min(particle.life / 0.6, 1.0);
  let thinning = 1.0 / (1.0 + spread * age); // the same sand over a larger puff
  let dimming = mix(1.0, OPACITY_BY_MOON, scene_light.by_moon);
  out.alpha = select(OPACITY, DUST_OPACITY, dust) * dimming * (0.6 + 0.4 * particle.shade) * edge * near * born * thinning;
  return out;
}

@fragment
fn fs(in: VsOut) -> @location(0) vec4f {
  // Dense in the middle, gone at the rim.
  let falloff = max(1.0 - dot(in.corner, in.corner), 0.0);
  let wisps = smoothstep(-0.45, 0.5, detail_noise(detail_tex, detail_sampler, in.wisp).r);
  // Drawn at half resolution: the scene depth is read at one pixel of each 2x2 block
  // (composite.wgsl reads the same one). Reversed infinite depth: view distance = near / depth.
  let scene = textureLoad(g_depth, min(vec2i(in.position.xy * 2.0), vec2i(textureDimensions(g_depth)) - 1), 0);
  let gap = CAMERA_NEAR / max(scene, 1e-7) - CAMERA_NEAR / in.position.z;
  let alpha = in.alpha * falloff * falloff * wisps * clamp(gap / in.softness, 0.0, 1.0);
  return vec4f(in.color * alpha, alpha); // premultiplied
}
