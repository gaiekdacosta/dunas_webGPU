// Structures (stone, cloth, wood, palms) into the G-buffer. Requires STRUCTURE_SIGHT,
// frame.wgsl, the detail noise helper and structures/vertex.wgsl to be prepended.

@group(0) @binding(1) var detail_tex: texture_2d<f32>;
@group(0) @binding(2) var detail_sampler: sampler;

// Grain of stone, cloth and bark: how much it varies the color and tilts the surface,
// and the distance at which it has faded out.
const GRAIN_TONE = 0.16;
const GRAIN_TILT = 0.22;
const GRAIN_REACH = 70.0;

struct VsOut {
  @builtin(position) position: vec4f,
  @location(0) world: vec3f,
  @location(1) normal: vec3f,
  @location(2) color: vec4f,
  @location(3) extra: vec4f,
}

@vertex
fn vs(in: StructureVertex) -> VsOut {
  var out: VsOut;
  out.world = swayed(in.position, in.extra.r);
  out.position = frame.view_proj * vec4f(out.world - frame.camera_pos, 1.0);
  out.normal = in.normal;
  out.color = in.color;
  out.extra = in.extra;
  return out;
}

struct GBuffer {
  @location(0) albedo: vec4f, // rgb albedo, a roughness
  @location(1) normal: vec4f, // xyz world-space normal; a: 0, which marks what is not sand (-2 is the player's arm, see player/arm.wgsl)
}

@fragment
fn fs(in: VsOut) -> GBuffer {
  var out: GBuffer;
  let to_camera = frame.camera_pos - in.world;
  let distance = length(to_camera);
  // A structure comes into view out of the dust a few pixels at a time, different ones every
  // frame, so anti-aliasing shows it fading in.
  let shown = 1.0 - smoothstep(STRUCTURE_SIGHT.x, STRUCTURE_SIGHT.y, distance);
  if (fract(52.9829189 * fract(dot(in.position.xy + 5.588238 * frame.frame_index, vec2f(0.06711056, 0.00583715)))) >= shown) {
    discard;
  }
  var n = normalize(in.normal);
  // Cloth and leaves are seen from both sides.
  if (dot(n, to_camera) < -0.2 * distance) {
    n = -n;
  }

  // Grain and weathering, so nothing reads as a flat color: a fine one that also roughens
  // the surface, and broad stains.
  // Cloth and leaves, which the wind moves, are much smoother than stone and wood.
  let rough = 1.0 - 0.7 * step(0.01, in.extra.r);
  let near = (1.0 - smoothstep(0.3 * GRAIN_REACH, GRAIN_REACH, distance)) * rough;
  let grain = detail_noise(detail_tex, detail_sampler, (in.world.xz + in.world.y * vec2f(0.7, 1.3)) * 3.1);
  let stain = detail_noise(detail_tex, detail_sampler, (in.world.xz + in.world.y * vec2f(0.37, 0.21)) * 0.33).r;
  let tilt = vec3f(grain.g, 0.5 * (grain.g + grain.b), grain.b);
  n = normalize(n - (tilt - n * dot(tilt, n)) * (GRAIN_TILT * near));
  let tone = 1.0 + GRAIN_TONE * (grain.r * near + (0.3 + 0.4 * rough) * stain);

  out.albedo = vec4f(in.color.rgb * tone * in.extra.b, in.color.a);
  out.normal = vec4f(n, 0.0);
  return out;
}
