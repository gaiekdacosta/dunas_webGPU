// Terrain clipmap geometry shared by the G-buffer and shadow shaders: one instanced
// grid per level, displaced by the level's height texture.
// Requires the TERRAIN_* constants and the Frame struct to be prepended.

struct Level {
  center: vec2i, // mesh center, in vertex-grid units of this level (always even)
  texel: f32,
}

@group(0) @binding(0) var<uniform> frame: Frame;
@group(0) @binding(1) var<uniform> levels: array<Level, LEVEL_COUNT>;
@group(0) @binding(2) var height_tex: texture_2d_array<f32>;

fn load_height(g: vec2i, level: u32) -> f32 {
  let t = (g * MESH_STEP) & vec2i(TEX_SIZE - 1);
  return textureLoad(height_tex, t, level, 0).r;
}

// 0 near the camera, 1 at the outer edge of a level, where it must match the next coarser level.
fn morph_at(xz: vec2f, level: u32) -> f32 {
  if (level == LEVEL_COUNT - 1u) {
    return 0.0;
  }
  let half_extent = f32(HALF_QUADS * MESH_STEP) * levels[level].texel;
  let d = abs(xz - frame.camera_pos.xz);
  return clamp((max(d.x, d.y) / half_extent - 0.7) / 0.25, 0.0, 1.0);
}

// World position of a grid vertex of a level.
fn clipmap_vertex(vi: u32, level: u32) -> vec3f {
  let row = u32(HALF_QUADS * 2 + 1);
  let cell = vec2i(i32(vi % row), i32(vi / row));
  let g = levels[level].center + cell - vec2i(HALF_QUADS);
  let step = levels[level].texel * f32(MESH_STEP);
  let xz = vec2f(g) * step;
  // Skirt: the border dives under the next coarser level, so rounding differences
  // between the two surfaces can never open a pinhole at grazing angles.
  let border = any(cell == vec2i(0)) || any(cell == vec2i(HALF_QUADS * 2));
  let skirt = select(0.0, 4.0 * step, border);

  var height = load_height(g, level);
  let morph = morph_at(xz, level);
  if (morph > 0.0) {
    // Height the next coarser level's mesh has at this vertex, read from that level
    // (it rounds crests more than this one): odd vertices sit on a coarse edge or
    // on a coarse quad diagonal.
    let odd = g & vec2i(1);
    let a = load_height((g - odd) >> vec2u(1u), level + 1u);
    let b = load_height((g + odd) >> vec2u(1u), level + 1u);
    height = mix(height, 0.5 * (a + b), morph);
  }
  return vec3f(xz.x, height - skirt, xz.y);
}

// True inside the square the next finer level draws; this level keeps covering that level's skirt ring.
fn covered_by_finer(xz: vec2f, level: u32) -> bool {
  let fine = levels[level - 1u];
  let fine_step = fine.texel * f32(MESH_STEP);
  let d = abs(xz - vec2f(fine.center) * fine_step);
  return max(d.x, d.y) < (f32(HALF_QUADS) - 1.5) * fine_step;
}
