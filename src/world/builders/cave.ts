import type { MeshBuilder, Obstacle } from '../mesh';
import type { Site } from '../sites';
import type { Prefabs } from './index';
import { placer, shadeOf } from './shared';

/**
 * An outcrop of bedded sandstone with a cave worn into the side the site faces, and the
 * boulders that have come off it lying around.
 */
export function buildCave(mesh: MeshBuilder, site: Site, random: () => number, prefabs: Prefabs): Obstacle[] {
  const obstacles: Obstacle[] = [];
  const put = placer(mesh, prefabs, obstacles);
  // The mouth is on the model's +z side, and a quarter turn takes +x to +z.
  put('cave', { x: site.x, z: site.z, ground: site.level, yaw: site.angle - Math.PI / 2 });
  const boulders = 6 + Math.floor(random() * 4);
  for (let i = 0; i < boulders; i++) {
    const angle = site.angle + 0.7 + random() * (Math.PI * 2 - 1.4); // the way in stays clear
    const away = 16 + random() * 10;
    const kind = random();
    put(kind < 0.4 ? 'boulder_a' : kind < 0.8 ? 'boulder_b' : 'boulder_c', {
      x: site.x + Math.cos(angle) * away,
      z: site.z + Math.sin(angle) * away,
      ground: site.level,
      yaw: random() * 6.3,
      scale: 0.7 + random() * 0.7,
      tint: shadeOf(random, 0.08),
    });
  }
  return obstacles;
}
