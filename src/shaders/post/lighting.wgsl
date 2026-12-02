// Deferred lighting: sun and sky ambient over the G-buffer, the water of the oasis pools,
// the sand blowing over far ground, the air and the dust in it between the eye and
// everything (read from the volume of sky/air.wgsl), and the sky itself, with its clouds
// (sky/clouds.wgsl), where there is no geometry.

@group(0) @binding(0) var<uniform> frame: Frame;
@group(0) @binding(1) var g_albedo: texture_2d<f32>;
@group(0) @binding(2) var g_normal: texture_2d<f32>;
@group(0) @binding(3) var g_depth: texture_depth_2d;
@group(0) @binding(4) var transmittance_lut: texture_2d<f32>;
@group(0) @binding(6) var skyview_lut: texture_2d<f32>;
@group(0) @binding(7) var lut_sampler: sampler;
@group(0) @binding(8) var sky_sampler: sampler;
@group(0) @binding(9) var<storage, read> scene_light: SceneLight;
@group(0) @binding(10) var shadow_map: texture_depth_2d_array;
@group(0) @binding(11) var shadow_sampler: sampler_comparison;
@group(0) @binding(12) var<uniform> shadows: Shadows;
@group(0) @binding(13) var ao_tex: texture_2d<f32>;
@group(0) @binding(14) var moon_lut: texture_2d<f32>;
@group(0) @binding(15) var history_tex: texture_2d<f32>; // the frame before this one, as shown
@group(0) @binding(16) var detail_tex: texture_2d<f32>;
@group(0) @binding(17) var detail_sampler: sampler;
@group(0) @binding(18) var air_scatter: texture_3d<f32>; // light the air sends to the eye from here to each point in view
@group(0) @binding(19) var air_through: texture_3d<f32>; // and the share of what lies beyond that it lets through
@group(0) @binding(20) var cloud_tex: texture_2d<f32>; // the clouds at half resolution (fs_clouds): light and cover; 1x1 when not used

const CASCADES = 4u;

struct Shadows {
  matrices: array<mat4x4f, CASCADES>, // camera-relative world -> shadow clip
  texel: vec4f,                       // world size of a shadow texel, per cascade
  range: vec4f,                       // world distance covered by depth 0..1, per cascade
  caster_range: f32,                  // depth range reserved for casters between the slice and the sun
}

const SUN_ANGULAR_RADIUS = 0.00465;
// Far below the physical value so the HDR buffer stays finite and bloom stays stable.
const SUN_DISC_RADIANCE = 2000.0;
// Quartz grains: reflectance at normal incidence.
const SAND_F0 = 0.04;
// The same for the water of a pool.
const WATER_F0 = 0.02;
// Light lost per meter of water, per color, and what a deep body of it scatters back:
// a still desert pool, clear in the shallows and green where the bottom drops away.
const WATER_EXTINCTION = vec3f(0.5, 0.24, 0.32);
const WATER_TINT = vec3f(0.01, 0.04, 0.032);
// Ripples raised by the breeze: their steepness in a gust, and the share of it left in the
// glassy patches between gusts.
const WATER_RIPPLE = 0.035;
const WATER_CALM = 0.12;
// How far ripples bend the view of the bottom. More than in real water, whose ripples are
// steeper than these.
const WATER_REFRACTION = 2.0;
// How much brighter the bottom gets where ripples focus the light.
const WATER_CAUSTICS = 1.6;
// Depth over which the film of water at the shore starts to mirror, in meters.
const WATER_FILM = 0.03;
// Roughness of the glint of the key light: with the ripples in sight, and too far to tell apart.
const WATER_GLINT_ROUGHNESS = vec2f(0.1, 0.18);
// Share of the moon's glint kept: its light is boosted far beyond what its disc gives off,
// and at full strength the glint would cover the water in white patches.
const GLINT_BY_MOON = 0.002;
// Rings from a step in the water: speed in m/s, seconds they last, wavelength in meters
// and steepness.
const RING_SPEED = 0.55;
const RING_LIFE = 7.0;
const RING_WAVELENGTH = 0.32;
const RING_SLOPE = 0.16;
// Mirror images found on screen: steps along the mirrored ray, how far it is followed, in
// meters, and steps closing in on what it meets.
const MIRROR_STEPS = 32u;
const MIRROR_REACH = 400.0;
const MIRROR_REFINE = 5u;
// The veil of sand blowing over the ground: how much of it a full ribbon hides seen from
// straight above, the most it ever hides, the distances over which it fades into the dust
// in the air, and the share kept under moonlight.
const VEIL_DEPTH = 0.014;
const VEIL_MAX = 0.6;
const VEIL_REACH = vec2f(250.0, 600.0);
const VEIL_BY_MOON = 0.45;
// Grain glitter: how far facets tilt from the surface, how narrow each flash is and how bright.
const GLITTER_SPREAD = 1.2;
const GLITTER_SHARPNESS = 1000.0;
const GLITTER_INTENSITY = 22.0;
// Share of the glitter kept under moonlight: at night exposure it would read as noise.
const GLITTER_BY_MOON = 0.2;
// Where the ground gives way to the sky before it stops being drawn, as shares of the draw distance.
const GROUND_LEAVES = vec2f(0.8, 0.97);
// The moon is drawn at twice its real size, as photographs and memory tend to show it.
const MOON_ANGULAR_RADIUS = 0.009;
const MOON_RADIANCE = 0.05;
// How bright the brightest stars are.
const STAR_BRIGHTNESS = 0.6;

