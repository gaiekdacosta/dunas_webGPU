// Physically based atmosphere shared by the sky LUTs and the lighting pass
// (Hillaire 2020, "A Scalable and Production Ready Sky and Atmosphere Rendering Technique").
// Distances in kilometers; radiance relative to a sun illuminance of 1.

const PI = 3.14159265;
const R_GROUND = 6360.0;
const R_TOP = 6460.0;
const RAYLEIGH = vec3f(5.802e-3, 13.558e-3, 33.1e-3);
// Thin haze of a clear desert sky, up to a few kilometers.
const MIE_SCATTER = 9.0e-3;
const MIE_ABSORB = 1.0e-3;
// Dust lifted by the wind: a dense layer over the dune fields that hides the distance. It
// comes from DUST in config/world.ts, which must be prepended: DUST_SCATTER, its scattering
// per km where it is thickest, DUST_BASE, the altitude of that floor, DUST_HEIGHT, the
// height it thins out over, and DUST_ABSORB, the share of the light it absorbs per color.
const OZONE = vec3f(0.650e-3, 1.881e-3, 0.085e-3);
const GROUND_ALBEDO = vec3f(0.45, 0.32, 0.2);

// Scene-referred sun illuminance above the atmosphere; exposure is tuned around it.
const SUN_ILLUMINANCE = 10.0;
// Moonlight above the atmosphere: far brighter than the real ratio to the sun, so the
// night stays readable on a screen, and tinted blue as the eye sees dim light.
const MOON_LIGHT = vec3f(0.018, 0.0225, 0.03);
// Below this sun height the moon takes over as the key light (keyLight() in atmosphere/sun.ts).
const MIN_SUN_HEIGHT = -0.08;
// Starlight and airglow: the little light left when neither sun nor moon reaches a surface.
const NIGHT_AMBIENT = vec3f(0.006, 0.0075, 0.01);
// Radiance flat lit sand is exposed to, and the limits of that exposure.
const EXPOSURE_KEY = 2.8;
const EXPOSURE_RANGE = vec2f(0.15, 20.0);

// What lights the scene right now. Written when the sky is refreshed (ambient.wgsl) and
// read by every shader that lights something, so they all agree.
struct SceneLight {
  ambient_sh: array<vec4f, 9>, // irradiance from the sky and the light bounced off the sand, as spherical harmonics
  key_color: vec3f,            // key light (sun or moon) reaching the camera, tinted by the air it crossed
  exposure: f32,               // exposure for the light reaching flat ground (incident-light metering)
  key_dir: vec3f,              // direction towards the key light
  by_moon: f32,                // 1 when the moon is the key light
  key_illuminance: vec3f,      // the key light above the atmosphere
}

// A full moon: opposite the sun, raised a little so it clears the horizon at dusk.
fn moon_direction(sun: vec3f) -> vec3f {
  return normalize(vec3f(-sun.x, -sun.y + 0.25, -sun.z + 0.2));
}

struct Medium {
  rayleigh: vec3f,
  mie: f32,
  extinction: vec3f,
}

// The air at an altitude with `dust_share` times the usual dust in it: 1 on the whole, more
// inside a bank of it (sky/air.wgsl).
fn medium_with(altitude: f32, dust_share: f32) -> Medium {
  let h = max(altitude, 0.0);
  let haze = exp(-h / 1.2);
  let dust = dust_share * DUST_SCATTER * exp(-max(h - DUST_BASE, 0.0) / DUST_HEIGHT);
  var m: Medium;
  m.rayleigh = RAYLEIGH * exp(-h / 8.0);
  m.mie = MIE_SCATTER * haze + dust;
  m.extinction = m.rayleigh + vec3f(m.mie + MIE_ABSORB * haze) + DUST_ABSORB * dust
    + OZONE * max(0.0, 1.0 - abs(h - 25.0) / 15.0);
  return m;
}

fn medium_at(altitude: f32) -> Medium {
  return medium_with(altitude, 1.0);
}

// Altitude of the camera above the planet's ground, in km, for a world height in meters.
fn camera_altitude(height_m: f32) -> f32 {
  return clamp(0.3 + height_m * 0.001, 0.02, 90.0);
}

// Radius of the camera from the planet center for a world height in meters.
fn camera_radius(height_m: f32) -> f32 {
  return R_GROUND + camera_altitude(height_m);
}

// Distance to the top of the atmosphere from radius r along zenith cosine mu.
fn dist_to_top(r: f32, mu: f32) -> f32 {
  return -r * mu + sqrt(max(r * r * (mu * mu - 1.0) + R_TOP * R_TOP, 0.0));
}

