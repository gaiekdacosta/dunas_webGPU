// `?neural=sky`: the network reads its weights straight from the uniform buffer.

@group(0) @binding(1) var<uniform> mlp: array<vec4f, MLP_VEC4>;

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  store_sky_mlp(id.xy);
}