fn hash3(p: vec3f) -> f32 {
  return fract(sin(dot(p, vec3f(127.1, 311.7, 74.7))) * 43758.5453);
}

// Procedural stars: one candidate per cell of a grid wrapped around the view sphere.
// As in the real sky most are faint and a few are bright, and they twinkle more near
// the horizon, where their light crosses more air.
fn stars(dir: vec3f, density: f32) -> vec3f {
  let p = dir * density;
  let cell = floor(p);
  let h = hash3(cell);
  if (h < 0.88) {
    return vec3f(0.0);
  }
  let offset = vec3f(hash3(cell + 1.7), hash3(cell + 5.3), hash3(cell + 9.1)) - 0.5;
  let glow = smoothstep(0.18, 0.0, length(p - (cell + 0.5 + offset * 0.6)));
  let magnitude = pow((h - 0.88) / 0.12, 4.0);
  let unsteady = 1.0 - clamp(dir.y * 3.0, 0.0, 1.0);
  let twinkle = 1.0 + 0.35 * unsteady * sin(frame.time * (4.0 + 6.0 * hash3(cell + 7.7)) + h * 100.0);
  let tint = mix(vec3f(1.0, 0.78, 0.6), vec3f(0.7, 0.82, 1.0), hash3(cell + 3.1));
  return tint * glow * glow * (0.03 + magnitude) * twinkle * STAR_BRIGHTNESS;
}

// The night sky beyond the atmosphere: a layer of bright stars over a denser, fainter one.
fn night_sky(dir: vec3f) -> vec3f {
  return stars(dir, 150.0) + stars(dir, 360.0) * 0.4;
}

// The disc of the moon: a lit sphere with darker seas.
fn moon_radiance(dir: vec3f, sun: vec3f) -> vec3f {
  let moon = moon_direction(sun);
  let cos_angle = dot(dir, moon);
  if (cos_angle < cos(MOON_ANGULAR_RADIUS)) {
    return vec3f(0.0);
  }
  // Point of the lunar sphere seen in this direction, in disc coordinates.
  let tangent = normalize(cross(moon, vec3f(0.0, 1.0, 0.0)));
  let bitangent = cross(tangent, moon);
  let offset = (dir - moon * cos_angle) / sin(MOON_ANGULAR_RADIUS);
  let disc = vec2f(dot(offset, tangent), dot(offset, bitangent));
  let facing = sqrt(max(1.0 - dot(disc, disc), 0.0));
  let normal = tangent * disc.x + bitangent * disc.y - moon * facing;
  // Lunar dust scatters back towards the light: almost no darkening towards the limb.
  let lit = pow(max(dot(normal, sun), 0.0), 0.35);
  let seas = 0.72 + 0.28 * smoothstep(-0.3, 0.4, gnoise(disc * 2.3 + 3.0, 4242u));
  return vec3f(0.95, 0.93, 0.88) * MOON_RADIANCE * seas * lit;
}

// Irradiance from the sky and the sand around on a surface facing `n`.
fn sky_irradiance(n: vec3f) -> vec3f {
  let basis = sh_basis(n);
  var irradiance = vec3f(0.0);
  for (var k = 0; k < 9; k++) {
    irradiance += scene_light.ambient_sh[k].rgb * basis[k];
  }
  return max(irradiance, vec3f(0.0));
}

// Ambient occlusion brightened by the light that bounces inside the occluded
// region, which depends on the albedo (Jimenez et al. 2016).
fn multi_bounce(ao: f32, albedo: vec3f) -> vec3f {
  let a = 2.0404 * albedo - 0.3324;
  let b = -4.7951 * albedo + 0.6417;
  let c = 2.7552 * albedo + 0.6903;
  return max(vec3f(ao), ((ao * a + b) * ao + c) * ao);
}

// Camera-relative position of a pixel; w is 0 for sky and outside the screen.
fn position_at(pixel: vec2i) -> vec4f {
  if (any(pixel < vec2i(0)) || any(pixel >= vec2i(frame.resolution))) {
    return vec4f(0.0);
  }
  let depth = textureLoad(g_depth, pixel, 0);
  if (depth == 0.0) {
    return vec4f(0.0);
  }
  let uv = (vec2f(pixel) + 0.5) / frame.resolution;
  let p = frame.inv_view_proj * vec4f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0, depth, 1.0);
  return vec4f(p.xyz / p.w, 1.0);
}

// position_at() for a neighbor of the pixel being shaded, from `at_zero`: that neighbor
// unprojected at depth 0. Only the depth term is left to add, not the whole matrix.
fn neighbor_at(pixel: vec2i, at_zero: vec4f) -> vec4f {
  if (any(pixel < vec2i(0)) || any(pixel >= vec2i(frame.resolution))) {
    return vec4f(0.0);
  }
  let depth = textureLoad(g_depth, pixel, 0);
  if (depth == 0.0) {
    return vec4f(0.0);
  }
  let p = at_zero + frame.inv_view_proj[2] * depth;
  return vec4f(p.xyz / p.w, 1.0);
}

