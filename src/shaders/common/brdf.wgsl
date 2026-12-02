// Reflectance models shared by the lit materials. Requires PI.

// Oren-Nayar diffuse (Fujii's formulation): rough surfaces such as sand look
// flatter and brighter towards the light than a Lambert surface.
// Returns the BRDF, to be multiplied by albedo, light and n.l.
fn oren_nayar(n_dot_l: f32, n_dot_v: f32, l_dot_v: f32, roughness: f32) -> f32 {
  let s = l_dot_v - n_dot_l * n_dot_v;
  let t = select(1.0, max(n_dot_l, n_dot_v), s > 0.0);
  let a = 1.0 / (PI + (PI / 2.0 - 2.0 / 3.0) * roughness);
  return a + roughness * a * s / t;
}

fn fresnel_schlick(f0: f32, v_dot_h: f32) -> f32 {
  return f0 + (1.0 - f0) * pow(1.0 - v_dot_h, 5.0);
}

// GGX specular with height-correlated Smith visibility.
// Returns the BRDF, to be multiplied by light and n.l.
fn ggx_specular(n: vec3f, v: vec3f, l: vec3f, roughness: f32, f0: f32) -> f32 {
  let h = normalize(v + l);
  let n_dot_h = max(dot(n, h), 0.0);
  let n_dot_v = max(dot(n, v), 1e-3);
  let n_dot_l = max(dot(n, l), 1e-3);
  let a2 = pow(roughness, 4.0);
  let denom = n_dot_h * n_dot_h * (a2 - 1.0) + 1.0;
  let distribution = a2 / (PI * denom * denom);
  let visibility = 0.5 / (n_dot_l * sqrt(n_dot_v * n_dot_v * (1.0 - a2) + a2) + n_dot_v * sqrt(n_dot_l * n_dot_l * (1.0 - a2) + a2));
  return distribution * visibility * fresnel_schlick(f0, max(dot(v, h), 0.0));
}
