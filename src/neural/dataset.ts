import { rng } from '../world/builders/shared';

type Vec3 = [number, number, number];

/** What the ground-truth sky-view LUTs are computed for (neural.html?dataset). */
export const DATASET = {
  /** Size of the sky-view LUT (SKYVIEW_SIZE in atmosphere/sky.ts). */
  lut: [192, 104] as const,
  /** Conditions with a random light azimuth. */
  conditions: 1536,
  /** Extra conditions with the light on a column boundary, to check the sky mirrors around it. */
  mirrored: 16,
  /** Camera altitude above the planet's ground, in km: the walk stays around 0.3 to 0.6. */
  altitude: [0.2, 0.8] as const,
  /** Height of the light (y of its direction): the sun peaks at 0.913; below about -0.35 the sky is dark. */
  lightY: [-0.6, 0.95] as const,
  /** Half of the random conditions fall here, where the sky changes fastest. */
  twilightY: [-0.15, 0.15] as const,
  seed: 20261202,
};

export interface Condition {
  /** Camera altitude in km, as camera_radius() in atmosphere.wgsl measures it. */
  altitude: number;
  /** Direction towards the light (written as the frame's sun_dir). */
  sun: Vec3;
  /** The light sits on a column boundary of the LUT. */
  mirrored: boolean;
}

/** Camera world height in meters that camera_radius() in atmosphere.wgsl turns into this altitude in km. */
export function cameraHeight(altitude: number): number {
  return (altitude - 0.3) * 1000;
}

/** Unit direction with height `y` and azimuth `azimuth`, measured as skyview_uv() does: atan2(z, x). */
export function lightDirection(y: number, azimuth: number): Vec3 {
  const flat = Math.sqrt(1 - y * y);
  return [flat * Math.cos(azimuth), y, flat * Math.sin(azimuth)];
}

/** The repeatable list of conditions: random ones (half in the twilight band) and the mirrored ones. */
export function datasetConditions(settings = DATASET): Condition[] {
  const random = rng(settings.seed);
  const between = ([low, high]: readonly [number, number]) => low + (high - low) * random();
  const out: Condition[] = [];
  for (let i = 0; i < settings.conditions + settings.mirrored; i++) {
    const mirrored = i >= settings.conditions;
    const y = i % 2 === 0 && !mirrored ? between(settings.twilightY) : between(settings.lightY);
    const azimuth = mirrored
      ? (Math.floor(random() * settings.lut[0]) / settings.lut[0] - 0.5) * 2 * Math.PI
      : random() * 2 * Math.PI;
    out.push({ altitude: between(settings.altitude), sun: lightDirection(y, azimuth), mirrored });
  }
  return out;
}

/** An IEEE half float (one channel of an rgba16float readback) as a number. */
export function halfToFloat(bits: number): number {
  const sign = bits & 0x8000 ? -1 : 1;
  const exponent = (bits >> 10) & 0x1f;
  const fraction = bits & 0x3ff;
  if (exponent === 0) return sign * fraction * 2 ** -24;
  if (exponent === 0x1f) return fraction ? NaN : sign * Infinity;
  return sign * (1 + fraction / 1024) * 2 ** (exponent - 15);
}