// Normal of the real geometry, without material detail, from the depth buffer.
// On each axis it uses the neighbor nearest in space, so it does not cross silhouettes.
fn geometric_normal(pixel: vec2i, p: vec3f) -> vec3f {
  let m = frame.inv_view_proj;
  let uv = (vec2f(pixel) + 0.5) / frame.resolution;
  let at_zero = m[0] * (uv.x * 2.0 - 1.0) + m[1] * (1.0 - uv.y * 2.0) + m[3];
  let step_x = m[0] * (2.0 / frame.resolution.x);
  let step_y = m[1] * (2.0 / frame.resolution.y); // screen y runs down, clip y up
  let left = neighbor_at(pixel - vec2i(1, 0), at_zero - step_x);
  let right = neighbor_at(pixel + vec2i(1, 0), at_zero + step_x);
  let up = neighbor_at(pixel - vec2i(0, 1), at_zero + step_y);
  let down = neighbor_at(pixel + vec2i(0, 1), at_zero - step_y);
  let to_left = p - left.xyz;
  let to_right = right.xyz - p;
  let to_up = p - up.xyz;
  let to_down = down.xyz - p;
  let dx = select(to_right, to_left, right.w == 0.0 || (left.w > 0.0 && dot(to_left, to_left) < dot(to_right, to_right)));
  let dy = select(to_down, to_up, down.w == 0.0 || (up.w > 0.0 && dot(to_up, to_up) < dot(to_down, to_down)));
  return normalize(cross(dy, dx));
}

// Sparse mirror-like grains. Each cell of a world-space grid holds one facet with
// a random tilt, which flashes when it lines up with the half vector. The grid
// follows the pixel size in octaves, so flashes stay anchored to the ground.
fn glitter(world_xz: vec2f, pixel_size: f32, n: vec3f, v: vec3f, l: vec3f) -> f32 {
  let h = normalize(v + l);
  let level = log2(max(pixel_size, 0.002));
  let octave = floor(level);
  var flash = 0.0;
  for (var i = 0; i < 2; i++) {
    let cell = vec2i(floor(world_xz / exp2(octave + f32(i))));
    let seed = u32(i32(octave) + i + 64) * 2u;
    let tilt = vec2f(hash01(cell, seed), hash01(cell, seed + 1u)) * 2.0 - 1.0;
    let facet = normalize(n + vec3f(tilt.x, 0.0, tilt.y) * GLITTER_SPREAD);
    let weight = select(fract(level), 1.0 - fract(level), i == 0);
    flash += weight * pow(max(dot(facet, h), 0.0), GLITTER_SHARPNESS);
  }
  return flash * fresnel_schlick(SAND_F0, max(dot(v, h), 0.0)) * GLITTER_INTENSITY;
}

// Tangent of the sun's angular radius: sets how fast a shadow softens with distance.
const SUN_TAN_RADIUS = 0.00465;
// The filter turns every frame and TAA averages it: half of 8 + 16 taps looks the same and saves ~0.3 ms at 1080p.
const BLOCKER_TAPS = 4u;
const FILTER_TAPS = 8u;
// Widest penumbra the filter can resolve, in shadow texels (as a radius).
const MAX_PENUMBRA = 24.0;
// Narrowest filter: hides the texel staircase of crest silhouettes under a low sun.
const MIN_PENUMBRA = 2.0;
// Usable part of a cascade (in clip units): leaves room for the widest kernel inside the map.
const CASCADE_EDGE = 0.95;

// Point i of a Vogel spiral that fills the unit disc evenly.
fn vogel_disc(i: u32, count: u32, rotation: f32) -> vec2f {
  let angle = f32(i) * 2.39996323 + rotation;
  return sqrt((f32(i) + 0.5) / f32(count)) * vec2f(cos(angle), sin(angle));
}

fn interleaved_gradient_noise(pixel: vec2f) -> f32 {
  return fract(52.9829189 * fract(dot(pixel, vec2f(0.06711056, 0.00583715))));
}

// Percentage-closer soft shadows: the penumbra grows with the distance between
// the blocker and the receiver, as it does under the real sun disc.
// `slope` is the receiver's depth change per unit of shadow uv, so wide kernels
// compare against the receiver plane instead of a single depth.
fn cascade_visibility(cascade: u32, uv: vec2f, depth: f32, slope: vec2f, rotation: f32) -> f32 {
  let size = f32(textureDimensions(shadow_map).x);

  var blockers = 0.0;
  var blocker_depth = 0.0;
  for (var k = 0u; k < BLOCKER_TAPS; k++) {
    let offset = vogel_disc(k, BLOCKER_TAPS, rotation) * (MAX_PENUMBRA / size);
    let texel = clamp(vec2i((uv + offset) * size), vec2i(0), vec2i(i32(size) - 1));
    let stored = textureLoad(shadow_map, texel, cascade, 0);
    if (stored < depth + dot(slope, offset)) {
      blockers += 1.0;
      blocker_depth += stored;
    }
  }
  if (blockers == 0.0) {
    return 1.0;
  }
  if (blockers == f32(BLOCKER_TAPS)) {
    return 0.0;
  }

  let gap = (depth - blocker_depth / blockers) * shadows.range[cascade];
  let radius = clamp(gap * SUN_TAN_RADIUS / shadows.texel[cascade], MIN_PENUMBRA, MAX_PENUMBRA) / size;
  var lit = 0.0;
  for (var k = 0u; k < FILTER_TAPS; k++) {
    let offset = vogel_disc(k, FILTER_TAPS, rotation) * radius;
    lit += textureSampleCompareLevel(shadow_map, shadow_sampler, uv + offset, cascade, depth + dot(slope, offset));
  }
  return lit / f32(FILTER_TAPS);
}

