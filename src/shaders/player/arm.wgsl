// The player's forearm into the G-buffer: its hand and wristwatch, or the hand cupped around
// the compass. Requires frame.wgsl, the detail noise helper and the DIAL_* and PART_*
// constants (render/arm.pass.ts) to be prepended.

struct Arm {
  model: mat4x4f,   // arm space to world, relative to the camera
  key_light: vec3f, // towards the light that casts shadows, in world space
  needle: f32,      // compass: angle of the needle on the dial, from the fingers (+x) towards the thumb (+z)
  face: vec4f,      // compass: the middle of the dial, in arm space, and its radius
  hinge: vec3f,     // compass: the lid turns about the line through (x, y) parallel to z; z = how far it has turned
}

// The vertex layout of world/mesh.ts, in arm space.
struct ArmVertex {
  @location(0) position: vec3f,
  @location(1) normal: vec3f,
  @location(2) color: vec4f, // rgb albedo, a roughness
  @location(3) extra: vec4f, // r: part of the compass it belongs to (0: none), b: share of the light that reaches it
}

@group(0) @binding(0) var<uniform> frame: Frame;
@group(0) @binding(1) var<uniform> arm: Arm;
@group(0) @binding(2) var detail_tex: texture_2d<f32>;
@group(0) @binding(3) var detail_sampler: sampler;

const TAU = 6.2831853;
// Values of the normal's alpha that mark a pixel as carried by the player (see taa.wgsl), the
// second for bare metal (see lighting.wgsl).
const HELD = -2.0;
const HELD_METAL = -3.0;
// Weave of the cloth and grain of the skin: noise units per meter, and how much they
// vary the color and tilt the surface.
const GRAIN_SCALE = 1400.0;
const GRAIN_TONE = 0.1;
const GRAIN_TILT = 0.08;
// The crystal over the watch face is what the light glints on.
const CRYSTAL_ROUGHNESS = 0.12;
const FACE_COLOR = vec3f(0.028, 0.03, 0.033);
const PAINT_COLOR = vec3f(0.82, 0.8, 0.7);
// How high the hands stand over the face, in face radii: sets how far their shadow falls.
const HAND_HEIGHT = 0.07;
// The dial of the compass: aged ivory, a rose drawn in ink and red, a needle of blued steel
// with a gilt point, on a brass pin.
const IVORY_COLOR = vec3f(0.6, 0.52, 0.37);
const INK_COLOR = vec3f(0.07, 0.05, 0.04);
const SEPIA_COLOR = vec3f(0.22, 0.15, 0.09);
const RED_COLOR = vec3f(0.36, 0.07, 0.04);
const GILT_COLOR = vec3f(0.9, 0.6, 0.1);
const BLUED_COLOR = vec3f(0.04, 0.06, 0.11);
const PIN_COLOR = vec3f(0.5, 0.36, 0.14);
// How high the needle stands over the dial, in dial radii.
const NEEDLE_HEIGHT = 0.12;

struct VsOut {
  @builtin(position) position: vec4f,
  @location(0) local: vec3f,  // arm space
  @location(1) rel: vec3f,    // world, relative to the camera
  @location(2) normal: vec3f, // world
  @location(3) color: vec4f,
  @location(4) light: f32,
  @location(5) part: f32,
}

@vertex
fn vs(in: ArmVertex) -> VsOut {
  var position = in.position;
  var normal = in.normal;
  // The lid of the compass swings open about its hinge.
  if (in.extra.r > PART_LID && in.extra.r < PART_DIAL) {
    let c = cos(arm.hinge.z);
    let s = sin(arm.hinge.z);
    let from_hinge = position.xy - arm.hinge.xy;
    position = vec3f(arm.hinge.xy + vec2f(c * from_hinge.x - s * from_hinge.y, s * from_hinge.x + c * from_hinge.y), position.z);
    normal = vec3f(c * normal.x - s * normal.y, s * normal.x + c * normal.y, normal.z);
  }
  var out: VsOut;
  out.local = position;
  out.rel = (arm.model * vec4f(position, 1.0)).xyz;
  out.position = frame.view_proj * vec4f(out.rel, 1.0);
  out.normal = (arm.model * vec4f(normal, 0.0)).xyz;
  out.color = in.color;
  out.light = in.extra.b;
  out.part = in.extra.r;
  return out;
}

// 1 between the radii `inner` and `outer`, with edges `soft` wide.
fn ring(radius: f32, inner: f32, outer: f32, soft: f32) -> f32 {
  return smoothstep(inner - soft, inner + soft, radius) * (1.0 - smoothstep(outer - soft, outer + soft, radius));
}

// Distance along the circle from `turn` (in turns) to the nearest of `count` evenly spaced marks.
fn to_mark(turn: f32, count: f32, radius: f32) -> f32 {
  return abs(fract(turn * count + 0.5) - 0.5) / count * TAU * radius;
}

