// The eagles: they soar in circles over the dunes, a few sharing each column of rising
// air, and beat their wings now and then. The model (public/models/eagle.mesh) has its
// wings spread flat; the shader bends them (shaders/wildlife/models.wgsl).
import { EAGLES } from '../config/wildlife';
import { hash01 } from '../world/noise';

type Ground = (x: number, z: number) => number;

const GRAVITY = 9.81;
/** Spots around a circle where the ground is measured, to fly clear of all of it. */
const SURVEY = 24;
/** How much of the shoulder's swing the wrist adds, and how far behind it comes, in radians of the beat. */
const WRIST_SWING = 0.7;
const WRIST_LAG = 1.2;

export interface Eagle {
  /** World position of the middle of its body. */
  x: number;
  y: number;
  z: number;
  /** Where its nose points: the angle that turns the model's +x towards +z, in radians. */
  heading: number;
  /** Roll about its length, in radians: positive drops the wing on the +z side of the model. */
  bank: number;
  /** How far each wing is raised at the shoulder and bent again at the wrist, in radians. */
  shoulder: number;
  wrist: number;
}

/** One bird of a column: its circle and where along everything it starts. */
interface Flight {
  centerX: number;
  centerZ: number;
  radius: number;
  /** 1 or -1: the way it circles. */
  turn: number;
  height: number;
  start: number;
  /** Seconds between its bursts of wingbeats, and where in that cycle it starts. */
  rest: number;
  wingStart: number;
}

const between = ([low, high]: [number, number], t: number) => low + (high - low) * t;

/**
 * The wings at a moment of a bird's own time: still while it glides, then a short burst of
 * beats every `rest` seconds. The wrist follows the shoulder, so the tip trails the stroke.
 */
export function wingPose(time: number, rest: number): { shoulder: number; wrist: number } {
  const cycle = rest + EAGLES.beats / EAGLES.beatRate;
  const beat = ((((time % cycle) + cycle) % cycle) - rest) * EAGLES.beatRate;
  if (beat < 0) return { shoulder: EAGLES.dihedral, wrist: EAGLES.tipLift };
  // The first and the last beat are shallower.
  const strength = Math.min(1, 2.5 * Math.sin((Math.PI * beat) / EAGLES.beats)) * EAGLES.beatSwing;
  const stroke = 2 * Math.PI * beat;
  return {
    shoulder: EAGLES.dihedral + strength * Math.sin(stroke),
    wrist: EAGLES.tipLift + WRIST_SWING * strength * Math.sin(stroke - WRIST_LAG),
  };
}

/** The eagles of a world: where each one is at any time. */
export class Eagles {
  /** The birds of each cell already worked out. */
  private readonly columns = new Map<string, Flight[]>();

  constructor(
    private readonly seed: number,
    private readonly groundAt: Ground,
  ) {}

  /** The birds near a place (world xz) at a time, in seconds: those of the nearest columns, EAGLES.maxInSight at most. */
  around(x: number, z: number, time: number): Eagle[] {
    const [cellX, cellZ] = [Math.floor(x / EAGLES.cell), Math.floor(z / EAGLES.cell)];
    const flights: Flight[] = [];
    for (let i = -1; i <= 1; i++) {
      for (let j = -1; j <= 1; j++) flights.push(...this.column(cellX + i, cellZ + j));
    }
    const away = (flight: Flight) => Math.hypot(flight.centerX - x, flight.centerZ - z);
    return flights
      .sort((a, b) => away(a) - away(b))
      .slice(0, EAGLES.maxInSight)
      .map((flight) => {
        const angle = flight.start + (flight.turn * EAGLES.speed * time) / flight.radius;
        const bob = EAGLES.bob * Math.sin((2 * Math.PI * time) / EAGLES.bobPeriod + flight.start);
        return {
          x: flight.centerX + flight.radius * Math.cos(angle),
          y: flight.height + bob,
          z: flight.centerZ + flight.radius * Math.sin(angle),
          heading: angle + (flight.turn * Math.PI) / 2,
          bank: flight.turn * Math.atan(EAGLES.speed ** 2 / (flight.radius * GRAVITY)),
          ...wingPose(time + flight.wingStart, flight.rest),
        };
      });
  }

  /** The birds circling in a cell: none where there is no rising air. */
  private column(cellX: number, cellZ: number): Flight[] {
    const key = `${cellX},${cellZ}`;
    const known = this.columns.get(key);
    if (known) return known;
    const chance = (n: number) => hash01(cellX, cellZ, this.seed + 7000 + n);
    const flights: Flight[] = [];
    if (chance(0) < EAGLES.presence) {
      // Far enough from the border for the widest circle to stay inside the cell.
      const margin = EAGLES.radius[1] / EAGLES.cell;
      const centerX = (cellX + between([margin, 1 - margin], chance(1))) * EAGLES.cell;
      const centerZ = (cellZ + between([margin, 1 - margin], chance(2))) * EAGLES.cell;
      const turn = chance(3) < 0.5 ? 1 : -1; // birds sharing a column circle the same way
      const birds = 1 + Math.floor(chance(4) * EAGLES.flock);
      for (let bird = 0; bird < birds; bird++) {
        const draw = (n: number) => chance(10 + bird * 10 + n);
        const radius = between(EAGLES.radius, draw(0));
        let ground = -Infinity;
        for (let spot = 0; spot < SURVEY; spot++) {
          const angle = (spot / SURVEY) * 2 * Math.PI;
          ground = Math.max(ground, this.groundAt(centerX + radius * Math.cos(angle), centerZ + radius * Math.sin(angle)));
        }
        const rest = between(EAGLES.rest, draw(3));
        flights.push({ centerX, centerZ, radius, turn, height: ground + between(EAGLES.clearance, draw(1)), start: draw(2) * 2 * Math.PI, rest, wingStart: draw(4) * rest });
      }
    }
    this.columns.set(key, flights);
    return flights;
  }
}