// Fraction of the sun disc visible from a surface point (camera-relative position).
fn sun_visibility(rel: vec3f, n: vec3f, sun: vec3f, pixel: vec2f) -> f32 {
  // The pattern changes every frame, so temporal anti-aliasing averages the noise away.
  let rotation = interleaved_gradient_noise(pixel + 5.588238 * frame.frame_index) * 2.0 * PI;
  let n_dot_l = max(dot(n, sun), 0.05);
  var visible = 0.0;
  var remaining = 1.0;
  for (var i = 0u; i < CASCADES; i++) {
    // Small offset along the normal and towards the sun, scaled by the texel size, against acne.
    let texel = shadows.texel[i];
    let matrix = shadows.matrices[i];
    let clip = matrix * vec4f(rel + n * texel + sun * (texel * 1.5), 1.0);
    // Distance from the center of the cascade's sphere, per axis, in radii.
    let half_size = texel * f32(textureDimensions(shadow_map).x) * 0.5;
    let depth_edge = abs(clip.z * shadows.range[i] - shadows.caster_range - half_size) / half_size;
    let edge = max(max(abs(clip.x), abs(clip.y)), depth_edge);
    if (edge >= CASCADE_EDGE) {
      continue;
    }

    // Depth gradient of the receiver plane in shadow uv (uv = clip.xy * (0.5, -0.5) + 0.5).
    let axis_x = normalize(vec3f(matrix[0].x, matrix[1].x, matrix[2].x));
    let axis_y = normalize(vec3f(matrix[0].y, matrix[1].y, matrix[2].y));
    let slope = vec2f(dot(n, axis_x), -dot(n, axis_y)) * (2.0 * half_size / (n_dot_l * shadows.range[i]));

    // Cross-fade into the next cascade near the border.
    let weight = remaining * (1.0 - smoothstep(CASCADE_EDGE - 0.15, CASCADE_EDGE, edge));
    visible += weight * cascade_visibility(i, vec2f(clip.x, -clip.y) * 0.5 + 0.5, clip.z, slope, rotation);
    remaining -= weight;
    if (remaining < 0.001) {
      break;
    }
  }
  return visible + remaining; // unshadowed beyond the last cascade
}

// The glow of the air in a direction, all the way out: lit by the sun and, at night, by the moon.
fn air_glow(dir: vec3f) -> vec3f {
  let uv = skyview_uv(dir);
  return textureSampleLevel(skyview_lut, sky_sampler, uv, 0.0).rgb * SUN_ILLUMINANCE
    + textureSampleLevel(moon_lut, sky_sampler, uv, 0.0).rgb * MOON_LIGHT;
}

// The air between the eye and a point `dist` meters away, seen at `uv` of the picture: read
// from the volume of the air pass (sky/air.wgsl), whose texel k along the view holds the
// air up to the end of slice k.
fn air_between(uv: vec2f, dist: f32) -> Scatter {
  let at = vec3f(uv, (sqrt(min(dist / AIR_REACH, 1.0)) * AIR_SLICES - 0.5) / AIR_SLICES);
  // Closer than the end of the first slice there is less air than that texel holds.
  let share = min(dist / air_slice_end(1.0), 1.0);
  var air: Scatter;
  air.radiance = textureSampleLevel(air_scatter, lut_sampler, at, 0.0).rgb * share;
  air.transmittance = mix(vec3f(1.0), textureSampleLevel(air_through, lut_sampler, at, 0.0).rgb, share);
  return air;
}

// `discs`: share of the sun and moon discs in view (1 looking at the sky itself).
// `cloud`: the clouds in that direction (clouds() in sky/clouds.wgsl).
fn sky_radiance(dir: vec3f, sun: vec3f, r: f32, discs: f32, cloud: Clouds) -> vec3f {
  let sky = air_glow(dir);
  let view_t = sample_lut(transmittance_lut, lut_sampler, r, dir.y);

  // Sun disc with limb darkening.
  var beyond = vec3f(0.0); // what shines from outside the atmosphere
  let edge = 1.0 - cos(SUN_ANGULAR_RADIUS);
  let from_center = (1.0 - dot(dir, sun)) / edge; // squared angular distance, 0..1 inside the disc
  if (from_center < 1.0) {
    beyond = vec3f(discs * SUN_DISC_RADIANCE * (1.0 - 0.6 * (1.0 - sqrt(1.0 - from_center))));
  }
  let night = 1.0 - smoothstep(-0.14, -0.02, sun.y);
  if (night > 0.0) { // the same for every pixel: the stars cost nothing by day
    beyond += night_sky(dir) * night;
  }
  beyond += moon_radiance(dir, sun) * discs;

  // The clouds stand in the air: they hide what is behind them, and of the air's own glow
  // only the part between them and the eye is left in front.
  if (cloud.cover <= 0.0) {
    return sky + beyond * view_t;
  }
  let r_cloud = R_GROUND + CLOUD_BASE;
  let mu_cloud = sqrt(max(1.0 - (r / r_cloud) * (r / r_cloud) * (1.0 - dir.y * dir.y), 0.0));
  let to_cloud = min(view_t / max(sample_lut(transmittance_lut, lut_sampler, r_cloud, mu_cloud), vec3f(1e-4)), vec3f(1.0));
  let in_front = clamp((1.0 - to_cloud) / max(vec3f(1.0) - view_t, vec3f(1e-3)), vec3f(0.0), vec3f(1.0));
  return (sky + beyond * view_t) * (1.0 - cloud.cover) + cloud.light * to_cloud + sky * in_front * cloud.cover;
}

