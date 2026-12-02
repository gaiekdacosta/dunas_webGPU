"""The mountains on the horizon: two massifs of bare desert rock, seen only from kilometers
away through the haze. Each one is a height field raised from ridged noise, then worn down
the way real rock is: streams cut branching valleys back into it and leave sharp crests
between them, loose stone slides to its angle of rest, and the wind banks sand against the
foot. The result is reduced to a few tens of thousands of triangles, densest where it folds.

The long axis runs along x, the foot is at height 0 and a skirt goes on down below it, so the
base can sink into the dunes.
"""
import math

import bmesh
import bpy
import numpy as np

import common
from common import add, collection, modifier, apply, mix, positions, smoothstep

CELL = 16.0  # meters between samples of the height field
SKIRT = 200.0  # how far below the foot the skirt goes, in meters
TRIANGLES = 34000

# Linear albedo. Rock coated by desert varnish on the faces that stand, paler broken stone
# in the gullies and on the talus, lighter rock on the crests the wind keeps bare.
VARNISH = np.array([0.13, 0.088, 0.066])
ROCK = np.array([0.21, 0.155, 0.115])
SCREE = np.array([0.38, 0.29, 0.2])
CREST = np.array([0.31, 0.245, 0.185])


# --- noise ----------------------------------------------------------------------------

def _hash(ix, iy, seed):
    h = (ix.astype(np.uint32) * np.uint32(0x9E3779B1)) ^ (iy.astype(np.uint32) * np.uint32(0x85EBCA77)) ^ np.uint32((seed * 0xC2B2AE3D) & 0xFFFFFFFF)
    h ^= h >> np.uint32(15)
    h *= np.uint32(0x2C1B3C6D)
    h ^= h >> np.uint32(12)
    h *= np.uint32(0x297A2D39)
    h ^= h >> np.uint32(15)
    return h


def gnoise(x, y, seed=0):
    """Gradient noise in about -1..1 over arrays of coordinates."""
    fx, fy = np.floor(x), np.floor(y)
    ix, iy = fx.astype(np.int64), fy.astype(np.int64)
    tx, ty = x - fx, y - fy
    ux = tx * tx * tx * (tx * (tx * 6 - 15) + 10)
    uy = ty * ty * ty * (ty * (ty * 6 - 15) + 10)

    def corner(dx, dy):
        angle = _hash(ix + dx, iy + dy, seed).astype(np.float64) * (math.tau / 4294967296.0)
        return np.cos(angle) * (tx - dx) + np.sin(angle) * (ty - dy)

    low = corner(0, 0) * (1 - ux) + corner(1, 0) * ux
    high = corner(0, 1) * (1 - ux) + corner(1, 1) * ux
    return (low * (1 - uy) + high * uy) * 1.4142


def fbm(x, y, octaves=4, seed=0):
    total, amp = 0.0, 0.5
    for o in range(octaves):
        total = total + amp * gnoise(x, y, seed + o)
        x, y = x * 2.03 + 17.3, y * 2.03 - 9.1
        amp *= 0.5
    return total


def ridged(x, y, octaves=6, seed=0, gain=2.0):
    """Ridged multifractal in 0..1: sharp crests that branch into smaller sharp crests."""
    total, amp, weight, norm = 0.0, 0.5, 1.0, 0.0
    for o in range(octaves):
        signal = (1 - np.abs(gnoise(x, y, seed + o))) ** 2
        total = total + signal * weight * amp
        norm += amp
        weight = np.clip(signal * gain, 0, 1)
        x, y = x * 2.07 + 31.7, y * 2.07 + 11.3
        amp *= 0.5
    return total / norm


# --- erosion --------------------------------------------------------------------------

def _bilinear(h, px, py):
    ix, iy = px.astype(np.int64), py.astype(np.int64)
    fx, fy = px - ix, py - iy
    return h[iy, ix] * (1 - fx) * (1 - fy) + h[iy, ix + 1] * fx * (1 - fy) + h[iy + 1, ix] * (1 - fx) * fy + h[iy + 1, ix + 1] * fx * fy


