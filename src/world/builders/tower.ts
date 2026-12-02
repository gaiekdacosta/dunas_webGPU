import type { MeshBuilder, Obstacle } from '../mesh';
import type { Site } from '../sites';
import type { Prefabs } from './index';
import { placer } from './shared';

/**
 * An ancient watchtower of cut stone, its top fallen in on one side, with the doorway
 * turned the way the site faces and a few rocks around its foot.
 */
export function buildTower(mesh: MeshBuilder, site: Site, random: () => number, prefabs: Prefabs): Obstacle[] {
  const obstacles: Obstacle[] = [];
  const put = placer(mesh, prefabs, obstacles);
  // The doorway is on the model's +x side.
  put('tower', { x: site.x, z: site.z, ground: site.level, yaw: site.angle });
  const rocks = 2 + Math.floor(random() * 3);
  for (let i = 0; i < rocks; i++) {
    const angle = site.angle + 1 + random() * (Math.PI * 2 - 2); // not in front of the door
    const away = 8 + random() * 4.5;
    put('boulder_b', { x: site.x + Math.cos(angle) * away, z: site.z + Math.sin(angle) * away, ground: site.level, yaw: random() * 6.3, scale: 0.6 + random() * 0.8 });
  }
  return obstacles;
}