// World size of a pixel at a distance from the camera.
fn pixel_size(dist: f32) -> f32 {
  return dist * 2.0 * length((frame.inv_view_proj * vec4f(0.0, 1.0, 0.0, 0.0)).xyz) / frame.resolution.y;
}

// Light leaving a point of the G-buffer towards the eye.
struct Lit {
  direct: vec3f,  // key light it reflects
  ambient: vec3f, // sky light it reflects
  shade: f32,     // share of the key light that reaches it: 0 in shadow or facing away
  skim: f32,      // cosine between the view and the real surface: small where the eye skims it
  sand: bool,
}

// `p`: the point, relative to the camera. `screen`: the pixel being shaded, for the shadow
// noise. `sparkle`: whether single grains may flash (they do not under water).
fn lit_surface(px: vec2i, p: vec3f, screen: vec2f, sparkle: bool) -> Lit {
  let dist = length(p);
  let v = -p / dist;
  let surface = textureLoad(g_albedo, px, 0);
  let albedo = surface.rgb;
  let roughness = surface.a;
  let shading = textureLoad(g_normal, px, 0);
  let n = shading.xyz;
  let light_dir = scene_light.key_dir;
  let light = scene_light.key_color;
  // The real surface, without the ripple detail.
  let face = geometric_normal(px, p);

  // Bare metal (the relics, the brass of the compass; marked -0.25, or -3 in the player's
  // hand) has no color of its own: its albedo is the color of what it mirrors.
  let metal = shading.a < -2.5 || (shading.a < -0.15 && shading.a > -0.35);

  var lit: Lit;
  lit.sand = shading.a > 0.0;
  lit.skim = max(dot(face, v), 0.0);
  lit.direct = vec3f(0.0);
  lit.shade = 0.0;
  let n_dot_l = max(dot(n, light_dir), 0.0);
  if (n_dot_l > 0.0) {
    // Shadows are biased with the real surface. A cloud between the point and the light dims it too.
    lit.shade = sun_visibility(p, face, light_dir, screen) * cloud_shadow(frame.camera_pos + p, light_dir);
    let diffuse = albedo * oren_nayar(n_dot_l, max(dot(n, v), 1e-3), dot(light_dir, v), roughness);
    let specular = ggx_specular(n, v, light_dir, roughness, select(SAND_F0, 1.0, metal));
    // Sand also carries how much of the light the ripples around the point let through.
    let relief = select(1.0, clamp((shading.a - 0.02) / 0.98, 0.0, 1.0), lit.sand);
    lit.direct = light * lit.shade * relief * n_dot_l * select(diffuse + specular, albedo * specular, metal);
    if (lit.sand && sparkle) {
      let amount = relief * select(1.0, GLITTER_BY_MOON, scene_light.by_moon > 0.5);
      lit.direct += light * lit.shade * amount * glitter(frame.camera_pos.xz + p.xz, pixel_size(dist), n, v, light_dir);
    }
  }
  // Metal shows the part of the sky and of the ground its surface mirrors, not the one it faces.
  lit.ambient = albedo / PI * sky_irradiance(select(n, reflect(-v, n), metal)) * multi_bounce(textureLoad(ao_tex, px, 0).r, albedo);
  return lit;
}

// Sand blown along the ground beyond the reach of the particles (particles/draw.wgsl): from
// afar it is a bright veil a hand high, thicker the more the eye skims the surface, so it
// gathers on far ground and along the crests, and it comes and goes with the gusts.
// Returns the share of the ground it hides at a point (world xz).
fn sand_veil(xz: vec2f, dist: f32, skim: f32) -> f32 {
  let grazing = max(skim, 0.01);
  // Ribbons thinner than a pixel melt into their average, so they never shimmer.
  let sharp = 1.0 - smoothstep(0.5, 2.5, pixel_size(dist) / grazing / RIBBON_WIDTH);
  var moving = RIBBON_MEAN;
  if (sharp > 0.0) {
    moving = mix(RIBBON_MEAN, ribbons_at(xz), sharp);
  }
  moving *= mix(LULL, 1.0, gust_at(xz));
  let hidden = min(1.0 - exp(-VEIL_DEPTH * moving / grazing), VEIL_MAX);
  return hidden * (1.0 - smoothstep(VEIL_REACH.x, VEIL_REACH.y, dist)) * mix(1.0, VEIL_BY_MOON, scene_light.by_moon);
}