// Distance to a hand: a bar from a little behind the center out to `reach`, at `angle` clockwise from 12.
fn hand_distance(p: vec2f, angle: f32, reach: f32, width: f32) -> f32 {
  let dir = vec2f(sin(angle), cos(angle));
  return length(p - dir * clamp(dot(p, dir), -0.16, reach)) - width;
}

// Distance to the nearest hand. The hour hand goes around twice a day, the minute hand 24 times.
fn hands_distance(p: vec2f) -> f32 {
  let hours = fract(frame.time_of_day * 2.0) * TAU;
  let minutes = fract(frame.time_of_day * 24.0) * TAU;
  return min(min(hand_distance(p, hours, 0.5, 0.05), hand_distance(p, minutes, 0.82, 0.03)), length(p) - 0.075);
}

// Color of the watch face at `p`: 12 o'clock is +y, 3 o'clock is +x and the rim is at 1.
// `soft` is the size of a pixel there; `light` points to the key light in the same frame, z out of the face.
fn dial(p: vec2f, soft: f32, light: vec3f) -> vec3f {
  let radius = length(p);
  let turn = atan2(p.x, p.y) / TAU;

  // Marks: a tick per minute, a bar per hour, longer bars at 3, 6 and 9 and a triangle at 12.
  var marks = (1.0 - smoothstep(0.007 - soft, 0.007 + soft, to_mark(turn, 60.0, radius))) * ring(radius, 0.88, 0.95, soft);
  marks = max(marks, (1.0 - smoothstep(0.022 - soft, 0.022 + soft, to_mark(turn, 12.0, radius))) * ring(radius, 0.76, 0.95, soft));
  let at_twelve = step(0.0, p.y) * step(abs(p.x), 0.3);
  marks = max(marks, (1.0 - smoothstep(0.036 - soft, 0.036 + soft, to_mark(turn, 4.0, radius))) * ring(radius, 0.64, 0.95, soft) * (1.0 - at_twelve));
  let triangle = abs(p.x) - 0.11 * (p.y - 0.62) / 0.33;
  marks = max(marks, (1.0 - smoothstep(-soft, soft, triangle)) * ring(radius, 0.62, 0.95, soft) * at_twelve);

  var color = mix(FACE_COLOR, PAINT_COLOR, marks);
  // The hands stand over the face: their shadow falls away from the light.
  let fall = -light.xy / max(light.z, 0.3) * HAND_HEIGHT;
  let shadow = (1.0 - smoothstep(-0.01, 0.04, hands_distance(p - fall))) * smoothstep(0.0, 0.15, light.z);
  color *= 1.0 - 0.65 * shadow;
  color = mix(color, PAINT_COLOR, 1.0 - smoothstep(-soft, soft, hands_distance(p)));
  // The pin that holds the hands.
  return mix(color, vec3f(0.2), 1.0 - smoothstep(0.035 - soft, 0.035 + soft, radius));
}

// 1 inside one point of a star and 0 outside. `across`: the angle from the axis of the
// point, `radius`: the distance from the middle; the point reaches `tip` and its sides
// meet those of its neighbors at `waist`, an eighth of a turn away.
fn star_point(across: f32, radius: f32, tip: f32, waist: f32, soft: f32) -> f32 {
  let slant = (tip - waist * 0.7071) / (waist * 0.7071);
  return 1.0 - smoothstep(-soft, soft, radius * (cos(across) + slant * sin(across)) - tip);
}

// Distance to the needle, a long lozenge, and how far along it the point is (-1 tail .. 1 point).
fn needle_distance(p: vec2f) -> vec2f {
  let dir = vec2f(cos(arm.needle), sin(arm.needle));
  let along = dot(p, dir) / 0.78;
  let across = abs(dot(p, vec2f(-dir.y, dir.x)));
  return vec2f(across - 0.11 * (1.0 - abs(along)), along);
}

