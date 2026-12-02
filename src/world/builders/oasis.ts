import type { MeshBuilder, Obstacle } from '../mesh';
import { groundInSite, type Site } from '../sites';
import type { Prefabs } from './index';
import { placer, shadeOf } from './shared';

const PALMS = ['palm_a', 'palm_b', 'palm_c'] as const;

/**
 * An oasis: a pool in a hollow of the dunes, ringed by date palms, with grass on the
 * damp sand, reeds standing in the shallows and a few stones along the shore. The water
 * is not part of the mesh: the lighting pass draws it over whatever lies below its level.
 */
export function buildOasis(mesh: MeshBuilder, site: Site, random: () => number, prefabs: Prefabs): Obstacle[] {
  const obstacles: Obstacle[] = [];
  const put = placer(mesh, prefabs, obstacles);
  const groundAt = (radius: number, angle: number) => groundInSite(site, Math.cos(angle) * radius, Math.sin(angle) * radius);
  /** Where the sand comes up to the level of the water, going out from the middle in a direction. */
  const shoreAt = (angle: number) => {
    let radius = 0;
    while (radius < 60 && groundAt(radius, angle) < site.water) radius += 0.1;
    return radius;
  };
  const on = (radius: number, angle: number) => ({ x: site.x + Math.cos(angle) * radius, z: site.z + Math.sin(angle) * radius, ground: groundAt(radius, angle) });

  // Date palms above the waterline: three kinds, every one turned and sized its own way.
  const palms = 9 + Math.floor(random() * 5);
  for (let i = 0; i < palms; i++) {
    const angle = ((i + random() * 0.7) / palms) * Math.PI * 2;
    put(PALMS[Math.floor(random() * PALMS.length)], { ...on(shoreAt(angle) + 2 + random() * 7, angle), yaw: random() * 6.3, scale: 0.8 + random() * 0.4, tint: shadeOf(random, 0.1) });
  }

  // Grass on the damp sand, thick by the water and thinning away from it; bare in stretches.
  const bare = random() * 6.3;
  for (let i = 0; i < 420; i++) {
    const angle = random() * Math.PI * 2;
    if (Math.sin(angle * 3 + bare) + 0.6 * Math.sin(angle * 7 + bare * 2) < -0.5) continue;
    put('grass', { ...on(shoreAt(angle) + 0.15 + random() * random() * 6, angle), yaw: random() * 6.3, scale: 0.6 + random() * 1.1, tint: shadeOf(random, 0.15), solid: false });
  }
  // Reeds stand in clumps in the shallows.
  for (let i = 0; i < 260; i++) {
    const angle = random() * Math.PI * 2;
    if (Math.sin(angle * 4 + bare * 3) + 0.5 * Math.sin(angle * 9 + bare) < 0.1) continue;
    put('reeds', { ...on(shoreAt(angle) - 0.1 - random() * 2.4, angle), yaw: random() * 6.3, scale: 0.65 + random() * 0.6, tint: shadeOf(random, 0.15), solid: false });
  }
  // A few stones along the shore.
  for (let i = 0; i < 9; i++) {
    const angle = random() * Math.PI * 2;
    put('boulder_b', { ...on(shoreAt(angle) - 0.5 + random() * 3, angle), yaw: random() * 6.3, scale: 0.25 + random() * 0.45, tint: shadeOf(random, 0.1), solid: false });
  }
  return obstacles;
}
