import type { MeshBuilder, Obstacle, Vec3 } from '../mesh';
import { placedObstacles } from '../prefab';
import type { PrefabName, Prefabs } from './index';

/** How far into the ground every model is set, in meters: nothing shows a gap under it. */
const SUNK = 0.1;

/** Repeatable random numbers in 0..1 from a seed (mulberry32). */
export function rng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Where one model goes. `solid` false leaves the walker free to step over it. */
export interface Spot {
  x: number;
  z: number;
  /** Height of the ground there. */
  ground: number;
  yaw: number;
  scale?: number;
  tint?: Vec3;
  solid?: boolean;
}

/** Sets models made in Blender into a mesh and collects what the walker bumps into. */
export function placer(mesh: MeshBuilder, prefabs: Prefabs, obstacles: Obstacle[]) {
  return (name: PrefabName, { x, z, ground, yaw, scale, tint, solid = true }: Spot): void => {
    const placement = { x, y: ground - SUNK * (scale ?? 1), z, yaw, scale, tint };
    mesh.place(prefabs[name], placement);
    if (solid) obstacles.push(...placedObstacles(prefabs[name], placement));
  };
}

/** A turn that brings a model's front (its +z side) to face a point from where it stands. */
export function facing(x: number, z: number, towardsX: number, towardsZ: number): number {
  return Math.atan2(towardsZ - z, towardsX - x) - Math.PI / 2;
}

/** A slightly different shade for every copy of a model: `spread` is the most it strays from 1. */
export function shadeOf(random: () => number, spread: number): Vec3 {
  const tone = 1 + (random() * 2 - 1) * spread;
  return [tone, tone * (0.98 + random() * 0.04), tone * (0.97 + random() * 0.06)];
}
