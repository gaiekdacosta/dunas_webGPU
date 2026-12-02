// Sky MLP: the sky-view radiance from a network trained on the ray march (training/sky_mlp.py).
// The four inputs are expanded into sines and cosines (MLP_OCTAVES octaves), go through
// MLP_HIDDEN ReLU layers of MLP_WIDTH neurons and come out as log A, log B and log C (rgb each);
// the radiance is rayleigh_phase * A + mie_phase * B + C, as march_atmosphere() sums it, so the
// sharp halo of the sun comes from the exact phase functions. The constants MLP_* come from
// skyMlpWgsl() in neural/sky-mlp.ts and must be prepended, after atmosphere.wgsl. The caller
// declares `mlp`, the weights packed by packWeights(): per neuron its weights in vec4s, then the
// layer's biases.

const MLP_IN4 = 1u + 2u * MLP_OCTAVES; // vec4s of features
const MLP_H4 = MLP_WIDTH / 4u;
const MLP_L1 = MLP_WIDTH * MLP_IN4 + MLP_H4; // vec4s of the first layer
const MLP_LH = MLP_WIDTH * MLP_H4 + MLP_H4; // vec4s of each further hidden layer
const MLP_OUT = MLP_L1 + (MLP_HIDDEN - 1u) * MLP_LH;
const MLP_VEC4 = MLP_OUT + 9u * MLP_H4 + 3u;

// A height as the sky-view LUT spaces its rows (skyview_uv): more resolution at the horizon.
fn mlp_elevation(y: f32) -> f32 {
  let lat = asin(clamp(y, -1.0, 1.0));
  return sign(lat) * sqrt(abs(lat) / (PI * 0.5));
}

// GPU mirror of encodeInput() in neural/sky-mlp.ts and encode() in training/sky_mlp.py: keep in sync.
fn sky_mlp_input(altitude: f32, view_y: f32, light_y: f32, cos_light: f32) -> vec4f {
  return vec4f((altitude - MLP_ALTITUDE.x) / MLP_ALTITUDE.y, mlp_elevation(view_y), mlp_elevation(light_y), cos_light);
}

// The raw outputs: log A, log B, log C (rgb each).
fn sky_mlp(x: vec4f) -> array<f32, 9> {
  var f: array<vec4f, MLP_IN4>;
  f[0] = x;
  for (var k = 0u; k < MLP_OCTAVES; k++) {
    let p = PI * f32(1u << k) * x;
    f[1u + 2u * k] = sin(p);
    f[2u + 2u * k] = cos(p);
  }
  var h: array<vec4f, MLP_H4>;
  for (var i = 0u; i < MLP_H4; i++) {
    var sum = mlp[MLP_WIDTH * MLP_IN4 + i];
    for (var j = 0u; j < MLP_IN4; j++) {
      let n = i * 4u * MLP_IN4 + j;
      sum += vec4f(dot(mlp[n], f[j]), dot(mlp[n + MLP_IN4], f[j]), dot(mlp[n + 2u * MLP_IN4], f[j]), dot(mlp[n + 3u * MLP_IN4], f[j]));
    }
    h[i] = max(sum, vec4f(0.0));
  }
  for (var l = 1u; l < MLP_HIDDEN; l++) {
    let base = MLP_L1 + (l - 1u) * MLP_LH;
    var g: array<vec4f, MLP_H4>;
    for (var i = 0u; i < MLP_H4; i++) {
      var sum = mlp[base + MLP_WIDTH * MLP_H4 + i];
      for (var j = 0u; j < MLP_H4; j++) {
        let n = base + i * 4u * MLP_H4 + j;
        sum += vec4f(dot(mlp[n], h[j]), dot(mlp[n + MLP_H4], h[j]), dot(mlp[n + 2u * MLP_H4], h[j]), dot(mlp[n + 3u * MLP_H4], h[j]));
      }
      g[i] = max(sum, vec4f(0.0));
    }
    h = g;
  }
  var y: array<f32, 9>;
  for (var r = 0u; r < 9u; r++) {
    var sum = mlp[MLP_OUT + 9u * MLP_H4 + r / 4u][r % 4u];
    for (var j = 0u; j < MLP_H4; j++) {
      sum += dot(mlp[MLP_OUT + r * MLP_H4 + j], h[j]);
    }
    y[r] = sum;
  }
  return y;
}

// Sky radiance per unit of light from `light`, seen along `dir` from `altitude` km: what the
// march in skyview.wgsl computes, black below the cut-off where the true sky is.
fn sky_mlp_radiance(altitude: f32, dir: vec3f, light: vec3f) -> vec3f {
  if (light.y < MLP_CUTOFF) {
    return vec3f(0.0);
  }
  let c = dot(dir, light);
  let y = sky_mlp(sky_mlp_input(altitude, dir.y, light.y, c));
  return rayleigh_phase(c) * exp(vec3f(y[0], y[1], y[2])) + mie_phase(c) * exp(vec3f(y[3], y[4], y[5])) + exp(vec3f(y[6], y[7], y[8]));
}
