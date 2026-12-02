// Automatic exposure: meters the frame like a camera, from a tiny averaged copy of it,
// and adapts a brightness correction over time, the way eyes take a moment to adjust.
// Requires the Frame struct to be prepended.

struct Metering {
  compensation: f32, // multiplies the scene color before tone mapping
}

@group(0) @binding(0) var<uniform> frame: Frame;
@group(0) @binding(1) var scene: texture_2d<f32>; // smallest bloom level: the whole frame in a few texels
@group(0) @binding(2) var<storage, read_write> metering: Metering;

// Average brightness the image is steered to (geometric mean of luminance).
const KEY = 0.4;
// The correction only trims the sun-based exposure set in the lighting pass.
const RANGE = vec2f(0.4, 2.0);
// Adaptation rates per second: fast when the view gets brighter, slower into the dark.
const SPEED_TO_DARKEN = 3.0;
const SPEED_TO_BRIGHTEN = 1.2;

@compute @workgroup_size(1)
fn main() {
  let size = textureDimensions(scene);
  var sum = 0.0;
  var total = 0.0;
  for (var y = 0u; y < size.y; y++) {
    for (var x = 0u; x < size.x; x++) {
      let color = textureLoad(scene, vec2u(x, y), 0).rgb;
      // Center-weighted, like a camera's default metering.
      let offset = (vec2f(f32(x), f32(y)) + 0.5) / vec2f(size) - 0.5;
      let weight = exp(-dot(offset, offset) * 5.0);
      sum += log(max(dot(color, vec3f(0.2126, 0.7152, 0.0722)), 1e-4)) * weight;
      total += weight;
    }
  }
  let goal = clamp(KEY / exp(sum / total), RANGE.x, RANGE.y);

  let current = metering.compensation;
  if (current <= 0.0) { // first frame: nothing to adapt from
    metering.compensation = goal;
    return;
  }
  let speed = select(SPEED_TO_BRIGHTEN, SPEED_TO_DARKEN, goal < current);
  metering.compensation = mix(current, goal, 1.0 - exp(-frame.delta_time * speed));
}
