// The book by the survivor's luggage: where it lies and whether it has been taken.
import { BOOK } from '../config/book';
import type { Placement } from './prefab';

export interface Lying {
  x: number;
  y: number;
  z: number;
  yaw: number;
}

/** Where the book lies, from where the wreck lies: it was thrown out with the luggage. */
export function layBook(wreck: Placement, ground: (x: number, z: number) => number): Lying {
  // Blender (x, y) is the model's (x, -z); the wreck turns it by its yaw.
  const [mx, mz] = [BOOK.at[0], -BOOK.at[1]];
  const [c, s] = [Math.cos(wreck.yaw), Math.sin(wreck.yaw)];
  const [x, z] = [wreck.x + mx * c - mz * s, wreck.z + mx * s + mz * c];
  return { x, y: ground(x, z) - BOOK.sunk, z, yaw: wreck.yaw + BOOK.turn };
}

/** The book of this walk: on the sand until the player picks it up. */
export class Book {
  /** Where it lies; null once taken. */
  lying: Lying | null;

  constructor(at: Lying) {
    this.lying = at;
  }

  /** Whether the player has it: then it can be read again anywhere. */
  get taken(): boolean {
    return this.lying === null;
  }

  /** Whether the player, standing at (x, z), can reach it. */
  within(x: number, z: number): boolean {
    return this.lying !== null && Math.hypot(this.lying.x - x, this.lying.z - z) <= BOOK.reach;
  }

  /** Picks it up if it is within reach. */
  take(x: number, z: number): boolean {
    if (!this.within(x, z)) return false;
    this.lying = null;
    return true;
  }
}
