/** The wreck the walk begins at: a light airplane down in the dunes (assets/blender/wreck.py). */
export const WRECK = {
  /** The model made in Blender (public/models/<name>.mesh). */
  model: 'plane_wreck',
  /** How far from its middle the wreck and what it scattered reach over the sand, in meters. */
  reach: 9,
  /** How far from where the walk was to begin a patch of even ground is looked for, in meters, and the spacing of the spots tried. */
  search: 240,
  step: 8,
  /** Most the ground under it may stray from a plane, in meters: more, and a wing tip hangs in the air or sinks out of sight. */
  flat: 0.08,
  /** Steepest ground (rise over run) it may lie on: a plane does not come to rest on a slip face. */
  maxSlope: 0.14,
  /** How deep it is set into the sand, in meters. */
  sunk: 0.05,
  /** Where the survivor comes to, from the middle of the wreck, in meters: towards its nose and out along its left wing. */
  survivor: { ahead: 5.2, left: 4.5 },
  /**
   * Angle from the survivor's first look at the wreck round to the sun at that hour, in
   * radians: at a right angle the wreck is lit from the side; past it the sun stands behind
   * the wreck and rims it with light.
   */
  sunAngle: 1.95,
} as const;
