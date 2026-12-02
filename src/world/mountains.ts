// The mountain ranges on the horizon: models made in Blender (assets/blender/mountains.py)
// that stand around the player, always at the same distance, beyond the dunes that are drawn.
import { MOUNTAINS } from '../config/wildlife';
import { hash01 } from './noise';

export const MOUNTAIN_MODELS = ['mountain_a', 'mountain_b'] as const;

export interface MountainRange {
  model: (typeof MOUNTAIN_MODELS)[number];
  /** Where its middle is from the player, in meters (world xz). */
  x: number;
  z: number;
  /** Turn about the vertical, in radians: takes the model's +x (its length) towards +z. */
  yaw: number;
  scale: number;
}

/** How far a range strays from its even share of the horizon (as a share of it), and from showing its long side squarely, in radians. */
const BEARING_JITTER = 0.25;
const YAW_JITTER = 0.3;

/** The ranges of a world: spread around the horizon, each showing its long side, no two alike in place and size. */
export function mountainRanges(seed: number): MountainRange[] {
  const share = (2 * Math.PI) / MOUNTAINS.count;
  return Array.from({ length: MOUNTAINS.count }, (_, i) => {
    const draw = (n: number) => hash01(i, n, seed + 9000);
    const bearing = (i + 0.5 + (draw(0) * 2 - 1) * BEARING_JITTER + hash01(0, 0, seed + 9001)) * share;
    const away = MOUNTAINS.distance[0] + draw(1) * (MOUNTAINS.distance[1] - MOUNTAINS.distance[0]);
    return {
      model: MOUNTAIN_MODELS[i % MOUNTAIN_MODELS.length],
      x: Math.cos(bearing) * away,
      z: Math.sin(bearing) * away,
      // Either long side may face the player.
      yaw: bearing + Math.PI / 2 + (draw(2) < 0.5 ? Math.PI : 0) + (draw(3) * 2 - 1) * YAW_JITTER,
      scale: MOUNTAINS.scale[0] + draw(4) * (MOUNTAINS.scale[1] - MOUNTAINS.scale[0]),
    };
  });
}
