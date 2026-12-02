"""The relics the compass leads to: four things of solid gold, lost in the desert for a few
thousand years. A chalice, the statuette of a seated cat, a scarab on its base and a crown.

Each stands upright on the ground plane with the middle of its base at the origin; the game
sinks and tilts it in the sand. Gold is soft: they are dented, rubbed bright where hands and
sand reach, dull and reddish in the creases, with sand caked where it cannot blow away.

The `sway` attribute is what the game takes for metal here: 1 on gold, 0 on sand and stones.
"""
import math

import bmesh
import numpy as np
from mathutils import Matrix, Vector

import common
from common import add, collection, fbm, mix, modifier, apply, positions, smoothstep, vertex_normals

# Linear: the color of gold is the color of its reflection.
GOLD = np.array([1.0, 0.72, 0.30])
GOLD_DEEP = np.array([0.62, 0.33, 0.10])
TURQUOISE = np.array([0.05, 0.33, 0.34])
LAPIS = np.array([0.03, 0.06, 0.28])


def hollows(mesh):
    """How far each vertex lies below its neighbors, in shares of the distance to them:
    positive in a crease, negative on a ridge."""
    co = positions(mesh).astype(np.float64)
    normal = vertex_normals(mesh)
    edges = np.empty(len(mesh.edges) * 2, dtype=np.int32)
    mesh.edges.foreach_get('vertices', edges)
    a, b = edges[0::2], edges[1::2]
    total = np.zeros_like(co)
    reach = np.zeros(len(co))
    count = np.zeros(len(co))
    length = np.linalg.norm(co[a] - co[b], axis=1)
    for near, far in ((a, b), (b, a)):
        np.add.at(total, near, co[far])
        np.add.at(reach, near, length)
        np.add.at(count, near, 1)
    count = np.maximum(count, 1)
    return (((total / count[:, None] - co) * normal).sum(axis=1) / np.maximum(reach / count, 1e-9)).astype(np.float32)


def gild(obj, seed, caked=0.5, engraved=None, smooth=50):
    """Paints old gold over the whole object. `caked`: how much sand sticks in its creases.
    `engraved`: per vertex, 1 where a pattern is cut into it."""
    mesh = obj.data
    co = positions(mesh)
    normal = vertex_normals(mesh)
    hollow = hollows(mesh)
    crease = smoothstep(0.02, 0.22, hollow)
    if engraved is not None:
        crease = np.maximum(crease, 0.85 * np.asarray(engraved, dtype=np.float32))
    ridge = smoothstep(0.02, 0.22, -hollow)
    stain = np.clip(fbm(co, 28.0, octaves=3, seed=seed), 0, 1)
    tone = 1 + 0.05 * fbm(co, 14.0, octaves=2, seed=seed + 1) + 0.04 * fbm(co, 130.0, octaves=2, seed=seed + 2)
    color = mix(GOLD[None, :] * tone[:, None], GOLD_DEEP, np.clip(0.85 * crease + 0.45 * stain - 0.2 * ridge, 0, 0.9))
    rough = np.clip(0.33 + 0.12 * crease - 0.1 * ridge + 0.06 * stain + 0.03 * fbm(co, 300.0, octaves=2, seed=seed + 3), 0.22, 0.45)
    metal = np.ones(len(co), dtype=np.float32)
    # Sand stays in the deepest creases and on what faces up near the ground.
    grit = fbm(co, 45.0, octaves=2, seed=seed + 4)
    low = 1 - smoothstep(0.0, 0.05, co[:, 2])
    sandy = (smoothstep(0.02, 0.22, hollow) * caked + 0.5 * low * smoothstep(0.3, 0.9, normal[:, 2]) + 0.25 * grit) > 0.45
    color[sandy] = common.SAND[None, :] * (1 + 0.08 * grit[sandy])[:, None]
    rough[sandy] = 0.9
    metal[sandy] = 0
    common.paint(obj, color, rough=rough, sway=metal)
    common.shade(obj, smooth)
    return obj


def dent(obj, depth, size, seed):
    """Soft metal that has been dropped and buried: broad shallow dents, and nothing quite round."""
    common.roughen(obj, depth, 1 / size, seed=seed, octaves=2)
    return obj