// The surface of a pool at a point (world xz) seen from `away` meters: xy = its slope,
// z = how ruffled the water is there, from WATER_CALM to 1.
fn water_ripples(xz: vec2f, away: f32) -> vec3f {
  let wind = frame.wind;
  let across = vec2f(-wind.y, wind.x);
  // Cat's paws: patches ruffled by the gusts drift over the pool, with glassy water between them.
  let paws = detail_noise(detail_tex, detail_sampler, xz * 0.07 - wind * (frame.time * 0.09)).a;
  let ruffled = mix(WATER_CALM, 1.0, smoothstep(-0.3, 0.3, paws) * mix(0.4, 1.0, gust_at(xz)));
  // Short crests lying across the wind and running with it, at two scales.
  let q = vec2f(dot(xz, wind), dot(xz, across));
  let wide = detail_noise(detail_tex, detail_sampler, q * vec2f(1.5, 0.65) - vec2f(frame.time * 0.4, 0.0)).gb;
  let thin = detail_noise(detail_tex, detail_sampler, q * vec2f(5.3, 2.4) - vec2f(frame.time * 1.1, frame.time * 0.15) + 11.0).gb;
  // The thin ones cannot be told apart from afar.
  let resolved = 1.0 - smoothstep(10.0, 40.0, away);
  let tilt = wide * vec2f(1.0, 0.43) + thin * vec2f(1.0, 0.45) * (0.6 * resolved);
  return vec3f((wind * tilt.x + across * tilt.y) * (WATER_RIPPLE * ruffled), ruffled);
}

// How much brighter the bottom of a pool is at a point (world xz) than under at_zero water:
// ripples focus the light into a net of bright lines, sharpest a hand or two down.
fn caustics(xz: vec2f, depth: f32, ruffled: f32) -> f32 {
  let wind = frame.wind;
  let q = vec2f(dot(xz, wind), dot(xz, vec2f(-wind.y, wind.x)));
  let wide = detail_noise(detail_tex, detail_sampler, q * vec2f(1.5, 0.65) - vec2f(frame.time * 0.4, 0.0)).r;
  let thin = detail_noise(detail_tex, detail_sampler, q * vec2f(5.3, 2.4) - vec2f(frame.time * 1.1, frame.time * 0.15) + 11.0).r;
  let lines = pow(max(1.0 - 1.5 * abs(wide + 0.6 * thin), 0.0), 4.0);
  let sharp = smoothstep(0.02, 0.3, depth) * exp(-0.9 * depth) * ruffled;
  return 1.0 + WATER_CAUSTICS * (lines - 0.2) * sharp;
}

// Slope added to the water at a point by the rings spreading from the walker's steps.
fn ring_slope(xz: vec2f) -> vec2f {
  var slope = vec2f(0.0);
  for (var i = 0; i < 4; i++) {
    let ring = frame.rings[i];
    let age = frame.time - ring.z;
    let offset = xz - ring.xy;
    let away = length(offset);
    // A short train of waves behind a front that moves out, flatter as it spreads and ages.
    let inside = RING_SPEED * age + 0.2 - away;
    if (ring.w == 0.0 || age > RING_LIFE || inside < 0.0 || away < 1e-3) {
      continue;
    }
    let train = smoothstep(0.0, 0.12, inside) * exp(-inside / 0.6);
    let fading = (1.0 - age / RING_LIFE) / (1.0 + 0.8 * away);
    slope += offset / away * (cos(inside * 2.0 * PI / RING_WAVELENGTH) * train * fading * RING_SLOPE * ring.w);
  }
  return slope;
}

// Where a point (relative to the camera) lands on screen: xy = uv, z = its distance in
// front of the camera, w = that of what is drawn there (huge for the sky). z < 0: off screen.
// Past the sides of the picture it reads the edge instead: a mirror image stretched a
// little shows less than one that ends in a straight cut.
fn screen_probe(rel: vec3f) -> vec4f {
  let clip = frame.view_proj * vec4f(rel, 1.0);
  if (clip.w <= 0.0) {
    return vec4f(0.0, 0.0, -1.0, 0.0);
  }
  var uv = vec2f(clip.x, -clip.y) / clip.w * 0.5 + 0.5;
  if (uv.y < 0.0 || uv.y >= 1.0 || abs(uv.x - 0.5) > 0.75) {
    return vec4f(0.0, 0.0, -1.0, 0.0);
  }
  uv.x = clamp(uv.x, 0.0, 0.9999);
  // Reversed infinite depth: depth = near / distance, and clip.z is the near distance.
  let depth = textureLoad(g_depth, vec2i(uv * frame.resolution), 0);
  return vec4f(uv, clip.w, clip.z / max(depth, 1e-9));
}

