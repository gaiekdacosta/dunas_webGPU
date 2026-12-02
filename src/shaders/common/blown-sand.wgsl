// The wind and the sand it carries, for everything that moves with it: the particles, the
// veil of sand over far ground, the palms and the water.
// Requires the WIND_* and GUST_* constants (world/wind.ts), noise.wgsl and a `frame` uniform.

// Fine sand in the air: a little paler than the dune it came from.
const DUST_ALBEDO = vec3f(0.72, 0.53, 0.34);
// How wide a ribbon of moving sand is across the wind, in meters, and the share of the
// ground the ribbons cover on average.
const RIBBON_WIDTH = 1.3;
const RIBBON_MEAN = 0.3;
// Share of the sand that keeps moving in the lull between two gusts.
const LULL = 0.15;

// How hard the wind blows at a spot (world xz), from 0 in a lull to 1 in a full gust. Gusts
// are fronts that cross the dunes at the speed of the wind.
// GPU mirror of gustAt() in world/wind.ts. Keep both in sync.
fn gust_at(xz: vec2f) -> f32 {
  let along = dot(xz, frame.wind) - frame.time * WIND_SPEED;
  let across = dot(xz, vec2f(-frame.wind.y, frame.wind.x));
  return smoothstep(GUST_RANGE.x, GUST_RANGE.y, gnoise(vec2f(along / GUST_DEPTH, across / GUST_WIDTH), GUST_SEED));
}

// Sand does not blow evenly: it travels in ribbons that snake along the wind and drift
// with it, at the pace of the hopping grains. Returns how far inside one a spot is, 0..1.
fn ribbons_at(xz: vec2f) -> f32 {
  let wind = frame.wind;
  let along = dot(xz, wind) - frame.time * WIND_SPEED * 0.5;
  let across = dot(xz, vec2f(-wind.y, wind.x));
  let meander = gnoise(vec2f(along / 11.0, across / 6.0), 811u) * 1.6;
  return smoothstep(0.05, 0.55, gnoise(vec2f(along / 16.0, (across + meander) / RIBBON_WIDTH), 812u));
}

// How bright sand in the air looks from a direction (`view`: from the eye towards it):
// it lights up when seen against the light.
fn dust_glow(view: vec3f, to_light: vec3f) -> f32 {
  return 0.5 + 1.5 * pow(max(dot(view, to_light), 0.0), 8.0);
}