def turned(coll, name, profile, turns, wave=None):
    """A profile of (radius, height) points turned around the vertical axis; a point on the
    axis closes the surface there. `wave(index, angle)` scales the radius of a point around
    the turn. Returns the object and the index of the point each vertex came from."""
    bm = bmesh.new()
    rows, source = [], []
    for index, (radius, height) in enumerate(profile):
        if radius == 0:
            rows.append([bm.verts.new((0, 0, height))])
            source.append(index)
            continue
        row = []
        for i in range(turns):
            a = i / turns * math.tau
            r = radius * (wave(index, a) if wave else 1.0)
            row.append(bm.verts.new((r * math.cos(a), r * math.sin(a), height)))
        rows.append(row)
        source += [index] * turns
    for low, high in zip(rows, rows[1:]):
        for j in range(turns):
            k = (j + 1) % turns
            if len(low) == 1:
                bm.faces.new((low[0], high[j], high[k]))
            elif len(high) == 1:
                bm.faces.new((low[j], low[k], high[0]))
            else:
                bm.faces.new((low[j], low[k], high[k], high[j]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return add(coll, name, bm), np.array(source)


# --- chalice --------------------------------------------------------------------------

def chalice(name, seed):
    """A goblet raised from one sheet and turned: a spreading foot, a knop on the stem, and a
    bowl fluted below and chased with a running key between two lines above."""
    coll = collection(name)
    turns = 40
    outside = [(0.0, 0.004), (0.045, 0.002), (0.063, 0.0), (0.0665, 0.003), (0.0665, 0.008), (0.06, 0.013), (0.045, 0.02), (0.03, 0.03),
               (0.02, 0.045), (0.015, 0.065), (0.0135, 0.086), (0.016, 0.096), (0.027, 0.103), (0.0315, 0.112), (0.027, 0.121),
               (0.016, 0.128), (0.0135, 0.14), (0.015, 0.154), (0.022, 0.164), (0.04, 0.174), (0.058, 0.188), (0.0675, 0.202)]
    flutes = (18, 21)  # points of the profile whose radius swells into lobes
    knop = (12, 14)
    frieze = len(outside)
    # The band of the key: a line cut above and below it, and five rows the pattern is cut on.
    outside += [(0.0694, 0.207), (0.0687, 0.2095)] + [(0.0703 + 0.0011 * i, 0.2135 + 0.0062 * i) for i in range(6)] + [(0.0752, 0.2475), (0.0764, 0.25)]
    lip = len(outside)
    outside += [(0.0772, 0.262), (0.079, 0.27), (0.0776, 0.2718)]
    inside = [(0.0745, 0.262), (0.0725, 0.24), (0.0675, 0.212), (0.0565, 0.193), (0.039, 0.18), (0.02, 0.172), (0.0, 0.169)]
    profile = outside + inside

    def wave(index, angle):
        if flutes[0] <= index <= flutes[1]:
            return 1 + 0.08 * math.sin((index - flutes[0] + 0.6) / (flutes[1] - flutes[0] + 1.2) * math.pi) * abs(math.cos(angle * 4))
        if knop[0] <= index <= knop[1]:
            return 1 + 0.05 * math.cos(angle * 10)
        return 1.0

    obj, source = turned(coll, name, profile, turns, wave)
    co = positions(obj.data)
    step = np.round(np.arctan2(co[:, 1], co[:, 0]) / math.tau * turns).astype(int) % turns
    # A running key, five steps wide and four rows high, cut into the band.
    key = ['10111', '10101', '10101', '11101']
    row = source - (frieze + 2) - 1
    cut = np.zeros(len(co), dtype=bool)
    on_band = (row >= 0) & (row < 4)
    cut[on_band] = [key[r][s % 5] == '0' for r, s in zip(row[on_band], step[on_band])]
    cut |= np.isin(source, [frieze + 1, lip - 2])
    radial = co.copy()
    radial[:, 2] = 0
    radial /= np.maximum(np.linalg.norm(radial, axis=1, keepdims=True), 1e-9)
    co -= radial * (0.0011 * cut)[:, None]
    # It was stepped on once: the lip is no longer a circle.
    high = smoothstep(0.16, 0.27, co[:, 2])
    co[:, 0] *= 1 + 0.045 * high
    co[:, 1] *= 1 - 0.035 * high
    obj.data.vertices.foreach_set('co', co.ravel())
    dent(obj, 0.0016, 0.07, seed)
    gild(obj, seed, caked=0.55, engraved=cut)
    return coll


# --- crown ----------------------------------------------------------------------------

def crown(name, seed):
    """A circlet of sheet gold: a band between two beaded edges, twelve leaves standing on
    it, tall and short in turn, and a stone set under each tall one."""
    coll = collection(name)
    leaves, width = 12, 6
    turns = leaves * width
    radius, band = 0.112, 0.046
    heights = [0.0, 0.004, 0.0085, 0.023, 0.0375, 0.042, band]
    beads = (1, 5)
    bm = bmesh.new()
    marks = []  # per vertex: 1 on a bead, 2 on the rib of a leaf, 0 elsewhere

    def ring_point(turn, height, out=0.0):
        a = turn / turns * math.tau
        r = radius + out + 0.1 * max(height - band, 0)  # the leaves lean out a little
        return (r * math.cos(a), r * math.sin(a), height)

    rows = []
    for index, height in enumerate(heights):
        rows.append([bm.verts.new(ring_point(i, height, 0.0016 if index in beads else 0.0)) for i in range(turns)])
        marks += [1 if index in beads else 0] * turns
    for low, high in zip(rows, rows[1:]):
        for j in range(turns):
            bm.faces.new((low[j], low[(j + 1) % turns], high[(j + 1) % turns], high[j]))
    for leaf in range(leaves):
        tall = leaf % 2 == 0
        rise = 0.062 if tall else 0.034
        middle = leaf * width + width / 2
        below = [rows[-1][(leaf * width + i) % turns] for i in range(width + 1)]
        for share, narrow in ((0.36, 0.74), (0.7, 0.42), (1.0, 0.07)):
            row = []
            for i in range(width + 1):
                offset = (i - width / 2) * narrow
                row.append(bm.verts.new(ring_point(middle + offset, band + rise * share, 0.0022 * (1 - abs(offset) / (width / 2 * narrow)) if tall else 0.0)))
                marks.append(2 if i == width // 2 and tall else 0)
            for i in range(width):
                bm.faces.new((below[i], below[i + 1], row[i + 1], row[i]))
            below = row
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    obj = add(coll, name, bm)
    common.set_float(obj.data, 'mark', marks)
    modifier(obj, 'SOLIDIFY', thickness=0.0026, offset=-1)
    apply(obj)
    # Bent out of round and knocked about.
    common.move(obj, lambda co: co * np.array([1.04, 0.955, 1.0]))
    dent(obj, 0.0022, 0.09, seed)

    # Stones under the tall leaves, turquoise and lapis in turn, each in its collet.
    stones = []
    for leaf in range(0, leaves, 2):
        a = (leaf * width + width / 2) / turns * math.tau
        out = Vector((math.cos(a) * 1.04, math.sin(a) * 0.955, 0))
        at = Vector((radius * out.x, radius * out.y, 0.023))
        turn = out.normalized().to_track_quat('Z', 'Y').to_matrix().to_4x4()
        collet = common.lathe(coll, name + '.collet', [(0.0128, -0.001), (0.0128, 0.0028), (0.0104, 0.0034)], segments=12)
        collet.matrix_world = Matrix.Translation(at) @ turn
        apply(collet)
        gild(collet, seed + leaf, caked=0.2)
        bm = bmesh.new()
        bmesh.ops.create_uvsphere(bm, u_segments=10, v_segments=6, radius=0.0104)
        bmesh.ops.delete(bm, geom=[v for v in bm.verts if v.co.z < -1e-6], context='VERTS')
        bmesh.ops.scale(bm, vec=(1, 1.25, 0.5), verts=bm.verts)
        stone = add(coll, name + '.stone', bm)
        stone.matrix_world = Matrix.Translation(at + out.normalized() * 0.002) @ turn
        apply(stone)
        color = TURQUOISE if leaf % 4 == 0 else LAPIS
        common.paint(stone, color, rough=0.28, sway=0.0, vary=0.25, vary_scale=120.0, seed=seed + leaf)
        common.shade(stone, 60)
        stones.append(stone)

    mark = common.get_float(obj.data, 'mark')
    gild(obj, seed, caked=0.3, smooth=40)
    # Rubbed bright along the beads and the ribs.
    rough = common.get_float(obj.data, 'rough')
    metal = common.get_float(obj.data, 'sway')
    rough[(mark > 0.5) & (metal > 0.5)] = 0.23
    common.set_float(obj.data, 'rough', rough)
    return coll


# --- scarab ---------------------------------------------------------------------------

def scarab_height(x, y):
    """Height of the carved beetle over its base, in meters, at points of the base (the head
    to +x). Three shields meet in creases: the wing cases, the thorax and the head."""
    def shield(cx, rx, ry, top, power=2.0):
        d = np.abs((x - cx) / rx) ** power + np.abs(y / ry) ** power
        return top * np.sqrt(np.clip(1 - d, 0, None))

    wings = shield(-0.042, 0.083, 0.074, 0.07, 2.3)
    thorax = shield(0.058, 0.042, 0.07, 0.06, 2.3)
    head = shield(0.103, 0.03, 0.043, 0.036)
    # The front of the head is cut into teeth.
    teeth = shield(0.118, 0.024, 0.05, 0.02) * (0.55 + 0.45 * np.cos(y / 0.05 * math.pi * 5.0) ** 2)
    body = np.maximum(np.maximum(wings, thorax), np.maximum(head, teeth))
    # The line where the wing cases meet, and the ribs along them.
    on_wings = (wings > thorax) & (wings > 0)
    body -= on_wings * 0.0035 * np.exp(-((y / 0.0035) ** 2))
    body -= on_wings * 0.0012 * (0.5 + 0.5 * np.cos(y / 0.074 * math.pi * 9)) * smoothstep(0.004, 0.012, np.abs(y))

    # Legs folded against the body: three ridges a side.
    def ridge(ax, ay, bx, by, radius, top):
        px, py = x - ax, np.abs(y) - ay
        dx, dy = bx - ax, by - ay
        t = np.clip((px * dx + py * dy) / (dx * dx + dy * dy), 0, 1)
        d = np.hypot(px - dx * t, py - dy * t) / radius
        return top * np.sqrt(np.clip(1 - d * d, 0, None))

    legs = np.maximum(np.maximum(ridge(0.07, 0.055, 0.108, 0.078, 0.009, 0.017), ridge(0.0, 0.07, -0.035, 0.09, 0.009, 0.016)),
                      ridge(-0.06, 0.066, -0.118, 0.07, 0.009, 0.016))
    return np.maximum(body, legs)


def scarab(name, seed):
    """A heart scarab: the beetle carved in the round on an oval base."""
    coll = collection(name)
    half, thick = (0.15, 0.1), 0.024
    nx, ny = 150, 100
    u, v = np.meshgrid(np.linspace(-1, 1, nx + 1), np.linspace(-1, 1, ny + 1), indexing='ij')
    # A square grid drawn onto the oval.
    x = half[0] * u * np.sqrt(1 - v * v / 2)
    y = half[1] * v * np.sqrt(1 - u * u / 2)
    edge = smoothstep(1.0, 0.93, np.sqrt((x / half[0]) ** 2 + (y / half[1]) ** 2))  # the base is rounded over at its rim
    z = thick * (0.8 + 0.2 * edge) + scarab_height(x, y)
    bm = bmesh.new()
    grid = [[bm.verts.new((x[i, j], y[i, j], z[i, j])) for j in range(ny + 1)] for i in range(nx + 1)]
    for i in range(nx):
        for j in range(ny):
            bm.faces.new((grid[i][j], grid[i + 1][j], grid[i + 1][j + 1], grid[i][j + 1]))
    rim = [grid[i][0] for i in range(nx)] + [grid[nx][j] for j in range(ny)] + [grid[i][ny] for i in range(nx, 0, -1)] + [grid[0][j] for j in range(ny, 0, -1)]
    foot = [bm.verts.new((p.co.x * 1.012, p.co.y * 1.012, 0)) for p in rim]
    for i in range(len(rim)):
        k = (i + 1) % len(rim)
        bm.faces.new((rim[i], rim[k], foot[k], foot[i]))
    bm.faces.new(foot)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    obj = add(coll, name, bm)
    dent(obj, 0.0012, 0.06, seed)
    common.thin(obj, 3700 / (len(obj.data.polygons) * 2))
    gild(obj, seed, caked=0.7)
    return coll


# --- idol -----------------------------------------------------------------------------

def blob(coll, radii, location, tilt=0.0):
    obj = common.ball(coll, 'part', 1.0, location=location, detail=3, squash=radii)
    obj.rotation_euler = (0, tilt, 0)
    return obj


def idol(name, seed):
    """A cat seated upright on a plinth, as they were cast for the temples: long ears, a
    straight back, forelegs together, the tail laid along the right flank, a collar."""
    coll = collection(name)
    base = 0.034
    parts = [
        blob(coll, (0.052, 0.045, 0.095), (-0.012, 0, base + 0.1), tilt=math.radians(10)),  # the body, leaning to the shoulders
        blob(coll, (0.045, 0.04, 0.06), (0.012, 0, base + 0.155)),                           # chest
        blob(coll, (0.035, 0.037, 0.032), (0.034, 0, base + 0.262)),                         # head
        blob(coll, (0.016, 0.02, 0.014), (0.058, 0, base + 0.253)),                          # muzzle
    ]
    parts.append(common.rod(coll, 'part', (0.014, 0, base + 0.19), (0.03, 0, base + 0.25), 0.03, 0.025, sides=16))  # neck
    for side in (-1, 1):
        parts.append(blob(coll, (0.058, 0.03, 0.052), (-0.03, side * 0.04, base + 0.05)))                           # haunch
        parts.append(blob(coll, (0.036, 0.014, 0.011), (0.022, side * 0.05, base + 0.009)))                         # hind paw
        parts.append(common.rod(coll, 'part', (0.036, side * 0.02, base + 0.16), (0.05, side * 0.02, base + 0.012), 0.017, 0.0135, sides=12))  # foreleg
        parts.append(blob(coll, (0.023, 0.015, 0.011), (0.064, side * 0.02, base + 0.009)))                         # forepaw
        # Ears: tall, set well apart, cupped forward.
        ear = common.rod(coll, 'part', (0.024, side * 0.023, base + 0.28), (0.02, side * 0.031, base + 0.336), 0.019, 0.002, sides=12)
        ear.scale = (0.5, 1, 1)
        parts.append(ear)
    # The tail comes around the right flank and ends by the forepaws.
    path = [(-0.085, 0.0, 0.016), (-0.08, -0.04, 0.014), (-0.05, -0.068, 0.013), (-0.005, -0.074, 0.012), (0.04, -0.07, 0.011)]
    for a, b in zip(path, path[1:]):
        parts.append(common.rod(coll, 'part', (a[0], a[1], base + a[2]), (b[0], b[1], base + b[2]), 0.012, 0.011, sides=10))
        parts.append(blob(coll, (0.0115,) * 3, (b[0], b[1], base + b[2])))
    # A broad collar, and the plinth.
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, segments=24, radius1=0.041, radius2=0.03, depth=0.014)
    collar = add(coll, 'part', bm)
    collar.matrix_world = Matrix.Translation((0.02, 0, base + 0.205)) @ Matrix.Rotation(math.radians(16), 4, 'Y')
    parts.append(collar)
    parts.append(common.box(coll, 'part', (0.2, 0.125, base), location=(0.005, 0, base / 2)))

    obj = common.join(parts, name)
    common.fuse(obj, 0.0028)
    modifier(obj, 'SMOOTH', factor=0.6, iterations=6)
    apply(obj)
    # What rests on the ground stays flat.
    common.move(obj, lambda co: np.stack([co[:, 0], co[:, 1], np.maximum(co[:, 2], 0)], axis=1))
    dent(obj, 0.0012, 0.05, seed)
    common.thin(obj, 3800 / len(obj.data.polygons) / 2)
    gild(obj, seed, caked=0.5)
    return coll


MODELS = {
    'relic_chalice': lambda: chalice('relic_chalice', 61.0),
    'relic_idol': lambda: idol('relic_idol', 62.0),
    'relic_scarab': lambda: scarab('relic_scarab', 63.0),
    'relic_crown': lambda: crown('relic_crown', 64.0),
}


def export(name):
    return common.export(MODELS[name](), name, occlusion=0.12, occlusion_strength=0.7, collide=False)