// Color of the dial of the compass at `p`: +x is towards the fingers, +y towards the thumb
// and the rim is at 1. `soft` is the size of a pixel there; `light` points to the key light
// in the same frame, z out of the dial.
fn compass_dial(p: vec2f, soft: f32, light: vec3f) -> vec3f {
  let radius = length(p);
  let turn = atan2(p.y, p.x) / TAU;
  // Ivory gone darker towards the rim, where the damp got in.
  var color = IVORY_COLOR * (1.0 - 0.3 * smoothstep(0.45, 1.0, radius));

  // The rose: four short points between four long ones, each half dark and half left bare.
  let eighth = fract(turn * 4.0) - 0.5; // -0.5..0.5 across one point of the short star
  let short_point = star_point(abs(eighth) * TAU / 4.0, radius, 0.38, 0.13, soft);
  color = mix(color, mix(IVORY_COLOR, RED_COLOR, 0.6), short_point * smoothstep(-soft, soft, eighth * radius));
  let quarter = fract(turn * 4.0 + 0.5) - 0.5;
  let long_point = star_point(abs(quarter) * TAU / 4.0, radius, 0.62, 0.14, soft);
  color = mix(color, mix(IVORY_COLOR, SEPIA_COLOR, smoothstep(-soft, soft, quarter * radius)), long_point);
  // Its outline, two circles around it and the marks between them: one every five degrees, longer every fifteen.
  let outline = max(long_point * (1.0 - star_point(abs(quarter) * TAU / 4.0, radius, 0.59, 0.12, soft)), ring(radius, 0.775, 0.79, soft));
  var marks = max(outline, ring(radius, 0.925, 0.945, soft));
  marks = max(marks, (1.0 - smoothstep(0.006 - soft, 0.006 + soft, to_mark(turn, 72.0, radius))) * ring(radius, 0.86, 0.925, soft));
  marks = max(marks, (1.0 - smoothstep(0.011 - soft, 0.011 + soft, to_mark(turn, 24.0, radius))) * ring(radius, 0.8, 0.925, soft));
  color = mix(color, INK_COLOR, marks);

  // The needle stands over the dial: its shadow falls away from the light.
  let fall = -light.xy / max(light.z, 0.3) * NEEDLE_HEIGHT;
  let shadow = (1.0 - smoothstep(-0.02, 0.05, needle_distance(p - fall).x)) * smoothstep(0.0, 0.15, light.z);
  color *= 1.0 - 0.6 * shadow;
  let needle = needle_distance(p);
  // A dark edge keeps it apart from the rose under it.
  color = mix(color, INK_COLOR, 1.0 - smoothstep(0.02 - soft, 0.02 + soft, needle.x));
  color = mix(color, mix(BLUED_COLOR, GILT_COLOR, smoothstep(-soft, soft, needle.y)), 1.0 - smoothstep(-soft, soft, needle.x));
  // The pin it turns on.
  return mix(color, PIN_COLOR, 1.0 - smoothstep(0.075 - soft, 0.075 + soft, radius));
}

struct GBuffer {
  @location(0) albedo: vec4f, // rgb albedo, a roughness
  @location(1) normal: vec4f, // xyz world-space normal, a: HELD or HELD_METAL
}

@fragment
fn fs(in: VsOut) -> GBuffer {
  // Position on the watch face, in face radii; measured here because derivatives cannot be taken inside a branch.
  let on_face = vec2f(in.local.x, -in.local.z) / DIAL_RADIUS;
  let soft = 0.7 * (fwidth(on_face.x) + fwidth(on_face.y));
  // The same on the dial of the compass.
  let on_dial = (in.local.xz - arm.face.xz) / max(arm.face.w, 1e-6);
  let dial_soft = 0.7 * (fwidth(on_dial.x) + fwidth(on_dial.y));

  var n = normalize(in.normal);
  // Seen from the inside (the opening of the sleeve), a surface is lit on that side.
  if (dot(n, in.rel) > 0.2 * length(in.rel)) {
    n = -n;
  }

  var out: GBuffer;
  if (abs(in.local.y - DIAL_HEIGHT) < 1e-4 && length(in.local.xz) < DIAL_RADIUS) {
    // The key light in the frame of the face: x to 3 o'clock, y to 12, z out of it.
    let light = vec3f(dot(arm.model[0].xyz, arm.key_light), -dot(arm.model[2].xyz, arm.key_light), dot(arm.model[1].xyz, arm.key_light));
    out.albedo = vec4f(dial(on_face, soft, light), CRYSTAL_ROUGHNESS);
    out.normal = vec4f(n, HELD);
    return out;
  }

  if (in.part > PART_DIAL) {
    // The key light in the frame of the dial: x to the fingers, y to the thumb, z out of it.
    let light = vec3f(dot(arm.model[0].xyz, arm.key_light), dot(arm.model[2].xyz, arm.key_light), -dot(arm.model[1].xyz, arm.key_light));
    out.albedo = vec4f(compass_dial(on_dial, dial_soft, light), CRYSTAL_ROUGHNESS);
    out.normal = vec4f(n, HELD);
    return out;
  }

  // Grain fixed to the arm, only on the roughest material: the weave of the cloth. Skin, leather and steel stay smooth.
  let rough = smoothstep(0.6, 0.95, in.color.a);
  let grain = detail_noise(detail_tex, detail_sampler, (in.local.xz + in.local.y * vec2f(0.7, 1.3)) * GRAIN_SCALE);
  let tilt = (arm.model * vec4f(grain.g, 0.5 * (grain.g + grain.b), grain.b, 0.0)).xyz;
  n = normalize(n - (tilt - n * dot(tilt, n)) * (GRAIN_TILT * rough));
  out.albedo = vec4f(in.color.rgb * (1.0 + GRAIN_TONE * grain.r * rough) * in.light, in.color.a);
  // The brass of the compass is bare metal: its color is the color of its reflections.
  out.normal = vec4f(n, select(HELD, HELD_METAL, in.part > PART_BRASS));
  return out;
}
