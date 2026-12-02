// GPU mirror of duneHeight() in world/noise.ts. Keep both in sync.

struct World {
  wind: vec2f,
  dune_wavelength: f32,
  dune_height: f32,
  seed: u32,
}

// Size of the dune seas (and the corridors between them) and of the regions of each
// dune type, in dune wavelengths.
const SEA_SCALE = 5.7;
const REGION_SCALE = 16.7;

// Smaller swells that ride on the flanks of the dunes: crest spacing and height, in meters.
const SWELL_WAVELENGTH = 34.0;
const SWELL_HEIGHT = 0.9;

// Tangent of the slip-face slope dunes are built for.
const REPOSE = 0.58;

// Like min(), but blends the two values over a band of width k instead of creasing.
fn smooth_min(a: vec2f, b: vec2f, k: vec2f) -> vec2f {
  let h = max(k - abs(a - b), vec2f(0.0)) / k;
  return min(a, b) - h * h * k * 0.25;
}

// Dune cross-section over one wavelength: gentle windward ramp, crest, steep lee.
// The crest is rounded over `round` (in wavelengths) to each side, so a mesh or a
// normal map of that resolution can follow it without zigzagging. Every height
// function here returns two heights at once: x rounded for the normals, y for the mesh.
fn ridge(phase: f32, lee: f32, round: vec2f) -> vec2f {
  let t = phase - floor(phase);
  let s = min(t / (1.0 - lee), 1.0);
  let windward = s * s * (3.0 - 2.0 * s); // stays at the top past the crest
  let r = (1.0 - t) / lee; // above 1 before the crest
  let leeward = r * (0.85 + 0.15 * r);
  return smooth_min(vec2f(windward), vec2f(leeward), max(1.15 * round / lee, vec2f(1e-6)));
}

// One family of parallel dunes migrating along `dir`. `bend` advances the phase to curve crests.
fn dune_field(p: vec2f, dir: vec2f, wavelength: f32, height: f32, amp: f32, bend: f32, seed: u32, rounding: vec2f) -> vec2f {
  let warp = fbm(p * (1.0 / (wavelength * 2.6)), 2u, seed + 11u) * 0.7;
  let phase = dot(p, dir) / wavelength + warp + bend;
  let h = height * amp * (0.55 + 0.45 * hash01(vec2i(i32(floor(phase)), 0), seed + 23u));
  let lee = clamp((1.15 * h) / (wavelength * REPOSE), 0.02, 0.5);
  return h * ridge(phase, lee, rounding / wavelength);
}

// Swells a few tens of meters long, 0..1: they fill the gap between the wind ripples and
// the dunes, so a flank is never a featureless ramp. Taller in some patches than in others.
fn swell(p: vec2f, dir: vec2f, seed: u32) -> f32 {
  let a = (dot(p, dir) / SWELL_WAVELENGTH + fbm(p * (1.0 / (SWELL_WAVELENGTH * 2.6)), 2u, seed) * 0.8) * 6.2831853;
  let cover = smoothstep(-0.3, 0.3, gnoise(p / (SWELL_WAVELENGTH * 4.0), seed + 5u));
  return (0.5 + 0.5 * sin(a - 0.5 * sin(a))) * cover;
}

// 0 in flat interdune corridors (where oases may appear), 1 inside dune seas.
fn dune_amp(p: vec2f, w: World) -> f32 {
  return smoothstep(-0.12, 0.22, fbm(p / (w.dune_wavelength * SEA_SCALE), 2u, w.seed + 101u));
}

// `rounding`: how far crests are rounded to each side, in meters (x for the normals, y for the mesh).
fn dune_height(p: vec2f, w: World, rounding: vec2f) -> vec2f {
  let seed = w.seed;
  let wavelength = w.dune_wavelength;
  let height = w.dune_height;

  let base = fbm(p / 5200.0, 3u, seed + 1u) * 110.0;
  let amp = dune_amp(p, w);
  if (amp <= 0.0) {
    return vec2f(base);
  }

  let biome = fbm(p / (wavelength * REGION_SCALE), 2u, seed + 201u);
  let w_star = smoothstep(0.16, 0.38, biome);
  let w_barchan = 1.0 - smoothstep(-0.38, -0.16, biome);
  let w_trans = 1.0 - w_star - w_barchan;

  var dunes = vec2f(0.0);
  if (w_trans > 0.0) {
    dunes += w_trans * dune_field(p, w.wind, wavelength, height, amp, 0.0, seed + 301u, rounding);
  }
  if (w_barchan > 0.0) {
    // Isolated crescents: a blob both raises the dune and advances its phase,
    // so the crest sits upwind at the center and the horns trail downwind.
    let blob = smoothstep(0.05, 0.5, gnoise(p * (1.0 / (wavelength * 0.75)), seed + 401u));
    dunes += w_barchan * dune_field(p, w.wind, wavelength * 0.6, height * 0.5, amp * blob, 0.3 * blob, seed + 431u, rounding);
  }
  if (w_star > 0.0) {
    // Star dunes: two crossing dune families under converging winds.
    let c = 0.57358;
    let s = 0.81915;
    let dir_a = vec2f(w.wind.x * c - w.wind.y * s, w.wind.x * s + w.wind.y * c);
    let dir_b = vec2f(w.wind.x * c + w.wind.y * s, w.wind.y * c - w.wind.x * s);
    let a = dune_field(p, dir_a, wavelength * 1.5, height * 1.5, amp, 0.0, seed + 501u, rounding);
    let b = dune_field(p, dir_b, wavelength * 1.5, height * 1.5, amp, 0.0, seed + 601u, rounding);
    // Smooth max: no crease where the families cross. The band is capped, or the coarse
    // levels would lift whole regions by meters.
    dunes += w_star * -smooth_min(-a, -b, clamp(rounding, vec2f(1e-6), vec2f(3.0)));
  }
  // Swells cross the main wind at a slight angle; levels too coarse to draw them leave them out.
  let swells = vec2f(1.0) - smoothstep(vec2f(SWELL_WAVELENGTH / 12.0), vec2f(SWELL_WAVELENGTH / 5.0), rounding);
  if (any(swells > vec2f(0.0))) {
    let dir = vec2f(w.wind.x * 0.93969 - w.wind.y * 0.34202, w.wind.x * 0.34202 + w.wind.y * 0.93969);
    dunes += swells * (amp * SWELL_HEIGHT * swell(p, dir, seed + 801u));
  }
  return vec2f(base) + dunes + gnoise(p / 45.0, seed + 701u) * 0.5 * amp;
}
