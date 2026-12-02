type Ground = (x: number, z: number) => number;

/** How far from the origin the walk may begin, in meters: a wide area, yet close enough for world coordinates to stay precise. */
export const SPAWN_RANGE = 5000;
/** How far from the drawn place the start may end up, and the spacing of the spots tried, in meters. */
const SEARCH_RADIUS = 1500;
const SEARCH_STEP = 50;
/** Steepest ground (rise over run) the walk may start on: keeps it off the slip faces. */
const MAX_SLOPE = 0.2;

/** Draws the part of the map where the walk begins: anywhere within SPAWN_RANGE of the origin, evenly. */
export function spawnCenter(random: () => number): [number, number] {
  const radius = SPAWN_RANGE * Math.sqrt(random());
  const angle = random() * Math.PI * 2;
  return [Math.cos(angle) * radius, Math.sin(angle) * radius];
}

/**
 * Picks where the walk begins: the highest gently sloped spot around a place, so the
 * first thing the player sees is the dune field spread out below. `clear` rules out
 * spots that are taken, such as the ground of a structure.
 */
export function findStart(ground: Ground, centerX: number, centerZ: number, clear: (x: number, z: number) => boolean): [number, number] {
  let best: [number, number] = [centerX, centerZ];
  let bestHeight = -Infinity;
  for (let x = centerX - SEARCH_RADIUS; x <= centerX + SEARCH_RADIUS; x += SEARCH_STEP) {
    for (let z = centerZ - SEARCH_RADIUS; z <= centerZ + SEARCH_RADIUS; z += SEARCH_STEP) {
      const height = ground(x, z);
      if (height <= bestHeight || !clear(x, z)) continue;
      const slope = Math.hypot(ground(x + 1, z) - ground(x - 1, z), ground(x, z + 1) - ground(x, z - 1)) / 2;
      if (slope < MAX_SLOPE) {
        best = [x, z];
        bestHeight = height;
      }
    }
  }
  return best;
}

/**
 * Where to stand to look at a place from `distance` meters, on the side it faces
 * (`angle`, in radians), and the yaw that looks at it.
 */
export function viewpoint(x: number, z: number, angle: number, distance: number): { x: number; z: number; yaw: number } {
  const [fromX, fromZ] = [x + Math.cos(angle) * distance, z + Math.sin(angle) * distance];
  return { x: fromX, z: fromZ, yaw: Math.atan2(x - fromX, fromZ - z) };
}
