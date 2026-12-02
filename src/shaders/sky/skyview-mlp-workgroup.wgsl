// `?neural=sky-workgroup`: the 64 threads of each workgroup first copy the weights from the
// uniform buffer into workgroup memory (MLP_VEC4 vec4s, under the 16 KB default limit), and the
// network reads them from there.

@group(0) @binding(1) var<uniform> weights: array<vec4f, MLP_VEC4>;
var<workgroup> mlp: array<vec4f, MLP_VEC4>;

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u, @builtin(local_invocation_index) index: u32) {
  for (var i = index; i < MLP_VEC4; i += 64u) {
    mlp[i] = weights[i];
  }
  workgroupBarrier();
  store_sky_mlp(id.xy);
}
