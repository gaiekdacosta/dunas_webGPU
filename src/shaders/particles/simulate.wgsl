// Wind-blown sand: grains hop along the surface in ribbons that follow the wind and
// stream off the dune crests, and the gusts lift fine dust off them that drifts by at the
// height of a person. One particle stands for a small puff of grains, or a billow of dust.
// Requires the TERRAIN_*, SITE_* and wind constants, Frame, noise.wgsl, clipmap.wgsl,
// blown-sand.wgsl and pool.wgsl.

struct Particle {
  position: vec3f,
  life: f32, // seconds left; at 0 the particle waits to be picked up by the wind again
  velocity: vec3f,
  shade: f32, // random 0..1 per puff: varies its size and opacity
}

@group(0) @binding(3) var<storage, read_write> particles: array<Particle>;

// Half side of the square around the camera where sand is simulated, in meters.
// The finest terrain level always covers it.
const RANGE = 56.0;
const GRAVITY = 9.8;
// Share of gravity a puff feels: turbulence holds the finer grains up.
const SETTLING = 0.3;
// One particle in this many is a billow of dust instead of hopping sand. Must match draw.wgsl.
const DUST_EVERY = 32u;
// Sand less than this above the water of a pool is soaked and stays put, in meters.
const SOAKED = 0.4;

// PCG random numbers in 0..1.
fn random(state: ptr<function, u32>) -> f32 {
  *state = *state * 747796405u + 2891336453u;
  let word = ((*state >> ((*state >> 28u) + 4u)) ^ *state) * 277803737u;
  return f32((word >> 22u) ^ word) / 4294967296.0;
}

// Ground height from the finest terrain level.
fn ground_at(xz: vec2f) -> f32 {
  let t = xz / levels[0].texel;
  let cell = floor(t);
  let f = t - cell;
  let i = vec2i(cell);
  let mask = vec2i(TEX_SIZE - 1);
  let a = textureLoad(height_tex, i & mask, 0, 0).r;
  let b = textureLoad(height_tex, (i + vec2i(1, 0)) & mask, 0, 0).r;
  let c = textureLoad(height_tex, (i + vec2i(0, 1)) & mask, 0, 0).r;
  let d = textureLoad(height_tex, (i + vec2i(1, 1)) & mask, 0, 0).r;
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

// How deep the water of a pool is over the ground at a spot; negative on dry land.
fn water_over(xz: vec2f, ground: f32) -> f32 {
  return pool_depth(vec3f(xz.x, ground, xz.y));
}

// Height of what the sand travels over: the ground, or the water of a pool.
fn surface_at(xz: vec2f) -> f32 {
  let ground = ground_at(xz);
  return ground + max(water_over(xz, ground), 0.0);
}

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= arrayLength(&particles)) {
    return;
  }
  var p = particles[id.x];
  var state = id.x * 2654435761u + u32(frame.time * 977.0) * 7919u + u32(frame.frame_index);
  let dt = frame.delta_time;
  let wind = frame.wind;
  let dust = id.x % DUST_EVERY == 0u;
  let from_camera = abs(p.position.xz - frame.camera_pos.xz);

  p.life -= dt;
  if (p.life <= 0.0 || max(from_camera.x, from_camera.y) > RANGE) {
    // Waiting: try one spot per frame. Grains are only picked up inside a ribbon, more of
    // them the harder it blows, and dust only rises off the ribbons when it gusts.
    let u = vec2f(random(&state), random(&state)) * 2.0 - 1.0;
    let xz = frame.camera_pos.xz + u * RANGE;
    let ground = ground_at(xz);
    let gust = gust_at(xz);
    let moving = ribbons_at(xz) * mix(LULL, 1.0, gust);
    p.life = 0.0;
    if (water_over(xz, ground) < -SOAKED && random(&state) < select(moving, moving * gust * gust, dust)) {
      let speed = WIND_SPEED * (select(0.3, 0.6, dust) + 0.3 * random(&state));
      p.position = vec3f(xz.x, ground + 0.02, xz.y);
      p.velocity = vec3f(wind.x * speed, 0.3 + 0.7 * random(&state), wind.y * speed);
      p.shade = random(&state);
      p.life = 2.0 + 4.0 * p.shade; // draw.wgsl works the age out from this
    }
  } else if (dust) {
    // Dust rides the air: it keeps up with the wind, and the turbulence behind a gust
    // holds it up and stirs it.
    let q = p.position.xz / 9.0;
    let swirl = vec2f(gnoise(q + vec2f(frame.time * 0.3, 0.0), 822u), gnoise(q - vec2f(0.0, frame.time * 0.3), 823u));
    let wanted = wind * (WIND_SPEED * (0.7 + 0.4 * gust_at(p.position.xz))) + vec2f(-wind.y, wind.x) * (swirl.x * 1.5);
    p.velocity = mix(p.velocity, vec3f(wanted.x, 0.3 + 0.8 * swirl.y, wanted.y), 1.0 - exp(-dt * 2.0));
    p.position += p.velocity * dt;
    p.position.y = max(p.position.y, surface_at(p.position.xz) + 0.1);
  } else {
    let ground = surface_at(p.position.xz);
    let above = p.position.y - ground;
    let gust = gust_at(p.position.xz);
    // Where the ground falls away along the wind (a slip face) the air near it is sheltered.
    let ahead = surface_at(p.position.xz + wind * 1.5);
    let lee = smoothstep(0.25, 0.5, (ground - ahead) / 1.5) * (1.0 - clamp(above / 3.0, 0.0, 1.0));
    // The wind is slower right above the sand, and faster while a gust passes.
    let breeze = WIND_SPEED * (0.4 + 0.6 * clamp(above / 0.5, 0.0, 1.0)) * mix(1.0, 0.3, lee) * (0.6 + 0.6 * gust);
    let sideways = gnoise(p.position.xz / 5.0 + vec2f(frame.time * 0.4, 0.0), 821u) * 1.2;
    let wanted = wind * breeze + vec2f(-wind.y, wind.x) * sideways;
    let drag = 1.0 - exp(-dt * 5.0);
    p.velocity = vec3f(
      mix(p.velocity.x, wanted.x, drag),
      p.velocity.y - GRAVITY * SETTLING * dt,
      mix(p.velocity.z, wanted.y, drag),
    );
    p.position += p.velocity * dt;

    let sand = ground_at(p.position.xz);
    let water = water_over(p.position.xz, sand);
    let landing = sand + max(water, 0.0);
    if (p.position.y < landing) {
      p.position.y = landing;
      if (water > 0.0) {
        // Grains that fall into a pool are gone.
        p.life = 0.0;
      } else if (lee > 0.5) {
        // Past the crest the grains drop out of the wind and settle on the slip face.
        p.velocity.y = 0.0;
        p.life = min(p.life, 0.25);
      } else {
        // The next hop: most stay within a hand of the sand, a few jump knee high, and
        // all of them jump higher in a gust.
        let hop = random(&state);
        p.velocity.y = (0.3 + 1.4 * hop * hop) * (0.7 + 0.8 * gust);
      }
    }
  }
  particles[id.x] = p;
}