def streams(h, rounds, strength, power=0.45, rest=0.95):
    """Erosion by running water (the stream power law, solved as Braun and Willett do):
    every sample drains to its lowest neighbor, the water of all that drains through a place
    cuts it down in proportion to its slope, and valleys work their way back into the rock,
    leaving sharp crests between them. Heights in meters; the rim of the map is the plain
    the streams run out to. Returns how much water passes each sample (its catchment, m2)."""
    ny, nx = h.shape
    count = ny * nx
    flat = h.reshape(-1)
    own = np.arange(count)
    shifts = [(dy, dx) for dy in (-1, 0, 1) for dx in (-1, 0, 1) if dy or dx]
    reach = np.array([math.hypot(dy, dx) * CELL for dy, dx in shifts])
    offset = np.array([dy * nx + dx for dy, dx in shifts])
    inner = np.zeros((ny, nx), dtype=bool)
    inner[1:-1, 1:-1] = True
    inner = inner.reshape(-1)
    area = np.full(count, CELL * CELL)
    for _ in range(rounds):
        padded = np.pad(h, 1, mode='edge')
        around = np.stack([padded[1 + dy:1 + dy + ny, 1 + dx:1 + dx + nx] for dy, dx in shifts], axis=-1).reshape(count, 8)
        fall = (flat[:, None] - around) / reach[None, :]
        best = np.argmax(fall, axis=1)
        steepest = fall[own, best]
        runs = inner & (steepest > 0)
        # A hollow fills up to its lowest side, as it would with what washes into it.
        pit = inner & ~runs
        flat[pit] = around[pit].min(axis=1) + 0.05
        to = np.where(runs, own + offset[best], own)
        length = reach[best]
        # How many samples downstream the plain is, by pointer doubling.
        hops = (to != own).astype(np.int64)
        jump = to.copy()
        for _ in range(14):
            hops = hops + hops[jump]
            jump = jump[jump]
        order = np.argsort(hops, kind='stable')
        starts = np.searchsorted(hops[order], np.arange(hops.max() + 2))
        area = np.full(count, CELL * CELL)
        for level in range(len(starts) - 2, 0, -1):
            nodes = order[starts[level]:starts[level + 1]]
            np.add.at(area, to[nodes], area[nodes])
        for level in range(1, len(starts) - 1):
            nodes = order[starts[level]:starts[level + 1]]
            cut = strength * area[nodes] ** power / length[nodes]
            flat[nodes] = (flat[nodes] + cut * flat[to[nodes]]) / (1 + cut)
        slide(h, 1, rest * CELL)
    return area.reshape(ny, nx)


def slide(h, rounds, rest):
    """Thermal erosion: wherever a slope stands steeper than `rest` (rise per cell), stone
    slides down until it does not."""
    for _ in range(rounds):
        for axis in (0, 1):
            for shift in (1, -1):
                excess = np.clip(h - np.roll(h, shift, axis) - rest, 0, None) * 0.2
                # Nothing slides across the edge of the map.
                if axis == 0:
                    excess[0 if shift == 1 else -1, :] = 0
                else:
                    excess[:, 0 if shift == 1 else -1] = 0
                h -= excess
                h += np.roll(excess, -shift, axis)
    return h


# --- shapes ---------------------------------------------------------------------------

def _grid(length, depth):
    nx, ny = int(length / CELL) + 1, int(depth / CELL) + 1
    x = (np.arange(nx) - (nx - 1) / 2) * CELL
    y = (np.arange(ny) - (ny - 1) / 2) * CELL
    return np.meshgrid(x, y)


def _edge(x, y, margin):
    """0 on the rim of the map, 1 from `margin` meters inside it."""
    away = np.minimum(np.minimum(x - x.min(), x.max() - x), np.minimum(y - y.min(), y.max() - y))
    return smoothstep(0.0, margin, away).astype(np.float64)


