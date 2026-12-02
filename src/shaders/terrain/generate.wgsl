// Fills one chunk of a clipmap level per job: height and normal of every texel.
// Requires the TERRAIN_* constants, noise.wgsl, dunes.wgsl and sites.wgsl to be prepended.

struct Job {
  origin: vec2f, // world position of the chunk's first texel
  texel: f32,
  layer: u32,
  slot: vec2u,   // texel offset of the chunk inside the toroidal layer
}

@group(0) @binding(0) var<uniform> world: World;
@group(0) @binding(1) var<storage, read> jobs: array<Job>;
@group(0) @binding(2) var height_out: texture_storage_2d_array<r32float, write>;
@group(0) @binding(3) var normal_out: texture_storage_2d_array<rgba16float, write>;

@compute @workgroup_size(8, 8, 1)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let job = jobs[id.z];
  let e = job.texel;
  let p = job.origin + vec2f(id.xy) * e;
  // Crests are rounded to what this level can draw: one mesh quad for the height the
  // mesh uses, a single texel for the normals, which keeps their shading crisp.
  let rounding = vec2f(e, e * f32(MESH_STEP));
  let h = terrain_height(p, world, rounding);
  let hx = terrain_height(p + vec2f(e, 0.0), world, rounding).x;
  let hz = terrain_height(p + vec2f(0.0, e), world, rounding).x;
  let n = normalize(vec3f(h.x - hx, e, h.x - hz));

  let coord = job.slot + id.xy;
  textureStore(height_out, coord, job.layer, vec4f(h.y, 0.0, 0.0, 0.0));
  textureStore(normal_out, coord, job.layer, vec4f(n.x, n.z, 0.0, 0.0));
}
