// Works out what lights the scene (SceneLight): the sky under the sun and the moon,
// plus their light bounced off the sand, projected to irradiance spherical harmonics;
// the key light; and the exposure for that light level.

@group(0) @binding(0) var<uniform> frame: Frame;
@group(0) @binding(1) var transmittance_lut: texture_2d<f32>;
@group(0) @binding(2) var skyview_lut: texture_2d<f32>;
@group(0) @binding(3) var lut_sampler: sampler;
@group(0) @binding(4) var sky_sampler: sampler;
@group(0) @binding(5) var<storage, read_write> scene_light: SceneLight;
@group(0) @binding(6) var moon_lut: texture_2d<f32>;

const AZIMUTHS = 16;
const POLARS = 8;

@compute @workgroup_size(1)
fn main() {
  let sun = frame.sun_dir;
  let moon = moon_direction(sun);
  let r = camera_radius(frame.camera_pos.y);
  let sun_color = sample_lut(transmittance_lut, lut_sampler, r, sun.y) * SUN_ILLUMINANCE;
  let moon_color = sample_lut(transmittance_lut, lut_sampler, r, moon.y) * MOON_LIGHT;
  // Seen from below the horizon: the light the sand bounces back up.
  let bounce = GROUND_ALBEDO / PI * (sun_color * max(sun.y, 0.0) + moon_color * max(moon.y, 0.0));

  var sh: array<vec3f, 9>;
  for (var i = 0; i < AZIMUTHS; i++) {
    for (var j = 0; j < POLARS; j++) {
      let phi = 2.0 * PI * (f32(i) + 0.5) / f32(AZIMUTHS);
      let y = 1.0 - 2.0 * (f32(j) + 0.5) / f32(POLARS);
      let s = sqrt(1.0 - y * y);
      let dir = vec3f(s * cos(phi), y, s * sin(phi));
      let uv = skyview_uv(dir);
      var radiance = textureSampleLevel(skyview_lut, sky_sampler, uv, 0.0).rgb * SUN_ILLUMINANCE
        + textureSampleLevel(moon_lut, sky_sampler, uv, 0.0).rgb * MOON_LIGHT;
      if (y < 0.0) {
        radiance += bounce;
      }
      let basis = sh_basis(dir);
      for (var k = 0; k < 9; k++) {
        sh[k] += radiance * basis[k];
      }
    }
  }

  let weight = 4.0 * PI / f32(AZIMUTHS * POLARS);
  let up = sh_basis(vec3f(0.0, 1.0, 0.0));
  var irradiance_up = vec3f(0.0);
  for (var k = 0; k < 9; k++) {
    // Cosine-lobe convolution per band: pi, 2pi/3, pi/4.
    let lobe = select(select(PI / 4.0, 2.0 * PI / 3.0, k < 4), PI, k == 0);
    var coefficient = sh[k] * weight * lobe;
    if (k == 0) {
      coefficient += NIGHT_AMBIENT / up[0]; // the same from every direction
    }
    scene_light.ambient_sh[k] = vec4f(coefficient, 0.0);
    irradiance_up += coefficient * up[k];
  }

  // Key light: the sun by day, the full moon by night.
  let by_moon = sun.y <= MIN_SUN_HEIGHT;
  let key_dir = select(sun, moon, by_moon);
  let key_color = select(sun_color, moon_color, by_moon);
  scene_light.key_dir = key_dir;
  scene_light.key_color = key_color;
  scene_light.key_illuminance = select(vec3f(SUN_ILLUMINANCE), MOON_LIGHT, by_moon);
  scene_light.by_moon = f32(by_moon);

  // Incident-light metering: expose for the light that reaches flat ground.
  let incident = key_color * max(key_dir.y, 0.0) + max(irradiance_up, vec3f(0.0));
  let level = dot(incident, vec3f(0.2126, 0.7152, 0.0722));
  scene_light.exposure = clamp(EXPOSURE_KEY / level, EXPOSURE_RANGE.x, EXPOSURE_RANGE.y);
}
