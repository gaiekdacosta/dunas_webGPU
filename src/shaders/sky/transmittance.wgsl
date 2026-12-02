// Transmittance from any altitude towards any zenith angle up to the top of the atmosphere.

@group(0) @binding(0) var out_lut: texture_storage_2d<rgba16float, write>;

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let uv = (vec2f(id.xy) + 0.5) / vec2f(textureDimensions(out_lut));
  let mu = uv.x * 2.0 - 1.0;
  let r = lut_radius(uv.y);

  var transmittance = vec3f(0.0); // rays that hit the planet are fully blocked
  if (dist_to_ground(r, mu) < 0.0) {
    // Steps grow with the square of the distance: short ones through the dust near the
    // ground, long ones through the thin air above.
    let steps = 40;
    let dist = dist_to_top(r, mu);
    var depth = vec3f(0.0);
    for (var i = 0; i < steps; i++) {
      let a = f32(i) / f32(steps);
      let b = f32(i + 1) / f32(steps);
      let dt = dist * (b * b - a * a);
      let s = dist * a * a + 0.5 * dt;
      let rs = sqrt(r * r + s * s + 2.0 * r * mu * s);
      depth += medium_at(rs - R_GROUND).extinction * dt;
    }
    transmittance = exp(-depth);
  }
  textureStore(out_lut, id.xy, vec4f(transmittance, 1.0));
}
