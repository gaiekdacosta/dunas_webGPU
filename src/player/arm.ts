import { MeshBuilder } from '../world/mesh';
import { parsePrefab } from '../world/prefab';

// The player's left forearm, hand and wristwatch are modeled in Blender (assets/blender/arm.py,
// from a hand of the Blender Studio human base meshes) and exported to public/models/arm.mesh.
// Arm space, in meters: the watch sits at the origin, x runs to the fingers, y comes out of
// the back of the wrist (and of the watch face) and z points to the thumb side.

/** The watch face: its height above the middle of the wrist and its radius. The shader paints the dial there. */
export const DIAL = { height: 0.0314, radius: 0.0177 };

/**
 * The same arm with its hand cupped around a pocket compass (assets/blender/compass.py,
 * public/models/compass.mesh). Every vertex says which part it belongs to in its `extra.r`.
 */
export const COMPASS_PARTS = { brass: 0.25, lid: 0.5, dial: 1 };

/** The compass in the palm, in arm space, as the header of compass.mesh gives it. */
export interface CompassShape {
  /** The dial: its middle (x, y, z) and its radius. It is flat, square to y, and faces out of the palm (-y); the shader paints the rose and the needle on it. */
  face: [number, number, number, number];
  /** The lid turns about the line through this point (x, y) that runs parallel to z. */
  hinge: [number, number];
}

export function compassShape(header: Record<string, unknown>): CompassShape {
  const { face, hinge } = header as { face: { center: [number, number, number]; radius: number }; hinge: [number, number] };
  return { face: [...face.center, face.radius], hinge: [hinge[0], hinge[1]] };
}

/** Packs a model of the arm (the contents of arm.mesh or compass.mesh) like the meshes of world/mesh.ts. */
export function armMesh(data: ArrayBuffer): { vertices: ArrayBuffer; indices: Uint32Array<ArrayBuffer>; header: Record<string, unknown> } {
  const prefab = parsePrefab(data);
  const builder = new MeshBuilder();
  builder.place(prefab, { x: 0, y: 0, z: 0, yaw: 0 });
  return { ...builder.build(), header: prefab.header };
}
