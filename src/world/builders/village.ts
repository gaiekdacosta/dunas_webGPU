import type { MeshBuilder, Obstacle } from '../mesh';
import type { Site } from '../sites';
import type { PrefabName, Prefabs } from './index';
import { facing, placer, shadeOf } from './shared';

/** One model of the village and where it stands. */
export interface Piece {
  name: PrefabName;
  x: number;
  z: number;
  yaw: number;
}

/** How far from the well the houses stand, the shrine, and the wall that closed the village, in meters. */
const HOUSES_AT = [12, 26];
const SHRINE_AT = 31;
const WALL_AT = 36;
/** Angle between two stretches of that wall, seen from the well: each is 9 m long. */
const WALL_STEP = 0.27;
/** Pieces that take up ground are kept this share of their combined reach apart. */
const SPACING = 0.85;

/**
 * Lays out an abandoned village: mud houses in a loose ring around the well, their doors
 * turned to it, a domed shrine at the edge, and what is left of the wall and its gate on
 * the side the village faces.
 */
export function villagePlan(site: Site, random: () => number, prefabs: Prefabs): Piece[] {
  const well: Piece = { name: 'well', x: site.x + (random() - 0.5) * 3, z: site.z + (random() - 0.5) * 3, yaw: random() * Math.PI * 2 };
  const pieces = [well];
  const around = (angle: number, away: number) => ({ x: site.x + Math.cos(angle) * away, z: site.z + Math.sin(angle) * away });
  const fits = (name: PrefabName, x: number, z: number) =>
    pieces.every((piece) => Math.hypot(piece.x - x, piece.z - z) > SPACING * (prefabs[piece.name].radius + prefabs[name].radius));
  const facingWell = (x: number, z: number) => facing(x, z, well.x, well.z);

  const houses = 5 + Math.floor(random() * 3);
  for (let i = 0; i < houses; i++) {
    const kind = random();
    const name: PrefabName = kind < 0.35 ? 'house_ruin' : kind < 0.7 ? 'house_a' : 'house_b';
    for (let attempt = 0; attempt < 12; attempt++) {
      const angle = site.angle + ((i + random() * 0.6) / houses) * Math.PI * 2;
      const { x, z } = around(angle, HOUSES_AT[0] + random() * (HOUSES_AT[1] - HOUSES_AT[0]));
      if (!fits(name, x, z)) continue;
      pieces.push({ name, x, z, yaw: facingWell(x, z) + (random() - 0.5) * 0.5 });
      break;
    }
  }

  // The shrine stands apart, at the back of the village.
  for (let attempt = 0; attempt < 12; attempt++) {
    const { x, z } = around(site.angle + Math.PI + (random() - 0.5) * 1.6, SHRINE_AT);
    if (!fits('shrine', x, z)) continue;
    pieces.push({ name: 'shrine', x, z, yaw: facingWell(x, z) });
    break;
  }

  // The wall: the gate in the middle, and to each side the stretches still standing.
  const along = (name: PrefabName, step: number) => {
    const angle = site.angle + step * WALL_STEP;
    pieces.push({ name, ...around(angle, WALL_AT), yaw: angle + Math.PI / 2 });
  };
  along('gate', 0);
  const standing = [-2, -1, 1, 2].filter(() => random() < 0.7);
  for (const step of standing.length >= 2 ? standing : [-1, 1]) along('wall', step);

  // Jars left by a few of the doors.
  for (const house of pieces.filter((piece) => piece.name.startsWith('house'))) {
    if (random() < 0.5) continue;
    const reach = prefabs[house.name].radius * 0.75;
    const side = house.yaw + (random() < 0.5 ? 0.9 : -0.9);
    pieces.push({ name: 'jars', x: house.x - Math.sin(side) * reach, z: house.z + Math.cos(side) * reach, yaw: random() * Math.PI * 2 });
  }
  return pieces;
}

/** Builds the village of a site from the models made in Blender. */
export function buildVillage(mesh: MeshBuilder, site: Site, random: () => number, prefabs: Prefabs): Obstacle[] {
  const obstacles: Obstacle[] = [];
  const put = placer(mesh, prefabs, obstacles);
  // No two houses are quite the same mud.
  for (const { name, x, z, yaw } of villagePlan(site, random, prefabs)) put(name, { x, z, ground: site.level, yaw, tint: shadeOf(random, 0.08) });
  return obstacles;
}
