/** The book lying by the survivor's luggage at the wreck (assets/blender/book.py). Its text is src/content/book.txt. */
export const BOOK = {
  /** The model made in Blender (public/models/<name>.mesh). */
  model: 'book',
  /** Where it lies in the wreck's own model (Blender x, y, in meters): by the hard case that burst open. */
  at: [3.6, 4.6],
  /** How it is turned from the wreck, in radians. */
  turn: 0.7,
  /** How deep it is set into the sand, in meters. */
  sunk: 0.004,
  /** How close the player has to come to pick it up, in meters. */
  reach: 1.5,
} as const;