// What a pool mirrors at a point of its surface, found on screen: follows the mirrored ray
// until it passes behind something drawn this frame, and reads that from the frame before.
// a = 0 where it finds nothing: the sky, or something outside the picture.
fn mirrored_scene(origin: vec3f, dir: vec3f, jitter: f32) -> vec4f {
  if (frame.history_weight == 0.0) {
    return vec4f(0.0); // no frame before this one
  }
  var last = 0.0;      // the step before
  var in_front = true; // whether the ray was in front of everything there
  var hit = -1.0;
  for (var i = 0u; i < MIRROR_STEPS; i++) {
    let s = (f32(i) + jitter) / f32(MIRROR_STEPS);
    let t = MIRROR_REACH * s * s; // short steps near the water
    let probe = screen_probe(origin + dir * t);
    if (probe.z < 0.0) {
      break;
    }
    // Behind a surface it may have crossed since the last step: found. Further behind, it
    // is only passing at the back of something nearer, such as a palm on this shore.
    let sunk = probe.z - probe.w;
    if (sunk > 0.0 && sunk < (t - last) + 0.3 + 0.02 * probe.z) {
      hit = t;
      break;
    }
    in_front = sunk <= 0.0;
    last = t;
  }
  if (hit < 0.0) {
    return vec4f(0.0);
  }
  if (in_front) {
    // Close in on the crossing.
    for (var k = 0u; k < MIRROR_REFINE; k++) {
      let middle = 0.5 * (last + hit);
      let probe = screen_probe(origin + dir * middle);
      if (probe.z > probe.w) {
        hit = middle;
      } else {
        last = middle;
      }
    }
  }
  // Where that point was in the frame before.
  let old = frame.prev_view_proj * vec4f(origin + dir * hit + frame.camera_delta, 1.0);
  let uv = vec2f(old.x, -old.y) / old.w * 0.5 + 0.5;
  if (old.w <= 0.0 || uv.y < 0.0 || uv.y > 1.0) {
    return vec4f(0.0);
  }
  // Fades towards the top of the picture, where what is mirrored leaves it.
  return vec4f(textureSampleLevel(history_tex, lut_sampler, uv, 0.0).rgb, smoothstep(0.0, 0.07, uv.y));
}

// A pool seen from above: the bottom through the water, dimmed and tinted by the depth and
// wobbling with the ripples, under a mirror image of the sky and of the shores that takes
// over as the eye skims the surface. `seen`: the point of the bottom at this pixel, relative
// to the camera; `sunk`: how deep under the water it is.
fn pool_color(px: vec2i, seen: vec3f, sunk: f32, view_dir: vec3f, screen: vec2f) -> vec3f {
  let light_dir = scene_light.key_dir;
  let light = scene_light.key_color;
  let up = vec3f(0.0, 1.0, 0.0);
  // Where the view ray meets the surface.
  let level = seen.y + sunk;
  let reach = level / view_dir.y;
  let top = view_dir * reach;
  let xz = frame.camera_pos.xz + top.xz;
  let ripples = water_ripples(xz, reach);
  let slope = ripples.xy + ring_slope(xz);
  let n = normalize(vec3f(-slope.x, 1.0, -slope.y));

  // The ripples bend the view: the bottom is seen a little aside of where the straight ray
  // lands, more the deeper the water.
  var bed_px = px;
  var bed = seen;
  let bent = frame.view_proj * vec4f(seen - vec3f(slope.x, 0.0, slope.y) * (WATER_REFRACTION * (length(seen) - reach)), 1.0);
  let aside = vec2i((vec2f(bent.x, -bent.y) / bent.w * 0.5 + 0.5) * frame.resolution);
  let moved = position_at(aside);
  if (moved.w > 0.0 && pool_depth(frame.camera_pos + moved.xyz) > 0.0) {
    bed_px = aside;
    bed = moved.xyz;
  }
  let depth = max(level - bed.y, 0.0);
  let column = max(length(bed) - reach, 0.0);

  // Light reaches the bottom through `depth` of water, steeper than the sun stands (it bends
  // on the way in), and the eye through `column`. Under a low sun most of it is mirrored
  // away at the surface and never gets in.
  let slant = sqrt(1.0 - (1.0 - light_dir.y * light_dir.y) / 1.77);
  let entering = 1.0 - fresnel_schlick(WATER_F0, max(light_dir.y, 0.0));
  let through = exp(-WATER_EXTINCTION * (column + depth / slant));
  let lit = lit_surface(bed_px, bed, screen, false);
  let focus = caustics(frame.camera_pos.xz + bed.xz, depth, ripples.z);
  var color = (lit.direct * (entering * focus) + lit.ambient) * through;

  // The water itself scatters some light back, more the more of it the eye looks through.
  let shade = sun_visibility(top, up, light_dir, screen) * cloud_shadow(frame.camera_pos + top, light_dir);
  let reaching = light * (shade * max(light_dir.y, 0.0) * entering) + sky_irradiance(up);
  color += WATER_TINT / PI * reaching * (vec3f(1.0) - exp(-WATER_EXTINCTION * column));

  // The mirror: the sky, and whatever stands around the pool where the picture shows it.
  // At the shore the film of water thins out to nothing.
  let v = -view_dir;
  let film = smoothstep(0.0, WATER_FILM, sunk);
  let mirroring = fresnel_schlick(WATER_F0, max(dot(n, v), 0.0)) * film;
  let bounced = reflect(view_dir, n);
  let mirrored = normalize(vec3f(bounced.x, max(bounced.y, 0.02), bounced.z));
  let jitter = interleaved_gradient_noise(screen + 5.588238 * frame.frame_index);
  let r = camera_radius(frame.camera_pos.y);
  var image = sky_radiance(mirrored, frame.sun_dir, r, 0.0, clouds(mirrored, r, jitter));
  let found = mirrored_scene(top, mirrored, jitter);
  image = mix(image, found.rgb / scene_light.exposure, found.a);

  // The key light glints off the ripples; where they are too far to tell apart the glint
  // spreads. It can get as bright as the mirror image of the disc, and no brighter.
  let by_moon = scene_light.by_moon > 0.5;
  let roughness = mix(WATER_GLINT_ROUGHNESS.x, WATER_GLINT_ROUGHNESS.y, smoothstep(10.0, 40.0, reach) * ripples.z);
  let lobe = ggx_specular(n, v, light_dir, roughness, WATER_F0) * max(dot(n, light_dir), 0.0);
  let disc = select(vec3f(SUN_DISC_RADIANCE / SUN_ILLUMINANCE), vec3f(MOON_RADIANCE) / MOON_LIGHT, by_moon);
  let glint = min(light * (lobe * select(1.0, GLINT_BY_MOON, by_moon)), light * disc * mirroring) * (shade * film);

  return color * (1.0 - mirroring) + image * mirroring + glint;
}

