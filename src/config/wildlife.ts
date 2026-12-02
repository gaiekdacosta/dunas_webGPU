/** The sand racers that cross the player's path. */
export const SNAKES = {
  /** Length of a snake on the sand, in meters: a big one (the model is scaled to it). */
  length: 1.7,
  /** How fast one moves over the sand, in m/s: a snake in a hurry. */
  speed: 3.4,
  /** Seconds between one crossing and the next: the shortest and the longest wait. */
  pause: [5, 14] as [number, number],
  /** How far to each side of the player's way a crossing begins and ends, in meters: too far to see a 3 cm body appear. */
  range: 36,
  /** How near and how far from the player the path passes, in meters. */
  pass: [2, 6] as [number, number],
  /** The path passes within this angle of where the player looks, in radians. */
  ahead: 0.7,
  /** The waves the body is thrown into: their length along the path and how far they swing to each side, in meters. */
  wavelength: 0.55,
  amplitude: 0.07,
  /** Share of the swing left at the head, which runs straighter than the body. */
  headSwing: 0.3,
  /** Snakes on the sand at once. */
  max: 2,
};

/** The eagles that soar over the dunes, circling on rising air. */
export const EAGLES = {
  /** One column of rising air at most per cell of this size, in meters. */
  cell: 600,
  /** Share of the cells that have one. */
  presence: 0.8,
  /** Most eagles sharing a column. */
  flock: 3,
  /** Most birds drawn at once: the nearest columns win. */
  maxInSight: 8,
  /** Radius of the circles they fly, in meters: the tightest and the widest. */
  radius: [35, 110] as [number, number],
  /** How high over the tallest ground under the circle, in meters: the lowest and the highest. */
  clearance: [25, 120] as [number, number],
  /** Gliding speed, in m/s. */
  speed: 12.5,
  /** How far a bird rises and sinks around its height, in meters, and the seconds a full swing takes. */
  bob: 5,
  bobPeriod: 37,
  /** Wings while gliding, in radians: raised at the shoulder and a little more at the wrist. */
  dihedral: 0.12,
  tipLift: 0.1,
  /** How far the tips of the flight feathers curl up under the bird's weight, in meters. */
  tipCurl: 0.045,
  /** A burst of wingbeats: beats per second, how many, the seconds between bursts (shortest and longest) and how far the wing swings at the shoulder, in radians. */
  beatRate: 2.4,
  beats: 4,
  rest: [14, 34] as [number, number],
  beatSwing: 0.55,
};

/** The mountain ranges on the horizon. They stay at the same distance: nobody walks that far. */
export const MOUNTAINS = {
  /** Ranges around the horizon. */
  count: 5,
  /** How far away their middle is, in meters: the nearest and the farthest. Past the dunes that are drawn. */
  distance: [12500, 15500] as [number, number],
  /** How much bigger or smaller than the model a range can be. */
  scale: [0.85, 1.3] as [number, number],
  /** Height of their foot in the world, in meters: below the lowest dunes, which bury it. */
  foot: -30,
};