// Distance to the ground, or -1 when the ray misses it.
fn dist_to_ground(r: f32, mu: f32) -> f32 {
  let disc = r * r * (mu * mu - 1.0) + R_GROUND * R_GROUND;
  if (mu >= 0.0 || disc < 0.0) {
    return -1.0;
  }
  return -r * mu - sqrt(disc);
}

// Shared by the transmittance and multiple-scattering LUTs: x = zenith cosine, y = the
// square root of the altitude, which gives the dust layer near the ground its own texels.
fn lut_uv(r: f32, mu: f32) -> vec2f {
  return vec2f(mu * 0.5 + 0.5, sqrt(clamp((r - R_GROUND) / (R_TOP - R_GROUND), 0.0, 1.0)));
}

// Altitude (as a radius) of a row of those LUTs: the inverse of lut_uv.
fn lut_radius(v: f32) -> f32 {
  return R_GROUND + v * v * (R_TOP - R_GROUND);
}

fn sample_lut(lut: texture_2d<f32>, s: sampler, r: f32, mu: f32) -> vec3f {
  return textureSampleLevel(lut, s, lut_uv(r, mu), 0.0).rgb;
}

fn rayleigh_phase(c: f32) -> f32 {
  return 3.0 / (16.0 * PI) * (1.0 + c * c);
}

// Cornette-Shanks phase function for dust.
fn mie_phase(c: f32) -> f32 {
  let g = 0.8;
  let g2 = g * g;
  return 3.0 / (8.0 * PI) * ((1.0 - g2) * (1.0 + c * c)) / ((2.0 + g2) * pow(1.0 + g2 - 2.0 * g * c, 1.5));
}

// Sky-view LUT mapping: x = azimuth, y = elevation with more texels near the horizon.
fn skyview_uv(dir: vec3f) -> vec2f {
  let lat = asin(clamp(dir.y, -1.0, 1.0));
  let v = 0.5 + 0.5 * sign(lat) * sqrt(abs(lat) / (PI * 0.5));
  return vec2f(atan2(dir.z, dir.x) / (2.0 * PI) + 0.5, v);
}

fn skyview_dir(uv: vec2f) -> vec3f {
  let az = (uv.x - 0.5) * 2.0 * PI;
  let c = uv.y * 2.0 - 1.0;
  let lat = sign(c) * c * c * PI * 0.5;
  return vec3f(cos(lat) * cos(az), sin(lat), cos(lat) * sin(az));
}

// Real spherical harmonics basis, bands 0-2.
fn sh_basis(n: vec3f) -> array<f32, 9> {
  return array<f32, 9>(
    0.282095,
    0.488603 * n.y, 0.488603 * n.z, 0.488603 * n.x,
    1.092548 * n.x * n.y, 1.092548 * n.y * n.z, 0.315392 * (3.0 * n.z * n.z - 1.0),
    1.092548 * n.x * n.z, 0.546274 * (n.x * n.x - n.y * n.y),
  );
}

struct Scatter {
  radiance: vec3f,
  transmittance: vec3f,
}

// Single + multiple scattering along a ray of length `dist` starting at radius r.
fn march_atmosphere(
  transmittance_lut: texture_2d<f32>, multiscatter_lut: texture_2d<f32>, s: sampler,
  r: f32, dir: vec3f, sun: vec3f, dist: f32, steps: u32,
) -> Scatter {
  let origin = vec3f(0.0, r, 0.0);
  let cos_sun = dot(dir, sun);
  let phase_r = rayleigh_phase(cos_sun);
  let phase_m = mie_phase(cos_sun);
  var out: Scatter;
  out.radiance = vec3f(0.0);
  out.transmittance = vec3f(1.0);
  for (var k = 0u; k < steps; k++) {
    // Quadratic distribution: shorter steps near the camera.
    let a = f32(k) / f32(steps);
    let b = f32(k + 1u) / f32(steps);
    let t0 = dist * a * a;
    let dt = dist * b * b - t0;
    let p = origin + dir * (t0 + 0.5 * dt);
    let rp = length(p);
    let mu_s = dot(p, sun) / rp;
    let m = medium_at(rp - R_GROUND);
    let step_t = exp(-m.extinction * dt);
    let sun_t = sample_lut(transmittance_lut, s, rp, mu_s);
    let psi = sample_lut(multiscatter_lut, s, rp, mu_s);
    let source = (m.rayleigh * phase_r + vec3f(m.mie * phase_m)) * sun_t + (m.rayleigh + vec3f(m.mie)) * psi;
    out.radiance += out.transmittance * source * (vec3f(1.0) - step_t) / m.extinction;
    out.transmittance *= step_t;
  }
  return out;
}
