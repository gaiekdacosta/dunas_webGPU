/** The fair-weather clouds that drift over the desert: scattered heaps with flat bases. */
export const CLOUDS = {
  /** Height of their bases and of the highest tops over the lowest ground, in km. */
  base: 2.1,
  top: 3.1,
  /** Share of the sky they take, about: 0 a clear sky .. 1 overcast. */
  cover: 0.27,
  /** Size of a heap, and of the regions of clearer and cloudier sky, in km. */
  size: 2.2,
  region: 11,
  /** How fast they drift, in m/s, and how far the wind up there is turned from the wind on the ground, in radians. */
  speed: 11,
  veer: 0.45,
  /** Light lost per km inside a cloud. */
  density: 26,
  /** Samples taken through the layer along each line of sight. */
  steps: 8,
  /** Share of the sunlight a thick cloud keeps from the ground under it. */
  shadow: 0.8,
};

/** Height of the lowest ground in the atmosphere model, in km: camera_radius() in shaders/sky/atmosphere.wgsl. */
export const GROUND_ALTITUDE = 0.3;

/** The same for the shaders, with heights from the zero of the atmosphere model. */
export const CLOUDS_WGSL = `
const CLOUD_DATUM = ${GROUND_ALTITUDE.toFixed(3)};
const CLOUD_BASE = ${(CLOUDS.base + GROUND_ALTITUDE).toFixed(3)};
const CLOUD_TOP = ${(CLOUDS.top + GROUND_ALTITUDE).toFixed(3)};
const CLOUD_COVER = ${CLOUDS.cover.toFixed(3)};
const CLOUD_SIZE = ${CLOUDS.size.toFixed(3)};
const CLOUD_REGION = ${CLOUDS.region.toFixed(3)};
const CLOUD_SPEED = ${CLOUDS.speed.toFixed(3)};
const CLOUD_VEER = ${CLOUDS.veer.toFixed(3)};
const CLOUD_DENSITY = ${CLOUDS.density.toFixed(3)};
const CLOUD_STEPS = ${CLOUDS.steps}u;
const CLOUD_SHADOW = ${CLOUDS.shadow.toFixed(3)};
`;