def sierra(seed):
    """A long serrated ridge: several summits in a row, saddles between them and spurs
    running down both flanks."""
    x, y = _grid(12000, 4800)
    wx = x + 380 * fbm(x / 2600, y / 2600, 3, seed + 20)
    wy = y + 460 * fbm(x / 2300 + 9, y / 2300, 3, seed + 21)
    # The crest line wanders, and its height rises to each summit and falls to each saddle.
    along = wx / 6000
    line = 380 * np.sin(along * 4.1 + 0.7) + 220 * np.sin(along * 9.3 + 2.0)
    crest = 1250.0
    for at, height, width in [(-0.72, -260, 0.12), (-0.5, 420, 0.1), (-0.2, 1150, 0.12), (0.06, -260, 0.08), (0.33, 700, 0.11), (0.6, -150, 0.1), (0.78, 250, 0.08)]:
        crest = crest + height * np.exp(-((along - at) / width) ** 2)
    crest = crest * np.clip(1.25 - np.abs(along) ** 2.6 * 1.3, 0, 1) ** 0.8
    half = 1650 + 450 * np.clip(crest / 2300, 0, 1)
    flank = np.clip(1 - np.abs(wy - line) / half, 0, None)
    relief = ridged(wx / 1700, wy / 1700, 5, seed) * 0.75 + ridged(wx / 560 + 5, wy / 560, 3, seed + 9) * 0.25
    teeth = ridged(wx / 330 + 3, wy / 330, 3, seed + 14)  # gendarmes along the crest
    return x, y, crest * flank ** 1.15 * (0.55 + 0.45 * relief) + 120 * flank ** 0.5 * relief + 260 * flank ** 3 * teeth


def massif(seed):
    """A broad block of mountains under one dominant peak, with a flat-topped shoulder (a
    mesa of harder rock) standing at one end."""
    x, y = _grid(10400, 4800)
    wx = x + 440 * fbm(x / 2400, y / 2400, 3, seed + 20)
    wy = y + 440 * fbm(x / 2400 + 9, y / 2400, 3, seed + 21)
    away = np.hypot(wx / 4700, wy / 2150)
    dome = 1050 * np.clip(1 - away, 0, None) ** 1.1
    peak = 1350 * np.clip(1 - np.hypot((wx + 1500) / 2000, (wy - 150) / 1550), 0, None) ** 1.4
    second = 560 * np.clip(1 - np.hypot((wx + 3300) / 1150, (wy + 250) / 1050), 0, None) ** 1.3
    relief = ridged(wx / 1900, wy / 1900, 5, seed) * 0.75 + ridged(wx / 620 + 5, wy / 620, 3, seed + 9) * 0.25
    teeth = ridged(wx / 330 + 3, wy / 330, 3, seed + 14)
    height = (dome + peak + second) * (0.55 + 0.45 * relief) + 110 * np.clip(1 - away, 0, None) ** 0.5 * relief + 0.1 * (peak + second) * teeth
    return x, y, height


def mesa(x, y, seed):
    """A table of harder rock: a level top, a wall of caprock around it and a long slope of
    fallen stone under the wall. Returns its height and where the caprock lies."""
    out = np.hypot((x - 2700) / 1500, (y + 100) / 1150) + 0.22 * fbm(x / 800, y / 800, 3, seed + 30)
    top = 700 + 16 * fbm(x / 450, y / 450, 3, seed + 31)
    wall, cliff = 0.44, 150.0
    talus = (top - cliff) * np.clip((1.08 - out) / (1.08 - wall - 0.03), 0, 1)
    height = np.where(out < wall, top, np.minimum(top, talus + cliff * np.clip(1 - (out - wall) / 0.03, 0, 1)))
    return height, out < wall


