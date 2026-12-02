// Keeps the map of footprints around the player: every texel holds how far the sand was
// pressed down (or pushed up, at the rim of a print) and how disturbed it is.
// The map is toroidal: a world texel always lands on the same slot, so walking only
// recycles the slots that leave the window. Each update reads the previous map, lets the
// wind refill it a little and stamps the new footprints.
// Requires the FOOTPRINT_* constants to be prepended.

struct Update {
  center: vec2i,          // world texel under the player
  previous_center: vec2i, // the same, at the previous update
  keep: f32,              // share of every mark left after the wind worked on it
  count: u32,             // footprints to stamp
  stamps: array<vec4f, 2>, // xy: world position, zw: unit direction of travel
}

@group(0) @binding(0) var<uniform> update: Update;
@group(0) @binding(1) var previous: texture_2d<f32>;
@group(0) @binding(2) var next: texture_storage_2d<rgba16float, write>;

const HALF = FOOTPRINT_SIZE / 2;
// A footprint in dry sand: half length and half width of the sole, how deep it presses
// and how high the sand it displaces piles up around it, in meters.
const SOLE = vec2f(0.15, 0.06);
const DEPTH = 0.024;
const RIM = 0.008;

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let slot = vec2i(id.xy);
  // World texel this slot holds now: the one that maps to it inside the window around the player.
  let texel = update.center + ((slot - update.center + HALF) & vec2i(FOOTPRINT_SIZE - 1)) - HALF;

  var mark = textureLoad(previous, slot, 0).rg * update.keep;
  // A slot that just entered the window still holds what was on the far side: start it clean.
  let before = texel - update.previous_center;
  if (any(before < vec2i(-HALF)) || any(before >= vec2i(HALF))) {
    mark = vec2f(0.0);
  }

  let p = (vec2f(texel) + 0.5) * FOOTPRINT_TEXEL;
  for (var i = 0u; i < update.count; i++) {
    let stamp = update.stamps[i];
    let d = p - stamp.xy;
    let along = dot(d, stamp.zw) / SOLE.x;
    // A sole is wider at the ball of the foot than at the heel.
    let across = dot(d, vec2f(-stamp.w, stamp.z)) / (SOLE.y * (1.0 + 0.2 * clamp(along, -1.0, 1.0)));
    let r = length(vec2f(along, across));
    let pressed = 1.0 - smoothstep(0.55, 1.05, r);
    let piled = exp(-pow((r - 1.3) / 0.25, 2.0)) * (1.0 - pressed);
    // Heel and ball press deeper than the arch between them.
    let depth = DEPTH * (0.8 + 0.2 * cos(along * 3.0));
    mark.x = mix(mark.x, -depth, pressed) + RIM * piled;
    mark.y = max(mark.y, max(pressed, 0.6 * piled));
  }
  textureStore(next, slot, vec4f(mark, 0.0, 0.0));
}
