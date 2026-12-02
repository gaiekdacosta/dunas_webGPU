// Global per-frame uniforms shared by every render shader.
// Positions are rendered relative to the camera: view_proj has no translation.
struct Frame {
  view_proj: mat4x4f,
  inv_view_proj: mat4x4f,
  camera_pos: vec3f,
  time: f32,
  sun_dir: vec3f,
  time_of_day: f32,
  resolution: vec2f,
  wind: vec2f, // unit direction the wind blows towards, in world xz
  // Temporal anti-aliasing: last frame's view_proj without jitter, how far the camera
  // moved since then, a frame counter for noise, this frame's jitter (clip units) and
  // how much history to keep (0 right after a resize). Last, the frame time in seconds.
  prev_view_proj: mat4x4f,
  camera_delta: vec3f,
  frame_index: f32,
  jitter: vec2f,
  history_weight: f32,
  delta_time: f32,
  // The pools of the two oases nearest to the camera: xy = the middle (world xz), z = height
  // of the water, w = radius of the basin as its outline measures it (0 when there is none).
  pools: array<vec4f, 2>,
  // Rings spreading over the water from the walker's latest steps in it: xy = where they
  // started (world xz), z = when (as `time`), w = their strength (0 = none).
  rings: array<vec4f, 4>,
}
