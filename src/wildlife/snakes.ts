// The sand racers: now and then one crosses the sand in front of the player, fast, thrown
// into the waves a snake moves by. The model (public/models/snake.mesh) is straight; the
// shader bends it along the points worked out here (shaders/wildlife/models.wgsl).
import { SNAKES } from '../config/wildlife';

type Ground = (x: number, z: number) => number;

/** Points along a body, from the tip of the head to the tip of the tail, evenly spaced. */
export const SPINE_POINTS = 32;

/** A straight line over the sand that a snake follows from one end to the other. */
export interface Crossing {
  /** Where it begins, in world xz. */
  x: number;
  z: number;
  /** Unit direction of travel. */
  dirX: number;
  dirZ: number;
  /** Its length, in meters. */
  length: number;
  /** Where along its waves the snake begins, in radians. */
  phase: number;
}

const smoothstep = (e0: number, e1: number, x: number) => {
  const t = Math.min(Math.max((x - e0) / (e1 - e0), 0), 1);
  return t * t * (3 - 2 * t);
};

/**
 * Draws the path of a snake that passes in front of the player: across the way the player
 * looks (`yaw`, as the camera's), near enough to be seen, from out of sight to out of sight.
 */
export function crossing(player: [number, number], yaw: number, random: () => number): Crossing {
  const bearing = yaw + (random() * 2 - 1) * SNAKES.ahead;
  const away = SNAKES.pass[0] + random() * (SNAKES.pass[1] - SNAKES.pass[0]);
  const side = random() < 0.5 ? 1 : -1;
  // Towards the nearest point of the path, then along it.
  const [toX, toZ] = [Math.sin(bearing), -Math.cos(bearing)];
  const [dirX, dirZ] = [-toZ * side, toX * side];
  return {
    x: player[0] + toX * away - dirX * SNAKES.range,
    z: player[1] + toZ * away - dirZ * SNAKES.range,
    dirX,
    dirZ,
    length: 2 * SNAKES.range,
    phase: random() * Math.PI * 2,
  };
}

/**
 * The body of a snake whose head has come `traveled` meters along its path: SPINE_POINTS
 * points as (x, y, z, 0) in world space, evenly spaced along a body `length` meters long.
 * The waves stay where they are on the sand and the body runs through them, each part
 * following the one ahead, as a real snake's does.
 */
export function bodyAt(path: Crossing, traveled: number, length: number, groundAt: Ground): Float64Array {
  const { wavelength, amplitude, headSwing } = SNAKES;
  const k = (2 * Math.PI) / wavelength;
  const spacing = length / (SPINE_POINTS - 1);
  /** How far the body swings aside, `behind` meters from the tip of the head. */
  const swing = (behind: number) => amplitude * (headSwing + (1 - headSwing) * smoothstep(0, 0.3 * length, behind));
  const out = new Float64Array(SPINE_POINTS * 4);
  /** The point of the body `behind` meters from the head that lies `along` the path, on the sand (xz). */
  const spot = (along: number, behind: number): [number, number] => {
    const aside = swing(behind) * Math.sin(k * along + path.phase);
    return [path.x + path.dirX * along - path.dirZ * aside, path.z + path.dirZ * along + path.dirX * aside];
  };
  let along = traveled;
  let [x, z] = spot(along, 0);
  for (let i = 0; i < SPINE_POINTS; i++) {
    if (i > 0) {
      // A step back along the body covers less of the path where the body lies across it:
      // the step is corrected until the next point is one spacing away.
      const behind = i * spacing;
      let step = spacing;
      let next = spot(along - step, behind);
      for (let pass = 0; pass < 3; pass++) {
        step *= spacing / Math.hypot(next[0] - x, next[1] - z);
        next = spot(along - step, behind);
      }
      along -= step;
      [x, z] = next;
    }
    out.set([x, groundAt(x, z), z, 0], i * 4);
  }
  return out;
}

/** The snakes on the sand around the player: sets them out, moves them and lets them go. */
export class Snakes {
  /** The bodies of the snakes out now, one after the other: SPINE_POINTS points each, as bodyAt gives them. */
  readonly spines = new Float64Array(SNAKES.max * SPINE_POINTS * 4);
  count = 0;
  private active: { path: Crossing; traveled: number }[] = [];
  private wait: number;

  /** `length`: of the model, in meters. */
  constructor(
    private readonly length: number,
    private readonly random: () => number = Math.random,
  ) {
    this.wait = this.nextWait();
  }

  /**
   * CPU step. `player`: world xz; `yaw`: where the player looks; `clear`: false where no
   * snake should go, such as a pool or a camp.
   */
  update(dt: number, player: [number, number], yaw: number, groundAt: Ground, clear: (x: number, z: number) => boolean): void {
    for (const snake of this.active) snake.traveled += SNAKES.speed * dt;
    this.active = this.active.filter((snake) => snake.traveled <= snake.path.length + this.length);

    this.wait -= dt;
    if (this.wait <= 0 && this.active.length < SNAKES.max) {
      this.wait = this.nextWait();
      const path = crossing(player, yaw, this.random);
      const spots = [0, 0.25, 0.5, 0.75, 1].map((t) => t * path.length);
      if (spots.every((at) => clear(path.x + path.dirX * at, path.z + path.dirZ * at))) this.active.push({ path, traveled: 0 });
    }

    this.count = this.active.length;
    this.active.forEach((snake, i) => this.spines.set(bodyAt(snake.path, snake.traveled, this.length, groundAt), i * SPINE_POINTS * 4));
  }

  /** Sets a snake out now across the player's way, its head already `traveled` meters along its path. */
  send(player: [number, number], yaw: number, traveled = 0): void {
    this.active.push({ path: crossing(player, yaw, this.random), traveled });
  }

  private nextWait(): number {
    return SNAKES.pause[0] + this.random() * (SNAKES.pause[1] - SNAKES.pause[0]);
  }
}
