// Procedural sand surface: color variation, wind ripples at two scales and the player's
// footprints with real relief (parallax and self-shadowing), grain detail up close and
// avalanche marks on slip faces.
// Requires the Frame struct, SceneLight (atmosphere.wgsl), the detail noise helper and the
// FOOTPRINT_* constants to be prepended, and the including shader to declare `detail_tex`,
// `detail_sampler`, `footprint_tex`, `footprint_sampler` and `scene_light`.

struct Sand {
  albedo: vec3f,
  roughness: f32,
  gradient: vec2f, // slope of the relief in world xz, added to the terrain's own slope
  visibility: f32, // share of the key light that gets past the relief around this point
}

const TAU = 6.2831853;
// Wind ripples: crest spacing and height, in meters (real ripples are about 15-20 times longer than tall).
const RIPPLE_WAVELENGTH = 0.11;
const RIPPLE_HEIGHT = 0.006;
// Larger undulations that keep the surface alive at mid distance.
const WAVE_WAVELENGTH = 1.7;
const WAVE_HEIGHT = 0.025;
// Patches of coarser and finer grains seen at one's feet, and the width of the tongues
// of sand that run down a slip face, in meters.
const GRAIN_PATCH = 0.025;
const FLOW_WIDTH = 0.9;
// Steps of the search for the point of the relief the eye sees, and for what shades it.
const PARALLAX_STEPS = 3;
const SHADOW_STEPS = 5;
// Deepest a footprint goes, in meters (DEPTH in footprints.wgsl).
const PRINT_DEPTH = 0.024;

fn noise_at(q: vec2f) -> vec4f {
  return detail_noise(detail_tex, detail_sampler, q);
}

// Footprints near the player: x is how far the sand was pressed down (negative) or piled
// up (positive), in meters; y is how disturbed it is, 0..1.
fn footprint_at(p: vec2f) -> vec2f {
  let from_player = abs(p - frame.camera_pos.xz);
  let reach = 1.0 - smoothstep(0.8 * FOOTPRINT_REACH, FOOTPRINT_REACH, max(from_player.x, from_player.y));
  if (reach <= 0.0) {
    return vec2f(0.0);
  }
  return textureSampleLevel(footprint_tex, footprint_sampler, p / (FOOTPRINT_TEXEL * f32(FOOTPRINT_SIZE)), 0.0).rg * reach;
}

// One ripple, by phase along the wind: gentle rise facing the wind, steeper drop behind.
// Returns the height in 0..1 and its derivative per cycle.
fn ripple_profile(phase: f32) -> vec2f {
  let a = phase * TAU;
  let skew = -0.5;
  let inner = a + skew * sin(a);
  return vec2f(0.5 + 0.5 * sin(inner), 0.5 * cos(inner) * TAU * (1.0 + skew * cos(a)));
}

// One scale of ripples marching along the wind, with crest lines bent by noise.
// Returns the height in 0..1 and its gradient in world xz (per meter, for a height of 1).
fn ripple_field(p: vec2f, wavelength: f32, bend_scale: f32, bend: f32, offset: vec2f) -> vec3f {
  let n = noise_at(p / bend_scale + offset);
  let profile = ripple_profile(dot(p, frame.wind) / wavelength + n.r * bend);
  return vec3f(profile.x, profile.y * (frame.wind / wavelength + n.gb * (bend / bend_scale)));
}

// The whole relief, ripples riding on the larger waves, plus footprints: height in meters
// and the gradient of the ripples and waves. `amounts` scales ripples (x) and waves (y),
// 0..1; z is 1 where footprints may be.
fn relief(p: vec2f, amounts: vec3f) -> vec3f {
  var total = vec3f(0.0);
  if (amounts.z > 0.0) {
    total.x = footprint_at(p).x;
  }
  if (amounts.x > 0.001) {
    total += ripple_field(p, RIPPLE_WAVELENGTH, 0.8, 0.9, vec2f(0.0)) * (RIPPLE_HEIGHT * amounts.x);
  }
  if (amounts.y > 0.001) {
    total += ripple_field(p, WAVE_WAVELENGTH, 11.0, 1.3, vec2f(17.3, 5.1)) * (WAVE_HEIGHT * amounts.y);
  }
  return total;
}

