// Terrain into one shadow cascade (depth only). Requires clipmap.wgsl to be prepended.

struct CascadeDraw {
  light_view_proj: mat4x4f,
  first_level: u32, // finest level drawn into this cascade
}

@group(0) @binding(3) var<uniform> cascade: CascadeDraw;

struct ShadowVs {
  @builtin(position) position: vec4f,
  @location(0) xz: vec2f,
  @location(1) @interpolate(flat) level: u32,
}

@vertex
fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) level: u32) -> ShadowVs {
  let world = clipmap_vertex(vi, level);
  var out: ShadowVs;
  out.position = cascade.light_view_proj * vec4f(world - frame.camera_pos, 1.0);
  out.xz = world.xz;
  out.level = level;
  return out;
}

@fragment
fn fs(in: ShadowVs) {
  if (in.level > cascade.first_level && covered_by_finer(in.xz, in.level)) {
    discard;
  }
}
