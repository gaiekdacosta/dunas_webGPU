// Where the fair-weather clouds stand over the desert and what they shade, for the shaders
// that draw them (sky/clouds.wgsl) and for those that only need their shadows.
// Distances in kilometers, as in atmosphere.wgsl.
// Requires frame.wgsl, the detail noise helper and the CLOUD_* constants (config/clouds.ts)
// to be prepended, and uses `detail_tex` and `detail_sampler` of the shader it is included in.

// How far the clouds have drifted, in km (world xz).
fn cloud_drift() -> vec2f {
  let c = cos(CLOUD_VEER);
  let s = sin(CLOUD_VEER);
  let aloft = vec2f(frame.wind.x * c - frame.wind.y * s, frame.wind.x * s + frame.wind.y * c);
  return aloft * (frame.time * CLOUD_SPEED * 0.001);
}

// How much cloud stands over a point (world xz, km): 0 and below under clear sky, 1 and
// above under the middle of a big one. `lumpy`: with the smaller heaps that break up its
// outline and its top, moved aside by `lean` (km) to follow the height.
fn cloud_cover(xz: vec2f, lumpy: bool, lean: vec2f) -> f32 {
  let q = xz - cloud_drift();
  let region = detail_noise(detail_tex, detail_sampler, q / CLOUD_REGION).r;
  let heap = detail_noise(detail_tex, detail_sampler, q / CLOUD_SIZE + vec2f(7.3, 2.9)).a;
  var cover = (0.5 * heap + 0.5 * region - (0.5 - CLOUD_COVER) * 0.5) / 0.25;
  if (lumpy && cover > -0.7) {
    let billow = detail_noise(detail_tex, detail_sampler, (q + lean) / (CLOUD_SIZE * 0.27) + vec2f(3.1, 8.7)).r;
    let wisp = detail_noise(detail_tex, detail_sampler, (q - lean) / (CLOUD_SIZE * 0.08)).a;
    cover += 0.55 * billow + 0.12 * wisp;
  }
  return cover;
}

// Share of the key light that the clouds let through to a point of the world (meters).
fn cloud_shadow(world: vec3f, light_dir: vec3f) -> f32 {
  // Under a low sun the light crosses the whole layer aslant and the shadows run into one another.
  let strength = smoothstep(0.03, 0.2, light_dir.y);
  if (strength <= 0.0) {
    return 1.0;
  }
  let up = 0.5 * (CLOUD_BASE + CLOUD_TOP) - CLOUD_DATUM - world.y * 0.001;
  let cover = cloud_cover(world.xz * 0.001 + light_dir.xz * (up / max(light_dir.y, 0.03)), false, vec2f(0.0));
  return 1.0 - CLOUD_SHADOW * strength * smoothstep(0.0, 0.8, cover);
}