def _apron(x, y, rock, seed, height=240.0):
    """Sand blown against the foot of the rock: long ramps that climb the windward side."""
    foot = smoothstep(0.0, 260.0, rock) * (1 - smoothstep(260.0, 900.0, rock))
    reach = smoothstep(0.0, 1.0, np.clip(_blur(foot.astype(np.float64), 28) * 2.2, 0, 1))
    lee = 0.5 + 0.5 * np.clip(fbm(x / 1500, y / 1500, 3, seed + 40) * 2.0 + 0.1, -1, 1)
    waves = 1 + 0.2 * fbm(x / 420, y / 420, 2, seed + 41)
    return height * reach * lee * waves


def _blur(a, radius):
    """Box blur, twice: close enough to a round one."""
    for _ in range(2):
        for axis in (0, 1):
            pad = np.concatenate([np.repeat(np.take(a, [0], axis), radius, axis), a, np.repeat(np.take(a, [-1], axis), radius, axis)], axis)
            total = np.cumsum(pad, axis)
            n = a.shape[axis]
            hi = np.take(total, np.arange(2 * radius, 2 * radius + n), axis)
            lo = np.take(total, np.arange(0, n), axis)
            a = (hi - lo) / (2 * radius)
    return a


def relief(shape, seed, peak, cap=None):
    """The worn height field of a mountain and what covers each sample of it. `cap`: a slab
    of rock too hard for the streams, which keeps its flat top while they undercut it."""
    x, y, raw = shape(seed)
    h = raw * _edge(x, y, 650)
    hard = None
    if cap:
        table, capped = cap(x, y, seed)
        h = np.maximum(h, table)
        hard = (capped, table)
    h = slide(h, 8, 1.3 * CELL)  # nothing overhangs to begin with
    before = h.copy()
    for _ in range(11):
        water = streams(h, 5, 0.05)
        if hard:
            h[hard[0]] = np.maximum(h[hard[0]], hard[1][hard[0]])
    h *= peak / h.max()
    rock = np.clip(h, 0, None)
    sand = _apron(x, y, rock, seed)
    # Sand lies over the rock where it is deeper; a soft join, as drifts have.
    k = 22.0
    top = np.maximum(rock, sand) + k * 0.25 * np.clip(1 - np.abs(rock - sand) / k, 0, None) ** 2
    covered = smoothstep(-12.0, 14.0, sand - rock)
    top = top * _edge(x, y, 380)
    return {'x': x, 'y': y, 'height': top, 'cut': before * (peak / before.max()) - rock, 'water': water, 'sand': covered}


# --- mesh -----------------------------------------------------------------------------

def _sample(field, x0, y0, px, py):
    fx = np.clip((px - x0) / CELL, 0, field.shape[1] - 1.001)
    fy = np.clip((py - y0) / CELL, 0, field.shape[0] - 1.001)
    return _bilinear(field, fx, fy)


