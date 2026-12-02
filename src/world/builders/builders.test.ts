import { describe, expect, it } from 'vitest';
import { MeshBuilder, VERTEX_BYTES } from '../mesh';
import { readModel } from '../models.fixture';
import { parsePrefab } from '../prefab';
import { LEVEL_RADIUS, type Site, type SiteKind } from '../sites';
import { buildSite, PREFAB_NAMES, type Prefabs } from './index';
import { rng } from './shared';
import { villagePlan } from './village';

// The models as Blender exported them (assets/blender), read from public/models.
const prefabs = Object.fromEntries(PREFAB_NAMES.map((name) => [name, parsePrefab(readModel(name))])) as Prefabs;

function build(kind: SiteKind) {
  const site: Site = { kind, x: 1200, z: -800, level: 40, water: kind === 'oasis' ? 38.4 : 40, angle: 0.7 };
  const mesh = new MeshBuilder();
  const obstacles = buildSite(mesh, site, 1234, prefabs);
  const { vertices, indices } = mesh.build();
  const floats = new Float32Array(vertices);
  const positions: number[][] = [];
  for (let v = 0; v < vertices.byteLength / VERTEX_BYTES; v++) {
    positions.push([floats[v * 8], floats[v * 8 + 1], floats[v * 8 + 2]]);
  }
  return { site, positions, floats, vertices, indices, obstacles };
}

describe.each(['tower', 'camp', 'cave', 'oasis', 'village'] as const)('the %s', (kind) => {
  const built = build(kind);

  it('is a real mesh: triangles over finite vertices', () => {
    expect(built.indices.length).toBeGreaterThan(300);
    expect(built.indices.length % 3).toBe(0);
    expect(built.indices.reduce((most, index) => Math.max(most, index), 0)).toBeLessThan(built.positions.length);
    for (const p of built.positions) for (const c of p) expect(Number.isFinite(c)).toBe(true);
  });

  it('has unit normals', () => {
    for (let v = 0; v < built.positions.length; v += 7) {
      const n = Math.hypot(built.floats[v * 8 + 3], built.floats[v * 8 + 4], built.floats[v * 8 + 5]);
      expect(n).toBeCloseTo(1, 2);
    }
  });

  it('stands on its site: inside the leveled ground, rooted in it, not floating', () => {
    const reach = built.positions.reduce((most, p) => Math.max(most, Math.hypot(p[0] - built.site.x, p[2] - built.site.z)), 0);
    expect(reach).toBeLessThan(45);
    const lowest = built.positions.reduce((least, p) => Math.min(least, p[1]), Infinity);
    expect(lowest).toBeLessThanOrEqual(built.site.level - 0.05);
    expect(lowest).toBeGreaterThan(built.site.level - 12);
  });

  it('gives the walker something to bump into', () => {
    expect(built.obstacles.length).toBeGreaterThan(0);
    for (const o of built.obstacles) {
      expect(o.radius).toBeGreaterThan(0.1);
      expect(Math.hypot(o.x - built.site.x, o.z - built.site.z)).toBeLessThan(45);
    }
  });
});

