// The sky-view LUTs from the sky MLP (sky-mlp.wgsl) instead of the march in skyview.wgsl:
// `?neural=sky|sky-workgroup`. Same outputs, same moon rule. skyview-mlp-uniform.wgsl or
// skyview-mlp-workgroup.wgsl follows, with the weights `mlp` and the entry point.

@group(0) @binding(0) var<uniform> frame: Frame;
@group(0) @binding(2) var out_lut: texture_storage_2d<rgba16float, write>;
@group(0) @binding(3) var out_moon_lut: texture_storage_2d<rgba16float, write>;

fn store_sky_mlp(texel: vec2u) {
  let dir = skyview_dir((vec2f(texel) + 0.5) / vec2f(textureDimensions(out_lut)));
  let altitude = camera_altitude(frame.camera_pos.y);
  textureStore(out_lut, texel, vec4f(sky_mlp_radiance(altitude, dir, frame.sun_dir), 1.0));

  let moon = moon_direction(frame.sun_dir);
  var moon_sky = vec3f(0.0);
  if (moon.y > -0.1) {
    moon_sky = sky_mlp_radiance(altitude, dir, moon);
  }
  textureStore(out_moon_lut, texel, vec4f(moon_sky, 1.0));
}
