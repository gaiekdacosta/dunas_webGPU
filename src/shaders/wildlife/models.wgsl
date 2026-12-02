// Models made in Blender that are placed one by one instead of being built into a site:
// the mountain ranges on the horizon, the eagles, the snakes and the relics. Into the G-buffer and into
// the shadow cascades. Requires frame.wgsl, the detail noise helper and the MODEL_* constants
// (render/wildlife.pass.ts) to be prepended.

const KIND_MOUNTAIN = 0u;
const KIND_EAGLE = 1u;
const KIND_SNAKE = 2u;
const KIND_RELIC = 3u;

struct Placed {
  model: mat4x4f, // model space to world, relative to the camera
  // Eagle: x, y = how far the wing is raised at the shoulder and bent again at the wrist, in
  // radians; z = how far the tips of the feathers curl up, in meters.
  // Snake: x = its first point in `spine`.
  pose: vec4f,
}

struct Models {
  kind: u32,
  // Eagle: x, y = distance from the middle of the body to the shoulder and to the wrist, in meters.
  // Snake: x = length of the model, in meters; y = how much bigger than the model it is drawn.
  shape: vec4f,
  placed: array<Placed, MODEL_PLACES>,
  // The bodies of the snakes: MODEL_SPINE_POINTS points each, from head to tail, in world
  // space relative to the camera.
  spine: array<vec4f, MODEL_SPINE_TOTAL>,
}

struct CascadeDraw {
  light_view_proj: mat4x4f,
  first_level: u32, // used by the terrain only
}

@group(0) @binding(0) var<uniform> models: Models;
@group(0) @binding(1) var detail_tex: texture_2d<f32>;
@group(0) @binding(2) var detail_sampler: sampler;
@group(0) @binding(3) var<uniform> frame: Frame;
@group(1) @binding(0) var<uniform> cascade: CascadeDraw;

// Values of the normal's alpha that mark a pixel as something that moves by itself (see
// taa.wgsl) and as bare metal that stands still (see lighting.wgsl).
const MOVING = -1.0;
const METAL = -0.25;
// Rock of the mountains: thickness of its layers and size of its stains, in meters, and how
// much each varies the color.
const STRATA_THICKNESS = 45.0;
const STRATA_TONE = 0.2;
const STAIN_SIZE = 420.0;
const STAIN_TONE = 0.1;
// Scales of the snake: their length in meters, the rows of them around the body, how dark
// the skin between them is and how much smoother a scale is than that skin.
const SCALE_LENGTH = 0.0042;
const SCALE_ROWS = 22.0;
const SCALE_GAP = 0.4;
const SCALE_SHEEN = 0.2;

// The vertex layout of world/mesh.ts, in model space.
struct ModelVertex {
  @location(0) position: vec3f,
  @location(1) normal: vec3f,
  @location(2) color: vec4f, // rgb albedo, a roughness
  @location(3) extra: vec4f, // r: how freely it flexes (a relic: 1 where it is gold), b: share of the light that reaches it
}

// A vertex where the animal's pose leaves it, still in model space.
struct Posed {
  position: vec3f,
  normal: vec3f,
}

// The wings of the eagle are modeled flat: each is raised about the shoulder and bent again
// at the wrist, and the tips of the feathers curl up with the load.
fn eagle_pose(in: ModelVertex, pose: vec4f) -> Posed {
  var out: Posed;
  out.position = in.position;
  out.normal = in.normal;
  let side = sign(in.position.z);
  let reach = abs(in.position.z) - models.shape.x;
  if (reach > 0.0) {
    let arm = models.shape.y - models.shape.x;
    let hand = max(reach - arm, 0.0);
    let raised = pose.x;
    let bent = pose.x + pose.y;
    let angle = select(raised, bent, hand > 0.0);
    let c = cos(angle);
    let s = sin(angle);
    let out_z = min(reach, arm) * cos(raised) + hand * cos(bent) - in.position.y * s;
    let out_y = min(reach, arm) * sin(raised) + hand * sin(bent) + in.position.y * c;
    out.position = vec3f(in.position.x, out_y, side * (models.shape.x + out_z));
    let nz = side * in.normal.z;
    out.normal = vec3f(in.normal.x, nz * s + in.normal.y * c, side * (nz * c - in.normal.y * s));
  }
  out.position.y += in.extra.r * in.extra.r * pose.z;
  return out;
}

fn spine_point(first: u32, index: i32) -> vec3f {
  return models.spine[first + u32(clamp(index, 0, MODEL_SPINE_POINTS - 1))].xyz;
}

// The snake is modeled straight, its head at the origin and its body along -x: it is bent
// along a smooth curve through the points of its spine. Returns world space, relative to the camera.
fn snake_pose(in: ModelVertex, pose: vec4f) -> Posed {
  let first = u32(pose.x);
  let along = clamp(-in.position.x / models.shape.x, 0.0, 1.0) * f32(MODEL_SPINE_POINTS - 1);
  let index = min(i32(along), MODEL_SPINE_POINTS - 2);
  let t = along - f32(index);
  let p0 = spine_point(first, index - 1);
  let p1 = spine_point(first, index);
  let p2 = spine_point(first, index + 1);
  let p3 = spine_point(first, index + 2);
  // Catmull-Rom: the curve and its direction, which runs from the head to the tail.
  let a = 2.0 * p1;
  let b = p2 - p0;
  let c = 2.0 * p0 - 5.0 * p1 + 4.0 * p2 - p3;
  let d = -p0 + 3.0 * p1 - 3.0 * p2 + p3;
  let center = 0.5 * (a + b * t + c * t * t + d * t * t * t);
  let ahead = -normalize(b + 2.0 * c * t + 3.0 * d * t * t);
  let side = normalize(cross(ahead, vec3f(0.0, 1.0, 0.0)));
  let up = cross(side, ahead);
  var out: Posed;
  out.position = center + (up * in.position.y + side * in.position.z) * models.shape.y;
  out.normal = ahead * in.normal.x + up * in.normal.y + side * in.normal.z;
  return out;
}