describe('structures by kind', () => {
  const top = (kind: SiteKind) => {
    const built = build(kind);
    return built.positions.reduce((most, p) => Math.max(most, p[1]), -Infinity) - built.site.level;
  };

  it('raises the tower well above everything else, as a landmark', () => {
    expect(top('tower')).toBeGreaterThan(12);
    expect(top('tower')).toBeLessThan(24);
    expect(top('camp')).toBeLessThan(4.5); // low tents
  });

  it('grows palms taller than a person around the oasis', () => {
    expect(top('oasis')).toBeGreaterThan(5);
  });

  it('pitches the tents of the camp around its fire, and keeps the oasis green down to the shore', () => {
    // Far more goes into these than the few models they are made of: each is placed many times.
    expect(build('camp').positions.length).toBeGreaterThan(4 * prefabs.tent_b.vertexCount);
    expect(build('oasis').positions.length).toBeGreaterThan(8 * prefabs.palm_a.vertexCount + 300 * prefabs.grass.vertexCount);
  });

  it('leaves the water of the oasis to the renderer: no sheet of triangles lies on the pool', () => {
    const { site, positions, indices } = build('oasis');
    // A triangle of the old water sheet had its three corners exactly at the water level.
    let flat = 0;
    for (let i = 0; i < indices.length; i += 3) {
      if ([0, 1, 2].every((k) => positions[indices[i + k]][1] === Math.fround(site.water))) flat++;
    }
    expect(flat).toBe(0);
  });

  it('opens the cave towards the side it faces: the walker gets in through the mouth and nowhere else', () => {
    const { site, obstacles } = build('cave');
    /** How close to the middle of the rock a straight walk from outside gets, coming from a direction. */
    const closest = (angle: number) => {
      for (let away = 44; away > 0; away -= 0.25) {
        const [x, z] = [site.x + Math.cos(angle) * away, site.z + Math.sin(angle) * away];
        if (obstacles.some((o) => Math.hypot(x - o.x, z - o.z) < o.radius)) return away;
      }
      return 0;
    };
    expect(closest(site.angle)).toBeLessThan(9); // deep into the rock
    for (let turn = 0.5; turn < Math.PI * 2 - 0.5; turn += 0.25) expect(closest(site.angle + turn)).toBeGreaterThan(10);
  });

  it('builds the tower of many stones, not of a few big panels', () => {
    expect(build('tower').indices.length / 3).toBeGreaterThan(4000);
  });

  it('builds the same structure again for the same site and seed', () => {
    expect(new Uint8Array(build('camp').vertices)).toEqual(new Uint8Array(build('camp').vertices));
  });
});

describe('the models made in Blender', () => {
  it.each(PREFAB_NAMES)('%s stands on the ground at its origin, with whole triangles', (name) => {
    const prefab = prefabs[name];
    expect(prefab.vertexCount).toBeGreaterThan(30);
    expect(prefab.indices.length % 3).toBe(0);
    let lowest = Infinity;
    let highest = -Infinity;
    for (let v = 0; v < prefab.vertexCount; v++) {
      for (let k = 0; k < 3; k++) expect(Number.isFinite(prefab.floats[v * 6 + k])).toBe(true);
      lowest = Math.min(lowest, prefab.floats[v * 6 + 1]);
      highest = Math.max(highest, prefab.floats[v * 6 + 1]);
    }
    // Nothing floats: the lowest point touches the ground (a well goes below it). Nothing is taller than a tower.
    expect(lowest).toBeLessThan(0.1);
    expect(highest).toBeLessThan(20);
    expect(prefab.radius).toBeGreaterThan(0.3);
    expect(prefab.radius).toBeLessThan(25);
  });
});

describe('the plan of a village', () => {
  const site: Site = { kind: 'village', x: -300, z: 900, level: 12, water: 12, angle: 2.1 };
  const plan = villagePlan(site, rng(77), prefabs);
  const named = (start: string) => plan.filter((piece) => piece.name.startsWith(start));

  it('gathers a handful of houses around a well, with a shrine and a gate', () => {
    expect(named('house').length).toBeGreaterThanOrEqual(4);
    expect(named('well').length).toBe(1);
    expect(named('shrine').length).toBe(1);
    expect(named('gate').length).toBe(1);
    expect(named('wall').length).toBeGreaterThanOrEqual(2);
  });

  it('stays on the ground leveled for it', () => {
    const radius = LEVEL_RADIUS[4];
    for (const piece of plan) expect(Math.hypot(piece.x - site.x, piece.z - site.z) + prefabs[piece.name].radius * 0.5).toBeLessThan(radius);
  });

  it('never builds one house into another, or over the well', () => {
    const solid = plan.filter((piece) => /house|well|shrine/.test(piece.name));
    for (const a of solid) {
      for (const b of solid) {
        if (a !== b) expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThan(0.8 * (prefabs[a.name].radius + prefabs[b.name].radius));
      }
    }
  });

  it('turns the doors of the houses towards the well', () => {
    const [well] = named('well');
    for (const house of named('house')) {
      // The door is on the model's +z side; a quarter turn takes +x to +z.
      const door = [-Math.sin(house.yaw), Math.cos(house.yaw)];
      const toWell = [well.x - house.x, well.z - house.z];
      expect(door[0] * toWell[0] + door[1] * toWell[1]).toBeGreaterThan(0);
    }
  });

  it('is the same village for the same site, and another one elsewhere', () => {
    expect(villagePlan(site, rng(77), prefabs)).toEqual(plan);
    expect(villagePlan(site, rng(78), prefabs)).not.toEqual(plan);
  });
});
