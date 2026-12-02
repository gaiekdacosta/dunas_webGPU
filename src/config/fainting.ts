/** The walk ends when the last relic is found: the survivor passes out in a flash of white. Times in seconds, from the find. */
export const FAINTING = {
  /** How long the news of the find has before the daze sets in. */
  delay: 1.5,
  /** When the knees give: from here on nothing is the player's. */
  fall: 3.5,
  /** When the white has taken the whole view, and when the walk is over. */
  white: 5,
  length: 6.5,
  /** How much brighter than normal the world gets as the white takes it. */
  glare: 8,
  /** How far the head sinks, in meters, and leans, in radians, as the knees give. */
  sink: 0.6,
  roll: 0.3,
  /** How long the white takes to lift from the start screen. */
  lift: 2.5,
} as const;
