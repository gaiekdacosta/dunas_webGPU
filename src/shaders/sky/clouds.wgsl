// Fair-weather clouds: a layer of heaps with flat bases and lumpy domed tops, walked through
// along the line of sight, lit by the key light, the sky and the sand below (where they
// stand and what they shade is in sky/cloud-cover.wgsl). Distances in kilometers.
// Requires frame.wgsl, atmosphere.wgsl, the detail noise helper, the CLOUD_* constants
// (config/clouds.ts) and sky/cloud-cover.wgsl to be prepended, and uses `detail_tex`,
// `detail_sampler`, `transmittance_lut`, `lut_sampler`, `scene_light` and sky_irradiance()
// of the shader it is included in.

// How far into a cloud its density builds up, from the top and from the base, as shares of the layer.
const CLOUD_SKIN = vec2f(0.09, 0.06);
// How far towards the light the cloud is probed for what shades a point, in km.
const CLOUD_LIGHT_REACH = 0.25;
// How sharply a cloud throws light on past it: the bright rim of one in front of the sun.
const CLOUD_FORWARD = 0.75;
// Below this height over the horizon (as a sine) there are none: dust hides them there.
const CLOUD_HORIZON = vec2f(0.03, 0.14);

// How high the cloud stands over a point with that cover: 0 none .. 1 the highest tops.
// Steep at the rim, as the sides of a heap are.
fn cloud_top(cover: f32) -> f32 {
  return pow(clamp(cover, 0.0, 1.0), 0.6);
}

// Distance to a shell of the atmosphere from inside it, at radius r looking along zenith cosine mu.
fn shell_distance(r: f32, mu: f32, shell: f32) -> f32 {
  return -r * mu + sqrt(max(r * r * (mu * mu - 1.0) + shell * shell, 0.0));
}

struct Clouds {
  light: vec3f, // what they send to the eye, before the air in between
  cover: f32,   // share of what is behind them that they hide
}

// The clouds along a line of sight from the camera (at radius r). `jitter`: 0..1, moves the
// samples from pixel to pixel and frame to frame so their spacing does not show.
fn clouds(dir: vec3f, r: f32, jitter: f32) -> Clouds {
  var out: Clouds;
  out.light = vec3f(0.0);
  out.cover = 0.0;
  let shown = smoothstep(CLOUD_HORIZON.x, CLOUD_HORIZON.y, dir.y);
  if (shown <= 0.0) {
    return out;
  }
  let enter = shell_distance(r, dir.y, R_GROUND + CLOUD_BASE);
  let leave = shell_distance(r, dir.y, R_GROUND + CLOUD_TOP);
  let stride = (leave - enter) / f32(CLOUD_STEPS);
  let thickness = CLOUD_TOP - CLOUD_BASE;

  let light_dir = scene_light.key_dir;
  let key = scene_light.key_illuminance * sample_lut(transmittance_lut, lut_sampler, R_GROUND + 0.5 * (CLOUD_BASE + CLOUD_TOP), light_dir.y);
  let sky_light = sky_irradiance(vec3f(0.0, 1.0, 0.0)) / PI;
  // The sand below is bright: it lights the bases from underneath.
  let sand_light = GROUND_ALBEDO / PI * scene_light.key_color * max(light_dir.y, 0.0);
  let g = CLOUD_FORWARD;
  let forward = (1.0 - g * g) / (4.0 * PI * pow(1.0 + g * g - 2.0 * g * dot(dir, light_dir), 1.5));
  let slant = thickness / max(abs(light_dir.y), 0.2);
  let eye = frame.camera_pos.xz * 0.001;
  let lean = vec2f(0.25, 0.15);

  var through = 1.0;
  var before = 0.0;        // density at the sample before this one
  var inside_before = 0.0; // and how far under the top it was
  for (var i = 0u; i <= CLOUD_STEPS; i++) {
    // The first and the last sample sit on the faces of the layer, where there is no cloud left.
    let p = dir * (enter + clamp(f32(i) - 1.0 + jitter, 0.0, f32(CLOUD_STEPS)) * stride);
    let xz = eye + p.xz;
    let h = (length(vec3f(p.x, r + p.y, p.z)) - R_GROUND - CLOUD_BASE) / thickness;
    let cover = cloud_cover(xz, true, lean * h);
    let under = cloud_top(cover) - h; // how far under the top, as a share of the layer
    let density = clamp(under / CLOUD_SKIN.x, 0.0, 1.0) * smoothstep(0.0, CLOUD_SKIN.y, h);
    // Positive inside a cloud, and changing evenly across its side and its top.
    let inside = min(cover, under);
    // Where the line of sight goes in or out of a cloud between two samples, only the part
    // of the way that is inside counts: the outline does not jump from sample to sample.
    var share = 1.0;
    if (inside * inside_before < 0.0) {
      share = max(inside, inside_before) / abs(inside - inside_before);
    }
    let piece = 0.5 * (before + density) * share;
    before = density;
    inside_before = inside;
    if (i == 0u || piece <= 0.0) {
      continue;
    }
    // How much cloud the light crossed to get here: what is straight above along its way (or
    // below, when it comes from under the horizon), unless it came in through the side.
    var crossed = select(h, max(under, 0.0), light_dir.y > 0.0) * slant;
    let beside = xz + light_dir.xz * CLOUD_LIGHT_REACH;
    let inside_there = cloud_top(cloud_cover(beside, false, vec2f(0.0))) - (h + light_dir.y * CLOUD_LIGHT_REACH / thickness);
    if (inside_there < 0.0) {
      crossed = min(crossed, CLOUD_LIGHT_REACH * max(under, 0.0) / (max(under, 0.0) - inside_there));
    }
    let depth = crossed * CLOUD_DENSITY;
    // Light bounces many times inside a cloud: its heart is dim, never black.
    let reaching = 0.7 * exp(-0.8 * depth) + 0.3 * exp(-0.1 * depth);
    let glow = key * (reaching * 0.75 / PI + forward * 0.5 * exp(-depth)) + sky_light * mix(0.45, 1.0, h) + sand_light * 0.6 * (1.0 - h);
    let passed = exp(-piece * CLOUD_DENSITY * stride);
    out.light += glow * (through * (1.0 - passed));
    through *= passed;
    if (through < 0.02) {
      break;
    }
  }
  out.cover = (1.0 - through) * shown;
  out.light *= shown;
  return out;
}