@fragment
fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let px = vec2i(pos.xy);
  let ndc = vec2f(pos.x / frame.resolution.x * 2.0 - 1.0, 1.0 - pos.y / frame.resolution.y * 2.0);
  let near = frame.inv_view_proj * vec4f(ndc, 1.0, 1.0);
  let view_dir = normalize(near.xyz / near.w);
  let sun = frame.sun_dir;
  let r = camera_radius(frame.camera_pos.y);

  // Key light: the sun by day, the full moon by night (see SceneLight).
  let light_dir = scene_light.key_dir;
  let light = scene_light.key_color;
  let exposed = scene_light.exposure;
  let up = vec3f(0.0, 1.0, 0.0);

  let depth = textureLoad(g_depth, px, 0);
  if (depth == 0.0) {
    var cloud: Clouds;
    if (textureDimensions(cloud_tex).x > 1u) {
      // Marched at half resolution (the lighter presets). Read half a texel off in a direction
      // that changes in every pixel and frame: the clouds keep the per-pixel noise anti-aliasing
      // needs to average them, as they have at full resolution.
      let angle = interleaved_gradient_noise(pos.xy + 5.588238 * frame.frame_index) * 2.0 * PI;
      let half_res = (pos.xy * 0.5 + 0.5 * vec2f(cos(angle), sin(angle))) / vec2f(textureDimensions(cloud_tex));
      let seen = textureSampleLevel(cloud_tex, lut_sampler, half_res, 0.0);
      cloud.light = seen.rgb;
      cloud.cover = seen.a;
    } else {
      // A different offset in every pixel, stepping by the golden ratio from frame to frame:
      // anti-aliasing averages the samples through the clouds into an even result quickly.
      let jitter = fract(interleaved_gradient_noise(pos.xy) + 0.61803399 * frame.frame_index);
      cloud = clouds(view_dir, r, jitter);
    }
    return vec4f(sky_radiance(view_dir, sun, r, 1.0, cloud) * exposed, 1.0);
  }

  let rel = frame.inv_view_proj * vec4f(ndc, depth, 1.0);
  let p = rel.xyz / rel.w;
  let dist = length(p);
  // Whatever lies below the water line of a pool is seen through its water.
  let sunk = pool_depth(frame.camera_pos + p);

  var color = vec3f(0.0);
  var sand = false;
  if (sunk > 0.0 && view_dir.y < 0.0) {
    color = pool_color(px, p, sunk, view_dir, pos.xy);
  } else {
    let lit = lit_surface(px, p, pos.xy, true);
    color = lit.direct + lit.ambient;
    sand = lit.sand;
    if (sand && dist < VEIL_REACH.y) {
      // Sand blowing over the ground, lit like the particles. None leaves the soaked shore of a pool.
      let hidden = sand_veil(frame.camera_pos.xz + p.xz, dist, lit.skim) * smoothstep(0.2, 0.8, -sunk);
      let glow = DUST_ALBEDO / PI * (light * (lit.shade * dust_glow(view_dir, light_dir)) + sky_irradiance(up));
      color = mix(color, glow, hidden);
    }
  }

  // Aerial perspective: the light the air and its dust scatter into the view ray and what
  // they take out of it.
  let air = air_between(pos.xy / frame.resolution, dist);
  color = color * air.transmittance + air.radiance;

  // The ground is not drawn forever. Over its last stretch, where the dust leaves next to
  // nothing of it, it gives way to the sky behind it, so its end never shows.
  let leaving = smoothstep(GROUND_LEAVES.x, GROUND_LEAVES.y, dist / DRAW_DISTANCE);
  if (sand && leaving > 0.0) {
    color = mix(color, air_glow(view_dir), leaving);
  }
  return vec4f(color * exposed, 1.0);
}

// The clouds of the sky behind the scene, at half resolution: what they send to the eye and the
// share of the sky they hide, for fs() to read. They are soft, so a quarter of the pixels does.
@fragment
fn fs_clouds(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let full = pos.xy * 2.0; // the middle of the 2x2 block of full-resolution pixels
  let ndc = vec2f(full.x / frame.resolution.x * 2.0 - 1.0, 1.0 - full.y / frame.resolution.y * 2.0);
  let near = frame.inv_view_proj * vec4f(ndc, 1.0, 1.0);
  // A different offset in every pixel, stepping by the golden ratio from frame to frame:
  // anti-aliasing averages the samples through the clouds into an even result quickly.
  let jitter = fract(interleaved_gradient_noise(pos.xy) + 0.61803399 * frame.frame_index);
  let cloud = clouds(normalize(near.xyz / near.w), camera_radius(frame.camera_pos.y), jitter);
  return vec4f(cloud.light, cloud.cover);
}
