/** The walk begins with the survivor coming to beside the wreck: the timing and the look of it. Times in seconds. */
export const WAKING = {
  /** Out cold, in the dark, before the eyes first open. */
  dark: 1.6,
  /**
   * The blinks before the eyes stay open: when each begins, how long the eyes take to open,
   * stay open and shut again, and how wide they get (0 shut .. 1 open).
   */
  blinks: [
    { at: 1.6, open: 0.45, hold: 0.35, shut: 0.3, wide: 0.2 },
    { at: 3.1, open: 0.5, hold: 0.8, shut: 0.3, wide: 0.5 },
  ],
  /** When the eyes open for good, and how long that takes. */
  open: 5.1,
  opening: 0.9,
  /** When the head leaves the sand and when the survivor is on their feet. */
  rise: [6, 9.6],
  /** When the mouse and the keys are the player's. */
  length: 10,
  /** How long the dark takes to lift for those who asked for less motion: no blinks, no getting up. */
  gentle: 2.5,
  /** Height of the eyes above the sand lying down and sitting up, in meters. */
  lying: 0.24,
  sitting: 0.92,
  /** The head on its side on the sand, and what is left of that lean sitting up, in radians. */
  roll: 1.22,
  sittingRoll: 0.1,
  /** Where the eyes look, up from level, lying down and once standing, in radians, and how far the head drops while getting up. */
  pitch: [0.1, -0.04],
  stoop: 0.2,
  /** How far to the side of the wreck the first look falls, in radians, and how far to the right of where the survivor will stand the head lies, in meters. */
  turn: -0.3,
  aside: 0.45,
  /** How much brighter than it settles to the world is each time the eyes open (first blink, second, for good), and how long the eyes take to adapt. */
  glare: [1.6, 1.1, 0.7],
  adapt: 2.5,
} as const;

/** How the dazed eyes see: the look of the effects in shaders/post/tonemap.wgsl. */
export const DAZE = {
  /** How far apart the two images of double vision drift, as a share of the width of the view. */
  ghost: 0.022,
  /** Light that comes through closed eyelids, as a share of the brightness of the scene, and its color. */
  lidLight: 0.05,
  lidColor: [1, 0.16, 0.05],
} as const;
