// Multiple scattering approximation: isotropic infinite-bounce term per altitude and sun angle.

@group(0) @binding(0) var transmittance_lut: texture_2d<f32>;
@group(0) @binding(1) var lut_sampler: sampler;
@group(0) @binding(2) var out_lut: texture_storage_2d<rgba16float, write>;

const DIRS = 8;
const STEPS = 20;

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let uv = (vec2f(id.xy) + 0.5) / vec2f(textureDimensions(out_lut));
  let mu_s = uv.x * 2.0 - 1.0;
  let r = clamp(lut_radius(uv.y), R_GROUND + 0.005, R_TOP - 0.01);
  let sun = vec3f(sqrt(1.0 - mu_s * mu_s), mu_s, 0.0);
  let origin = vec3f(0.0, r, 0.0);

  var second_order = vec3f(0.0);
  var transfer = vec3f(0.0);
  for (var i = 0; i < DIRS; i++) {
    for (var j = 0; j < DIRS; j++) {
      let phi = 2.0 * PI * (f32(i) + 0.5) / f32(DIRS);
      let cos_t = 1.0 - 2.0 * (f32(j) + 0.5) / f32(DIRS);
      let sin_t = sqrt(1.0 - cos_t * cos_t);
      let dir = vec3f(sin_t * cos(phi), cos_t, sin_t * sin(phi));

      let ground = dist_to_ground(r, dir.y);
      let dist = select(dist_to_top(r, dir.y), ground, ground >= 0.0);
      var through = vec3f(1.0);
      for (var k = 0; k < STEPS; k++) {
        // Steps grow with the square of the distance, to resolve the dust near the ground.
        let a = f32(k) / f32(STEPS);
        let b = f32(k + 1) / f32(STEPS);
        let dt = dist * (b * b - a * a);
        let p = origin + dir * (dist * a * a + 0.5 * dt);
        let rp = length(p);
        let m = medium_at(rp - R_GROUND);
        let step_t = exp(-m.extinction * dt);
        let scatter = m.rayleigh + vec3f(m.mie);
        let integral = through * scatter * (vec3f(1.0) - step_t) / m.extinction;
        second_order += integral * sample_lut(transmittance_lut, lut_sampler, rp, dot(p, sun) / rp) / (4.0 * PI);
        transfer += integral;
        through *= step_t;
      }
      if (ground >= 0.0) {
        let n = normalize(origin + dir * ground);
        let cos_sun = dot(n, sun);
        second_order += through * sample_lut(transmittance_lut, lut_sampler, R_GROUND, cos_sun) * max(cos_sun, 0.0) * GROUND_ALBEDO / PI;
      }
    }
  }
  let count = f32(DIRS * DIRS);
  let psi = (second_order / count) / (vec3f(1.0) - transfer / count);
  textureStore(out_lut, id.xy, vec4f(psi, 1.0));
}
