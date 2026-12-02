/** Tilt of the sun's path away from the zenith, in radians. */
const PATH_TILT = 0.42;

/**
 * Direction towards the sun for a time of day in 0..1
 * (0 = midnight, 0.25 = sunrise in +X, 0.5 = noon, 0.75 = sunset in -X).
 */
export function sunDirection(timeOfDay: number): [number, number, number] {
  const a = (timeOfDay - 0.25) * Math.PI * 2;
  return [Math.cos(a), Math.sin(a) * Math.cos(PATH_TILT), Math.sin(a) * Math.sin(PATH_TILT)];
}

type Vec3 = [number, number, number];

/** Below this sun height the moon takes over as the light that casts shadows. */
const MIN_SUN_HEIGHT = -0.08;

/**
 * Direction towards the moon: a full moon, opposite the sun and raised a little
 * so it clears the horizon at dusk. Mirrors moon_direction() in lighting.wgsl.
 */
export function moonDirection(sun: Vec3): Vec3 {
  const m = [-sun[0], -sun[1] + 0.25, -sun[2] + 0.2];
  const length = Math.hypot(...m);
  return [m[0] / length, m[1] / length, m[2] / length];
}

/** The light that casts shadows right now: the sun by day, the moon by night. */
export function keyLight(sun: Vec3): Vec3 {
  return sun[1] > MIN_SUN_HEIGHT ? sun : moonDirection(sun);
}