// `position` is the point of the terrain mesh being shaded, `normal` the terrain normal there.
// Each `*_fade` is 1 where that scale of detail is wide enough on screen to be drawn and 0
// where it would be thinner than a pixel.
fn sand_surface(position: vec3f, normal: vec3f, ripple_fade: f32, wave_fade: f32, grain_fade: f32, flow_fade: f32) -> Sand {
  let wind = frame.wind;
  // Avalanching keeps the steep slip faces smooth: ripples only settle on gentle slopes.
  let settled = 1.0 - smoothstep(0.38, 0.55, length(normal.xz) / max(normal.y, 0.05));
  // The wind does not work the sand evenly: ripples are deeper in some patches than in others.
  let strength = 0.4 + 0.6 * smoothstep(-0.35, 0.3, noise_at(position.xz / 7.0 + vec2f(3.7, 9.2)).a);
  // Where the player stepped, the ripples are gone.
  let from_player = abs(position.xz - frame.camera_pos.xz);
  let prints = f32(max(from_player.x, from_player.y) < FOOTPRINT_REACH);
  var disturbed = 0.0;
  if (prints > 0.0) {
    disturbed = footprint_at(position.xz).y;
  }
  let amounts = vec3f(vec2f(ripple_fade * strength * (1.0 - disturbed), wave_fade) * settled, prints);
  let top = RIPPLE_HEIGHT * amounts.x + WAVE_HEIGHT * amounts.y; // the crests touch the terrain mesh
  let deepest = top + PRINT_DEPTH * prints; // from the crests down to the bottom of a footprint

  let light = scene_light.key_dir;
  let rise = dot(light, normal); // sine of the light's angle above the surface

  var p = position.xz;
  var surface = vec3f(0.0);
  var visibility = 1.0;
  if (deepest > 0.0) {
    // Parallax: follow the view ray below the mesh until it meets the relief, so troughs
    // hide behind crests the way they do on real sand.
    let view = normalize(frame.camera_pos - position);
    let slide = -view.xz / max(dot(view, normal), 0.15);
    for (var i = 0; i < PARALLAX_STEPS; i++) {
      p = position.xz + slide * (top - relief(p, amounts).x);
    }
    surface = relief(p, amounts);

    // Self-shadowing: walk from that point towards the light and see whether a crest rises above the ray.
    if (rise > 0.02) {
      let reach = light.xz / rise;
      let room = top - surface.x;
      var blocked = 0.0;
      for (var i = 1; i <= SHADOW_STEPS; i++) {
        let t = f32(i) / f32(SHADOW_STEPS);
        let height = relief(p + reach * (room * t), amounts).x;
        blocked = max(blocked, (height - surface.x - room * t) / deepest);
      }
      visibility = 1.0 - clamp(blocked * 6.0, 0.0, 1.0);
    }
  }

  // Ripples too small to draw still shade each other under a low light: darken the ground
  // by their average shadow, so it does not get brighter where they fade out.
  if (rise > 0.02) {
    let hidden = vec2f((1.0 - ripple_fade) * strength, 1.0 - wave_fade) * settled;
    let along_wind = abs(dot(normalize(light.xz + vec2f(1e-5)), wind));
    let steepness = vec2f(RIPPLE_HEIGHT / RIPPLE_WAVELENGTH, WAVE_HEIGHT / WAVE_WAVELENGTH);
    let shade = clamp(steepness * hidden * (1.5 * along_wind * sqrt(1.0 - rise * rise) / rise), vec2f(0.0), vec2f(0.55));
    visibility *= (1.0 - shade.x) * (1.0 - shade.y);
  }
  var gradient = surface.yz;
  if (prints > 0.0) {
    // Slope of the footprints, from the map itself.
    let e = FOOTPRINT_TEXEL;
    gradient += vec2f(
      footprint_at(p + vec2f(e, 0.0)).x - footprint_at(p - vec2f(e, 0.0)).x,
      footprint_at(p + vec2f(0.0, e)).x - footprint_at(p - vec2f(0.0, e)).x,
    ) / (2.0 * e);
  }
  // Position inside the relief: 0 in the troughs (below it inside a footprint), 1 on the
  // crests, 0.5 where there is none.
  let crest = mix(0.5, clamp(surface.x / max(top, 1e-5), -1.0, 1.5), clamp(deepest / RIPPLE_HEIGHT, 0.0, 1.0));

  // Regional tint, then long streaks of sorted grains stretched along the wind.
  let region = noise_at(p / 1300.0 + vec2f(7.1, 2.3)).r * 0.5 + 0.5;
  let streak = noise_at(vec2f(dot(p, wind) / 90.0, dot(p, vec2f(-wind.y, wind.x)) / 14.0) + vec2f(11.9, 4.4)).r;
  var albedo = mix(vec3f(0.60, 0.36, 0.19), vec3f(0.70, 0.50, 0.31), region);
  albedo *= 1.0 + 0.03 * streak;
  // Freshly avalanched sand is finer and paler; heavy dark grains collect in the troughs.
  albedo *= mix(1.07, 1.0, settled);
  albedo *= 1.0 - 0.1 * settled * (1.0 - crest);
  // Trodden sand loses the pale crust the wind sorted on top.
  albedo *= 1.0 - 0.05 * disturbed;

  // Up close the sand is not uniform: patches of coarser and finer grains mottle its
  // color and tilt its surface a little, down to single coarse grains near the feet.
  if (grain_fade > 0.001) {
    let q = p / GRAIN_PATCH;
    let patches = noise_at(q);
    let grains = noise_at(q * 3.7 + vec2f(5.5, 1.3));
    albedo *= 1.0 + (0.05 * patches.r + 0.04 * grains.a * grain_fade) * grain_fade;
    gradient += (patches.gb * 0.03 + grains.gb * 0.015) * grain_fade;
  }

  // Slip faces keep the marks of their last avalanches: narrow tongues of sand running downhill.
  let flowing = (1.0 - settled) * flow_fade;
  if (flowing > 0.001) {
    let downhill = normalize(normal.xz);
    let tongue = noise_at(vec2f(dot(p, vec2f(-downhill.y, downhill.x)) / FLOW_WIDTH, dot(p, downhill) / (FLOW_WIDTH * 14.0)) + vec2f(2.2, 8.8)).r;
    albedo *= 1.0 + 0.06 * tongue * flowing;
  }

  var sand: Sand;
  sand.albedo = albedo;
  sand.roughness = mix(0.72, 0.86, settled);
  sand.gradient = gradient;
  sand.visibility = visibility;
  return sand;
}
