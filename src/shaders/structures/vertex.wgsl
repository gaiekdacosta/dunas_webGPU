// Shared by the structure shaders: the vertex layout of world/mesh.ts and how the wind
// moves it. Requires frame.wgsl to be prepended.

@group(0) @binding(0) var<uniform> frame: Frame;

struct StructureVertex {
  @location(0) position: vec3f, // world space
  @location(1) normal: vec3f,
  @location(2) color: vec4f,    // rgb albedo, a roughness
  @location(3) extra: vec4f,    // r: how freely the wind moves it, b: share of the light that reaches it
}

// How far the wind carries the loosest things (the tip of a palm frond), in meters.
const SWAY_REACH = 0.3;

// Where the wind has pushed a vertex. `sway` is 0 for what stands still.
fn swayed(position: vec3f, sway: f32) -> vec3f {
  // Gusts cross the place as slow waves; a quick flutter rides on them.
  let along = dot(position.xz, frame.wind);
  let gust = 0.55 + 0.3 * sin(frame.time * 0.9 - along * 0.12) + 0.15 * sin(frame.time * 2.3 - along * 0.31 + 1.7);
  let flutter = 0.12 * sin(frame.time * 6.1 + dot(position, vec3f(2.3, 3.1, 1.9)));
  // Pushed downwind and a little down, as if hinged where it grows from.
  return position + vec3f(frame.wind.x, -0.3, frame.wind.y) * ((gust + flutter) * sway * SWAY_REACH);
}
