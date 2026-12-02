import type { MeshBuilder, Obstacle } from '../mesh';
import type { Site } from '../sites';
import type { Prefabs } from './index';
import { facing, placer, shadeOf } from './shared';

/** How far from the fire the tents are pitched, and the goat pen built, in meters. */
const TENTS_AT = [15, 20];
const PEN_AT = 29;

/**
 * An abandoned Bedouin camp: long black tents in a ring, open towards the fire they shared,
 * some still up and some coming down; the well, the pen of the goats, jars left behind.
 */
export function buildCamp(mesh: MeshBuilder, site: Site, random: () => number, prefabs: Prefabs): Obstacle[] {
  const obstacles: Obstacle[] = [];
  const put = placer(mesh, prefabs, obstacles);
  const around = (angle: number, away: number) => ({ x: site.x + Math.cos(angle) * away, z: site.z + Math.sin(angle) * away, ground: site.level });

  put('firepit', { ...around(0, 0), yaw: random() * 6.3, solid: false });
  // The tents leave a gap on the side the camp faces, so whoever arrives looks into it.
  const tents = 4 + Math.floor(random() * 2);
  for (let i = 0; i < tents; i++) {
    const spot = around(site.angle + ((i + 0.5) / tents) * Math.PI * 2, TENTS_AT[0] + random() * (TENTS_AT[1] - TENTS_AT[0]));
    put(random() < 0.35 ? 'tent_b' : 'tent_a', { ...spot, yaw: facing(spot.x, spot.z, site.x, site.z) + (random() - 0.5) * 0.4, tint: shadeOf(random, 0.1) });
    if (random() < 0.6) {
      const side = random() < 0.5 ? 1 : -1;
      put('jars', { ...around(Math.atan2(spot.z - site.z, spot.x - site.x) + side * 0.35, TENTS_AT[0] - 5), yaw: random() * 6.3, solid: false });
    }
  }
  put('well', { ...around(site.angle + 2.2 + random(), 6 + random() * 2), yaw: random() * 6.3 });
  put('pen', { ...around(site.angle + Math.PI + (random() - 0.5), PEN_AT), yaw: random() * 6.3 });
  return obstacles;
}
