// Structures into one shadow cascade (depth only). Requires frame.wgsl and
// structures/vertex.wgsl to be prepended.

struct CascadeDraw {
  light_view_proj: mat4x4f,
  first_level: u32, // used by the terrain only
}

@group(0) @binding(1) var<uniform> cascade: CascadeDraw;

@vertex
fn vs(in: StructureVertex) -> @builtin(position) vec4f {
  return cascade.light_view_proj * vec4f(swayed(in.position, in.extra.r) - frame.camera_pos, 1.0);
}
