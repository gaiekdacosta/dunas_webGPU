// Sky radiance seen from the camera in every direction, per unit of light above the
// atmosphere: one map lit by the sun and one lit by the moon.

@group(0) @binding(0) var<uniform> frame: Frame;
@group(0) @binding(1) var transmittance_lut: texture_2d<f32>;
@group(0) @binding(2) var multiscatter_lut: texture_2d<f32>;
@group(0) @binding(3) var lut_sampler: sampler;
@group(0) @binding(4) var out_lut: texture_storage_2d<rgba16float, write>;
@group(0) @binding(5) var out_moon_lut: texture_storage_2d<rgba16float, write>;

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let dir = skyview_dir((vec2f(id.xy) + 0.5) / vec2f(textureDimensions(out_lut)));
  let r = camera_radius(frame.camera_pos.y);
  let ground = dist_to_ground(r, dir.y);
  let dist = select(dist_to_top(r, dir.y), ground, ground >= 0.0);
  let sky = march_atmosphere(transmittance_lut, multiscatter_lut, lut_sampler, r, dir, frame.sun_dir, dist, 32u);
  textureStore(out_lut, id.xy, vec4f(sky.radiance, 1.0));

  // The moonlit sky only matters while the moon is up.
  let moon = moon_direction(frame.sun_dir);
  var moon_sky = vec3f(0.0);
  if (moon.y > -0.1) {
    moon_sky = march_atmosphere(transmittance_lut, multiscatter_lut, lut_sampler, r, dir, moon, dist, 32u).radiance;
  }
  textureStore(out_moon_lut, id.xy, vec4f(moon_sky, 1.0));
}
