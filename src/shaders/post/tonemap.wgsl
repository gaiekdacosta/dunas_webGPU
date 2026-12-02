// HDR scene color to the display: bloom, metered exposure, a light grade, the ACES
// filmic curve, sRGB encoding and film grain.

@group(0) @binding(0) var<uniform> frame: Frame;
@group(0) @binding(1) var hdr: texture_2d<f32>;
@group(0) @binding(2) var bloom: texture_2d<f32>;
@group(0) @binding(3) var bloom_sampler: sampler;
@group(0) @binding(4) var<storage, read> metering: Metering;

// Written by the exposure pass (exposure.wgsl).
struct Metering {
  compensation: f32,
}

// The eyes the scene is seen through, while the survivor comes to (player/waking.ts).
struct Eyes {
  lids: f32,  // 0 shut .. 1 open
  glow: f32,  // light through the shut eyelids, 0..1
  blur: f32,  // out of focus, 0..1
  ghost: f32, // double vision, 0..1
  glare: f32, // how much brighter than normal the world looks: 1 once adapted
}
@group(0) @binding(5) var<uniform> eyes: Eyes;

// Share of the image replaced by its blurred version: light scattered in the lens.
const BLOOM_STRENGTH = 0.05;
// Grain amplitude in display units; it also dithers away banding in the sky gradient.
const GRAIN = 0.012;

// ACES fitted curve (Stephen Hill): sRGB -> ACES AP1, RRT+ODT fit, back to sRGB.
fn aces(color: vec3f) -> vec3f {
  let input = mat3x3f(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777);
  let output = mat3x3f(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602);
  let v = input * color;
  let a = v * (v + 0.0245786) - 0.000090537;
  let b = v * (0.983729 * v + 0.4329510) + 0.238081;
  return clamp(output * (a / b), vec3f(0.0), vec3f(1.0));
}

fn srgb_encode(c: vec3f) -> vec3f {
  return select(1.055 * pow(c, vec3f(1.0 / 2.4)) - 0.055, c * 12.92, c <= vec3f(0.0031308));
}

// Night vision: in dim light the eye loses color and leans towards blue (the Purkinje shift).
fn night_vision(color: vec3f) -> vec3f {
  let night = 1.0 - smoothstep(-0.12, 0.0, frame.sun_dir.y);
  let luma = dot(color, vec3f(0.2126, 0.7152, 0.0722));
  return mix(color, luma * vec3f(0.66, 0.82, 1.08), 0.6 * night);
}

// A light film look: a touch more color, shadows leaning cool and highlights warm.
fn grade(color: vec3f) -> vec3f {
  let luma = dot(color, vec3f(0.2126, 0.7152, 0.0722));
  let vivid = max(mix(vec3f(luma), color, 1.08), vec3f(0.0));
  return vivid * mix(vec3f(0.96, 1.0, 1.06), vec3f(1.03, 1.0, 0.96), smoothstep(0.02, 0.7, luma));
}

// One level of the bloom chain by itself: the scene at 1/2^(level + 1) of its size. Every
// mip of the chain holds its own level plus all the coarser ones.
fn chain_level(uv: vec2f, level: f32) -> vec3f {
  let own = textureSampleLevel(bloom, bloom_sampler, uv, level).rgb;
  let coarser = textureSampleLevel(bloom, bloom_sampler, uv, level + 1.0).rgb;
  return max(own - coarser * step(level, BLOOM_LEVELS - 1.5), vec3f(0.0));
}

// The scene out of focus by `amount` (0..1), for free: the blur is what bloom already made.
fn defocused(uv: vec2f, amount: f32) -> vec3f {
  let depth = amount * 3.0;
  let sharp = textureSampleLevel(hdr, bloom_sampler, uv, 0.0).rgb;
  if (depth <= 1.0) {
    return mix(sharp, chain_level(uv, 0.0), depth);
  }
  let level = floor(depth) - 1.0;
  return mix(chain_level(uv, level), chain_level(uv, level + 1.0), fract(depth));
}

// The scene as dazed eyes see it: out of focus, and twice, the two images apart.
fn dazed(uv: vec2f) -> vec3f {
  let apart = eyes.ghost * vec2f(DAZE_GHOST, 0.35 * DAZE_GHOST);
  return 0.5 * (defocused(uv + apart, eyes.blur) + defocused(uv - apart, eyes.blur));
}

// How much of the view the eyelids leave open at a point, 0..1: an almond that widens from
// the middle, the upper lid travelling farther than the lower, both far out of focus.
fn eyelids(uv: vec2f) -> f32 {
  let p = uv * 2.0 - 1.0; // y down
  let gap = 2.6 * pow(eyes.lids, 1.4) * (1.0 - 0.55 * p.x * p.x);
  let soft = 0.12 + 0.3 * eyes.lids;
  // Half shut, the upper lid ends in lashes: thin, out of focus, fanning out.
  let fan = p.x * (1.0 + 0.25 * (p.y + 1.25 * gap));
  let lashes = 0.035 * (0.6 + 0.4 * sin(fan * 31.0)) * (1.0 - eyes.lids) * pow(0.5 + 0.5 * sin(fan * 120.0 + 5.0 * sin(fan * 13.0)), 10.0);
  let upper = smoothstep(0.0, soft, p.y - 0.06 + 1.25 * gap - lashes);
  let lower = smoothstep(0.0, soft, 0.75 * gap - p.y + 0.06);
  return upper * lower;
}

// White noise in 0..1 that changes every frame.
fn grain(pixel: vec2f) -> f32 {
  let p = pixel + frame.frame_index * vec2f(37.0, 17.0);
  return fract(sin(dot(p, vec2f(12.9898, 78.233))) * 43758.5453);
}

@fragment
fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let uv = pos.xy / frame.resolution;
  var color = textureLoad(hdr, vec2i(pos.xy), 0).rgb;
  if (eyes.blur > 0.0 || eyes.ghost > 0.0) {
    color = dazed(uv);
  }
  // The bloom chain accumulates all its levels, so it is averaged before blending in.
  let glow = textureSampleLevel(bloom, bloom_sampler, uv, 0.0).rgb / BLOOM_LEVELS;
  color = mix(color, glow, BLOOM_STRENGTH) * metering.compensation * eyes.glare;
  if (eyes.lids < 1.0) {
    // Shut eyelids are not black in daylight: a little of it comes through, red.
    let outside = textureSampleLevel(bloom, bloom_sampler, vec2f(0.5), BLOOM_LEVELS - 1.0).rgb * metering.compensation;
    let lid = dot(outside, vec3f(0.2126, 0.7152, 0.0722)) * DAZE_LID_LIGHT * eyes.glow;
    color = mix(lid, color, eyelids(uv));
  }

  let display = srgb_encode(aces(grade(night_vision(color))));
  // Grain is strongest in the mid tones, as on film.
  let luma = dot(display, vec3f(0.2126, 0.7152, 0.0722));
  return vec4f(display + (grain(pos.xy) - 0.5) * GRAIN * (1.0 - 0.6 * abs(luma * 2.0 - 1.0)), 1.0);
}
