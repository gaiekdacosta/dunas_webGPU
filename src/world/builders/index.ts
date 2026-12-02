import type { MeshBuilder, Obstacle } from '../mesh';
import type { Prefab } from '../prefab';
import type { Site } from '../sites';
import { buildCamp } from './camp';
import { buildCave } from './cave';
import { buildOasis } from './oasis';
import { rng } from './shared';
import { buildTower } from './tower';
import { buildVillage } from './village';

/** The models made in Blender that the structures are put together from (public/models/<name>.mesh). */
export const PREFAB_NAMES = [
  'house_a', 'house_b', 'house_ruin', 'wall', 'gate', 'shrine', 'well', 'jars',
  'tower', 'tent_a', 'tent_b', 'firepit', 'pen', 'cave', 'boulder_a', 'boulder_b', 'boulder_c',
  'palm_a', 'palm_b', 'palm_c', 'grass', 'reeds',
] as const;
export type PrefabName = (typeof PREFAB_NAMES)[number];
export type Prefabs = Record<PrefabName, Prefab>;

const BUILDERS = { tower: buildTower, camp: buildCamp, cave: buildCave, oasis: buildOasis, village: buildVillage };

/**
 * Adds the structure of a site to a mesh and returns what the walker bumps into there.
 * The same site and seed always build the same structure.
 */
export function buildSite(mesh: MeshBuilder, site: Site, seed: number, prefabs: Prefabs): Obstacle[] {
  const random = rng(Math.imul(seed + 1, 0x9e3779b1) ^ Math.imul(Math.round(site.x), 0x85ebca77) ^ Math.imul(Math.round(site.z), 0xc2b2ae3d));
  return BUILDERS[site.kind](mesh, site, random, prefabs);
}
