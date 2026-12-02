import { describe, expect, it } from 'vitest';
import { BOOK } from '../config/book';
import { WRECK } from '../config/wreck';
import { Book, layBook } from './book';

const flat = (height: number) => () => height;
const wreck = { x: 100, y: 20, z: -50, yaw: 0 };

describe('layBook', () => {
  it('puts the book where the wreck model has it, Blender (x, y) being the game (x, -z)', () => {
    const book = layBook(wreck, flat(20));
    expect(book.x).toBeCloseTo(100 + BOOK.at[0], 6);
    expect(book.z).toBeCloseTo(-50 - BOOK.at[1], 6);
    expect(book.yaw).toBeCloseTo(BOOK.turn, 6);
  });

  it('turns with the wreck', () => {
    const book = layBook({ ...wreck, yaw: Math.PI / 2 }, flat(20));
    // A quarter turn takes the model's +x to +z and its +z to -x.
    expect(book.x).toBeCloseTo(100 + BOOK.at[1], 6);
    expect(book.z).toBeCloseTo(-50 + BOOK.at[0], 6);
    expect(book.yaw).toBeCloseTo(Math.PI / 2 + BOOK.turn, 6);
  });

  it('lies on the sand, a little sunk in it', () => {
    expect(layBook(wreck, flat(7)).y).toBeCloseTo(7 - BOOK.sunk, 6);
  });

  it('lies within a few steps of where the survivor wakes up', () => {
    const [ahead, left] = [WRECK.survivor.ahead, WRECK.survivor.left];
    expect(Math.hypot(BOOK.at[0] - ahead, BOOK.at[1] - left)).toBeLessThan(3);
  });
});

describe('Book', () => {
  const lying = () => new Book({ x: 0, y: 0, z: 0, yaw: 0 });

  it('can be taken from within reach only', () => {
    expect(lying().within(BOOK.reach - 0.1, 0)).toBe(true);
    expect(lying().within(BOOK.reach + 0.1, 0)).toBe(false);
  });

  it('is taken once, and then no longer lies on the sand', () => {
    const book = lying();
    expect(book.take(0.5, 0.5)).toBe(true);
    expect(book.lying).toBeNull();
    expect(book.within(0.5, 0.5)).toBe(false);
    expect(book.take(0.5, 0.5)).toBe(false);
  });

  it('stays with the player once taken, to be read again anywhere', () => {
    const book = lying();
    expect(book.taken).toBe(false);
    book.take(0.5, 0.5);
    expect(book.taken).toBe(true);
  });

  it('is not taken from afar', () => {
    const book = lying();
    expect(book.take(BOOK.reach + 1, 0)).toBe(false);
    expect(book.lying).not.toBeNull();
  });
});