def mountain(name, shape, seed, peak, cap=None):
    coll = collection(name)
    land = relief(shape, seed, peak, cap)
    x, y, height = land['x'], land['y'], land['height']
    ny, nx = height.shape
    mesh = bpy.data.meshes.new(name)
    index = np.arange(ny * nx).reshape(ny, nx)
    quads = np.stack([index[:-1, :-1], index[:-1, 1:], index[1:, 1:], index[1:, :-1]], axis=-1).reshape(-1, 4)
    mesh.vertices.add(ny * nx)
    mesh.vertices.foreach_set('co', np.stack([x, y, height], axis=-1).astype(np.float32).ravel())
    mesh.loops.add(len(quads) * 4)
    mesh.loops.foreach_set('vertex_index', quads.astype(np.int32).ravel())
    mesh.polygons.add(len(quads))
    mesh.polygons.foreach_set('loop_start', np.arange(0, len(quads) * 4, 4, dtype=np.int32))
    mesh.polygons.foreach_set('loop_total', np.full(len(quads), 4, dtype=np.int32))
    mesh.update(calc_edges=True)
    obj = add(coll, name, mesh=mesh)
    # Fewer triangles where the ground is plain, all of them where it folds.
    modifier(obj, 'DECIMATE', ratio=TRIANGLES / (len(quads) * 2))
    apply(obj)

    # The skirt: the rim goes straight down, so the foot can sink into the dunes.
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    rim = [e for e in bm.edges if e.is_boundary]
    made = bmesh.ops.extrude_edge_only(bm, edges=rim)['geom']
    for v in (g for g in made if isinstance(g, bmesh.types.BMVert)):
        v.co.z = -SKIRT
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(obj.data)
    bm.free()
    facing = np.empty(len(obj.data.polygons) * 3, dtype=np.float32)
    obj.data.polygons.foreach_get('normal', facing)
    if facing.reshape(-1, 3)[:, 2].mean() < 0:
        obj.data.flip_normals()

    # Paint, from what the erosion left at each place.
    co = positions(obj.data).astype(np.float64)
    x0, y0 = x[0, 0], y[0, 0]
    at = lambda field: _sample(field, x0, y0, co[:, 0], co[:, 1])
    gy, gx = np.gradient(height, CELL)
    slope = at(np.hypot(gx, gy))  # rise over run
    bulge = at(-_blur(height - _blur(height, 3), 1))  # < 0 on crests, > 0 in hollows
    cut, sand = at(_blur(land['cut'], 1)), at(land['sand'])
    stream = at(np.log10(land['water']))  # 2.4 on a crest, 6 and more along a main wadi
    tall = co[:, 2]
    px, py = co[:, 0], co[:, 1]
    # Beds of rock lie almost level and show as bands on the faces.
    bed = tall / 95 + 1.3 * fbm(px / 2100, py / 2100, 2, seed + 50)
    band = 1 + 0.13 * np.sin(bed * math.tau) + 0.07 * np.sin(bed * math.tau * 2.3 + 1.0)
    tone = band * (1 + 0.1 * fbm(px / 500, py / 500, 3, seed + 51) + 0.07 * fbm(px / 130, py / 130, 2, seed + 52))
    steep = smoothstep(0.6, 1.0, slope)
    colors = mix(ROCK, VARNISH, steep) * tone[:, None]
    # Broken stone along the beds of the gullies, on the slopes that lie at their angle of
    # rest under the cliffs, and in every hollow.
    loose = np.clip(smoothstep(3.3, 4.3, stream) + 0.6 * smoothstep(1.0, 6.0, bulge) + 0.5 * (1 - smoothstep(0.35, 0.7, slope)), 0, 1) * (1 - 0.7 * steep)
    colors = mix(colors, SCREE * (1 + 0.08 * fbm(px / 300, py / 300, 2, seed + 53))[:, None], loose * 0.85)
    colors = mix(colors, CREST * tone[:, None], 0.55 * smoothstep(1.0, 7.0, -bulge) * smoothstep(250.0, 700.0, tall))
    # Sand: the aprons, and the dust that settles wherever the ground is gentle and low.
    gentle = (1 - smoothstep(0.18, 0.42, slope)) * (1 - smoothstep(120.0, 520.0, tall))
    # ... and the beds of the wadis, where it is washed down and blown up from the plain.
    gentle = np.maximum(gentle, smoothstep(4.3, 5.3, stream) * (1 - smoothstep(250.0, 800.0, tall)))
    dusted = np.clip(np.maximum(sand, gentle) + (tall <= 0.5), 0, 1)
    colors = mix(colors, common.SAND * (1 + 0.05 * fbm(px / 700, py / 700, 2, seed + 54))[:, None], dusted)
    common.paint(obj, colors, rough=0.9 + 0.05 * steep)
    common.shade(obj, 50)
    return coll, {'height': round(float(tall.max()), 1), 'length': round(float(px.max() - px.min()), 1)}


MODELS = {
    'mountain_a': lambda: mountain('mountain_a', sierra, seed=3, peak=2080.0),
    'mountain_b': lambda: mountain('mountain_b', massif, seed=8, peak=1720.0, cap=mesa),
}


def export(name):
    coll, extra = MODELS[name]()
    return common.export(coll, name, occlusion=420.0, occlusion_strength=0.6, collide=False, extra=extra)
