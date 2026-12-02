// The air in view, as a volume that follows the camera: for every direction on screen and
// every distance along it, the light the air and its dust send to the eye from there to
// here, and the share of what lies beyond that they let through. The lighting pass reads
// it instead of walking through the air at every pixel.
// It is the aerial perspective volume of Hillaire 2020 with what volumetric fog adds to it
// (Wronski 2014): the dust is uneven, in banks that drift with the wind, and it is dark
// where a dune or a cloud keeps the light from it.
// Requires the terrain, wind, cloud, dust and air constants, the detail noise helper,
// frame.wgsl, atmosphere.wgsl, terrain/clipmap.wgsl and sky/cloud-cover.wgsl to be prepended.

@group(0) @binding(3) var transmittance_lut: texture_2d<f32>;
@group(0) @binding(4) var multiscatter_lut: texture_2d<f32>;
@group(0) @binding(5) var lut_sampler: sampler;
@group(0) @binding(6) var<storage, read> scene_light: SceneLight;
@group(0) @binding(7) var shadow_map: texture_depth_2d_array;
@group(0) @binding(8) var shadow_sampler: sampler_comparison;
@group(0) @binding(9) var<uniform> shadows: Shadows;
@group(0) @binding(10) var detail_tex: texture_2d<f32>;
@group(0) @binding(11) var detail_sampler: sampler;
@group(0) @binding(12) var out_scatter: texture_storage_3d<rgba16float, write>;
@group(0) @binding(13) var out_through: texture_storage_3d<rgba16float, write>;

const CASCADES = 4u;
// Usable part of a cascade, in clip units, as in post/lighting.wgsl.
const CASCADE_EDGE = 0.95;

// As in post/lighting.wgsl.
struct Shadows {
  matrices: array<mat4x4f, CASCADES>,
  texel: vec4f,
  range: vec4f,
  caster_range: f32,
}

// How much dust there is at a point compared with the usual: more inside the banks that
// the gusts lift off the ground and the wind carries along it, thick near the sand and
// thinning out upwards into the even haze. Far away they can no longer be told apart.
// `world`: the point, in meters; `away`: how far it is from the eye; `over`: how high it
// is over the ground.
fn dust_share(world: vec3f, away: f32, over: f32) -> f32 {
  let near_ground = exp(-over / DUST_BANK_HEIGHT) * (1.0 - smoothstep(0.5 * DUST_BANK_REACH, DUST_BANK_REACH, away));
  if (near_ground < 0.01) {
    return 1.0;
  }
  // The wind is faster higher up: the top of a bank leans ahead of its foot.
  let q = (world.xz - frame.wind * (frame.time * WIND_SPEED + over * DUST_BANK_LEAN)) / DUST_BANK;
  let bank = detail_noise(detail_tex, detail_sampler, q).r;
  let rag = detail_noise(detail_tex, detail_sampler, q * 3.7 + vec2f(5.3, 1.9)).a;
  // Clearer air takes most of the room between one bank and the next.
  return 1.0 + DUST_BANK_THICKNESS * near_ground * smoothstep(-0.1, 0.5, 1.4 * bank + 0.5 * rag);
}

// Height of the ground under a point (world xz) `away` meters from the camera, from the
// finest level of the terrain that is sure to hold it.
fn ground_under(xz: vec2f, away: f32) -> f32 {
  let level = u32(clamp(ceil(log2(away / AIR_GROUND_HELD)), 0.0, f32(LEVEL_COUNT - 1u)));
  let texel = vec2i(floor(xz / levels[level].texel));
  return textureLoad(height_tex, texel & vec2i(TEX_SIZE - 1), level, 0).r;
}

// Share of the key light that the dunes let through to a point in the air (relative to the
// camera): one tap of the first cascade that holds it.
fn light_reaching(rel: vec3f) -> f32 {
  let size = f32(textureDimensions(shadow_map).x);
  for (var i = 0u; i < CASCADES; i++) {
    let clip = shadows.matrices[i] * vec4f(rel, 1.0);
    let half_size = shadows.texel[i] * size * 0.5;
    let depth_edge = abs(clip.z * shadows.range[i] - shadows.caster_range - half_size) / half_size;
    if (max(max(abs(clip.x), abs(clip.y)), depth_edge) < CASCADE_EDGE) {
      return textureSampleCompareLevel(shadow_map, shadow_sampler, vec2f(clip.x, -clip.y) * 0.5 + 0.5, i, clip.z);
    }
  }
  return 1.0; // lit beyond the last cascade
}

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let size = textureDimensions(out_scatter);
  let uv = (vec2f(id.xy) + 0.5) / vec2f(size.xy);
  let near = frame.inv_view_proj * vec4f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0, 1.0, 1.0);
  let dir = normalize(near.xyz / near.w);
  let light_dir = scene_light.key_dir;
  let cos_light = dot(dir, light_dir);
  let phase_r = rayleigh_phase(cos_light);
  let phase_m = mie_phase(cos_light);
  let origin = vec3f(0.0, camera_radius(frame.camera_pos.y), 0.0);

  var radiance = vec3f(0.0);
  var through = vec3f(1.0);
  for (var k = 0u; k < u32(AIR_SLICES); k++) {
    let start = air_slice_end(f32(k));
    let span = air_slice_end(f32(k + 1u)) - start;
    let away = start + 0.5 * span;
    let rel = dir * away;
    let world = frame.camera_pos + rel;
    let p = origin + rel * 0.001;
    let rp = length(p);
    let mu_light = dot(p, light_dir) / rp;
    // A column of the volume is wider than a pixel: where its middle runs into a dune, the
    // pixels beside it that look past the crest read these same samples. Inside the sand
    // they count as the open air those pixels look through: lit, and clear of the banks.
    var over = 1e6; // height over the ground: there is none past the draw distance
    if (away < DRAW_DISTANCE) {
      over = world.y - ground_under(world.xz, away);
    }
    var share = 1.0;
    // What comes straight from the sun or the moon is kept out by the clouds and the dunes.
    var lit = cloud_shadow(world, light_dir);
    if (over > 0.0) {
      share = dust_share(world, away, over);
      lit *= light_reaching(rel);
    }
    let m = medium_with(rp - R_GROUND, share);
    let direct = (m.rayleigh * phase_r + vec3f(m.mie * phase_m)) * (sample_lut(transmittance_lut, lut_sampler, rp, mu_light) * lit);
    // Light that has already bounced around in the air comes from all sides, shadow or not.
    let bounced = (m.rayleigh + vec3f(m.mie)) * sample_lut(multiscatter_lut, lut_sampler, rp, mu_light);
    let step_t = exp(-m.extinction * (span * 0.001));
    radiance += through * (direct + bounced) * (vec3f(1.0) - step_t) / m.extinction;
    through *= step_t;

    textureStore(out_scatter, vec3u(id.xy, k), vec4f(radiance * scene_light.key_illuminance, 1.0));
    textureStore(out_through, vec3u(id.xy, k), vec4f(through, 1.0));
  }
}
