/** The golden relics scattered over the desert, for the player to find with the compass. */
export const RELICS = {
  /** How many there are to find. */
  count: 8,
  /** How many of them lie by a building (a tower, a camp or a village), when that many stand in range; the rest lie on open sand. */
  byBuildings: 4,
  /** How far from where the walk begins they lie, in meters: the nearest and the farthest. */
  range: [150, 3000],
  /** Two on open sand are never closer than this, in meters. */
  apart: 300,
  /** Steepest sand (rise over run) one may lie on: off the slip faces, where the player slides. */
  maxSlope: 0.3,
  /** How close the player has to come to pick one up, in meters. */
  reach: 1.8,
  /** From how far one is drawn, in meters: beyond it a relic is smaller than a pixel. */
  sight: 500,
  /** How deep they are sunk in the sand, in meters, and how far they lean at most, in radians. */
  sunk: [0.02, 0.06],
  lean: 0.4,
  /** How much bigger than modeled they are drawn: a hand-sized cup would be lost in the dunes. */
  scale: 1.4,
  /** The models made in Blender (public/models/<name>.mesh), shared out in turn. */
  models: ['relic_chalice', 'relic_idol', 'relic_scarab', 'relic_crown'],
} as const;

/** The compass in the player's hand: its needle points to the nearest relic still to be found. */
export const COMPASS = {
  /** How far the lid swings open, in radians. */
  lidAngle: 1.9,
  /** The needle: seconds per swing and the share of each swing lost to friction (1 = no swinging at all). */
  swing: 0.9,
  damping: 0.22,
  /** Turns per second it idles at once there is nothing left to find. */
  idleSpin: 0.35,
  /** Seconds the news of a find stays on screen. */
  news: 5,
} as const;