// A vertex in world space, relative to the camera.
fn placed_vertex(in: ModelVertex, instance: u32) -> Posed {
  let place = models.placed[instance];
  if (models.kind == KIND_SNAKE) {
    return snake_pose(in, place.pose);
  }
  var posed: Posed;
  posed.position = in.position;
  posed.normal = in.normal;
  if (models.kind == KIND_EAGLE) {
    posed = eagle_pose(in, place.pose);
  }
  var out: Posed;
  out.position = (place.model * vec4f(posed.position, 1.0)).xyz;
  out.normal = (place.model * vec4f(posed.normal, 0.0)).xyz;
  return out;
}

struct VsOut {
  @builtin(position) position: vec4f,
  @location(0) rel: vec3f,          // world, relative to the camera
  @location(1) normal: vec3f,       // world
  @location(2) color: vec4f,
  @location(3) local: vec3f,        // model space, as modeled
  @location(4) local_normal: vec3f,
  @location(5) light: f32,
  @location(6) flex: f32,
}

@vertex
fn vs(in: ModelVertex, @builtin(instance_index) instance: u32) -> VsOut {
  let placed = placed_vertex(in, instance);
  var out: VsOut;
  out.rel = placed.position;
  out.position = frame.view_proj * vec4f(placed.position, 1.0);
  out.normal = placed.normal;
  out.color = in.color;
  out.local = in.position;
  out.local_normal = in.normal;
  out.light = in.extra.b;
  out.flex = in.extra.r;
  return out;
}

@vertex
fn vs_shadow(in: ModelVertex, @builtin(instance_index) instance: u32) -> @builtin(position) vec4f {
  return cascade.light_view_proj * vec4f(placed_vertex(in, instance).position, 1.0);
}

struct GBuffer {
  @location(0) albedo: vec4f, // rgb albedo, a roughness
  @location(1) normal: vec4f, // xyz world-space normal; a: 0 for what stands still, METAL for gold, MOVING for the animals
}

@fragment
fn fs(in: VsOut) -> GBuffer {
  // Along the snake and around it, in scales; measured here because derivatives cannot be taken inside a branch.
  let scale_at = vec2f(-in.local.x / SCALE_LENGTH, atan2(in.local_normal.z, in.local_normal.y) / 6.2831853 * SCALE_ROWS);
  let scale_span = fwidth(scale_at.x) + abs(dpdy(scale_at.y)) + abs(dpdx(scale_at.y));

  var n = normalize(in.normal);
  // Feathers are seen from both sides.
  if (dot(n, in.rel) > 0.2 * length(in.rel)) {
    n = -n;
  }
  var albedo = in.color.rgb;
  var roughness = in.color.a;
  var marker = MOVING;

  if (models.kind == KIND_MOUNTAIN) {
    marker = 0.0;
    // Layers of rock show on the steep faces, bent a little; stains spread over everything.
    let steep = 1.0 - smoothstep(0.45, 0.8, normalize(in.local_normal).y);
    let bend = detail_noise(detail_tex, detail_sampler, in.local.xz / 260.0).r;
    let strata = detail_noise(detail_tex, detail_sampler, vec2f(in.local.y / STRATA_THICKNESS + 1.8 * bend, dot(in.local.xz, vec2f(0.0011, 0.0007)))).r;
    let stain = detail_noise(detail_tex, detail_sampler, in.local.xz / STAIN_SIZE + 9.0).a;
    albedo *= 1.0 + STRATA_TONE * steep * strata + STAIN_TONE * stain;
  } else if (models.kind == KIND_SNAKE) {
    // Rows of scales, every other one half a scale behind: each a shiny shield with dull
    // dark skin showing around it. Too far to tell them apart they melt into their average.
    let row = floor(scale_at.y);
    let cell = fract(vec2f(scale_at.x + 0.5 * (row - 2.0 * floor(row * 0.5)), scale_at.y)) - 0.5;
    let rim = smoothstep(0.3, 0.5, abs(cell.x) + abs(cell.y));
    let seen = 1.0 - smoothstep(0.35, 0.9, scale_span);
    let gap = mix(0.25, rim, seen);
    albedo *= 1.0 - SCALE_GAP * gap;
    roughness = clamp(roughness + SCALE_SHEEN * (gap - 0.5), 0.05, 1.0);
  } else if (models.kind == KIND_RELIC) {
    marker = select(0.0, METAL, in.flex > 0.5);
  }

  var out: GBuffer;
  out.albedo = vec4f(albedo * in.light, roughness);
  out.normal = vec4f(n, marker);
  return out;
}
