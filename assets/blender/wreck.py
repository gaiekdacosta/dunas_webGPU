"""The wreck the walk begins at: a single-engine, high-wing light airplane that came down
on a dune. It ploughed in nose first and slid: the cowling is crushed and half buried, the
upper cowl sprang off the engine, the right wing tore away at the root and lies behind, the
left one dug its tip in and buckled, the tail cone broke its back and the door hangs open,
which is how the pilot got out.

The plane is built whole in its own frame (x to the nose, y to the left wing, z up from the
ground it would stand on), damaged there, and then each piece is laid where it ended up.
The ground plane is z = 0 and the middle of the wreck is the origin; the game tilts all of
it with the slope of the dune.
"""
import math
import random

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector

import common
from common import add, apply, collection, fbm, mix, modifier, paint, positions, smoothstep, vertex_normals

# Linear colors.
WHITE = np.array([0.74, 0.72, 0.66])        # paint, a few years in the sun
BLUE = np.array([0.035, 0.11, 0.30])        # the stripe
NAVY = np.array([0.012, 0.03, 0.09])        # its pinstripe
ALUMINUM = np.array([0.52, 0.53, 0.55])     # bare skin where the paint was scraped off
PRIMER = np.array([0.30, 0.36, 0.13])       # zinc chromate, inside the structure
GLASS = np.array([0.015, 0.02, 0.024])
RUBBER = np.array([0.018, 0.018, 0.018])
SOOT = np.array([0.012, 0.011, 0.01])
STEEL = np.array([0.16, 0.16, 0.17])
CASE = np.array([0.20, 0.21, 0.22])         # the engine's crankcase
RUST = np.array([0.23, 0.10, 0.045])        # exhaust pipes
PANEL = np.array([0.02, 0.02, 0.022])
LEATHER = np.array([0.20, 0.115, 0.06])
CANVAS = np.array([0.20, 0.23, 0.13])
TRIM = np.array([0.30, 0.29, 0.26])         # the cabin lining
DUNE = common.SAND * 0.9                    # heaped sand: a touch darker than the dust, as the rippled ground around it is

# What the shader takes for a smooth, made surface instead of stone (see structures/gbuffer.wgsl):
# any sway at all. This little moves it by a millimeter in the wind.
SLEEK = 0.012

NOSE = 2.6          # x of the tip of the spinner
ROOF = 2.05         # height of the top of the cabin, where the wing sits
BELLY = 0.62
HALF_SPAN = 5.5
CHORD = (1.63, 1.13)  # at the root and at the tip
WING_LE = 2.2       # how far behind the nose the leading edge of the wing is
ROLL, PITCH = 19.0, 9.0  # how it lies, in degrees: leaning on its left wing, nose down


# --- building blocks ------------------------------------------------------------------

def loft(coll, name, rings, keep=None, wrap=True, caps=(False, False)):
    """A skin over rings of points, all of the same length. Vertex (i, j) is number
    i * len(ring) + j. `keep(i, j)` drops the patches it is false for."""
    bm = bmesh.new()
    rows = [[bm.verts.new(p) for p in ring] for ring in rings]
    count = len(rows[0])
    for i in range(len(rows) - 1):
        for j in range(count if wrap else count - 1):
            if keep and not keep(i, j):
                continue
            k = (j + 1) % count
            bm.faces.new((rows[i][j], rows[i][k], rows[i + 1][k], rows[i + 1][j]))
    if caps[0]:
        bm.faces.new(rows[0][::-1])
    if caps[1]:
        bm.faces.new(rows[-1])
    return add(coll, name, bm)


def recalc(obj):
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(obj.data)
    bm.free()
    obj.data.update()
    return obj


def doubled(values, at, gap=0.004):
    """A sorted list of values with a pair straddling each of `at`: a color can change there
    over millimeters instead of over a whole patch."""
    out = [v for v in values if all(abs(v - a) > 3 * gap for a in at)]
    for a in at:
        out += [a - gap, a + gap]
    return sorted(out)


def lined(values, at, gap=0.004):
    """As `doubled`, with two pairs at each of `at`: room for a line a few millimeters wide."""
    out = [v for v in values if all(abs(v - a) > 5 * gap for a in at)]
    for a in at:
        out += [a - 3 * gap, a - gap, a + gap, a + 3 * gap]
    return sorted(out)


def crumple(co, normal, center, radius, depth, scale, seed):
    """Sheet metal that took a blow: pushed in around `center`, creased all over."""
    away = np.linalg.norm(co - np.asarray(center, dtype=np.float32), axis=1) / radius
    near = (1 - smoothstep(0.35, 1.0, away))
    crease = 1 - 2 * np.abs(fbm(co, scale, octaves=3, seed=seed))  # ridges
    return co + normal * (depth * near * (0.25 + crease) * -1)[:, None] + normal * (0.25 * depth * near * fbm(co, scale * 2.7, octaves=2, seed=seed + 5))[:, None]


def deform(obj, fn):
    """Moves the vertices of an object: `fn(co, normal)` returns the new positions."""
    mesh = obj.data
    co = positions(mesh)
    out = np.asarray(fn(co, vertex_normals(mesh)), dtype=np.float32)
    mesh.vertices.foreach_set('co', out.ravel())
    mesh.update()
    return obj


def bend(co, origin, axis, angle, direction, width=0.25):
    """Folds what lies beyond `origin` along `direction`, about `axis` through it."""
    origin, axis, direction = Vector(origin), Vector(axis).normalized(), Vector(direction).normalized()
    out = co.copy()
    along = (co - np.array(origin)) @ np.array(direction)
    share = smoothstep(-width, width, along)
    for i in np.nonzero(share > 0)[0]:
        turn = Matrix.Rotation(angle * float(share[i]), 4, axis)
        out[i] = np.array(origin + turn @ (Vector(co[i]) - origin))
    return out


def place(obj, matrix):
    """Lays a finished piece where it ended up."""
    obj.matrix_world = matrix @ obj.matrix_world
    return obj


def settle(obj, dust=0.35, foot=0.28, soot_at=None, soot_reach=1.0, scrape=0.0, seed=0.0):
    """What the crash and the desert did to the paint of a piece already in its place:
    sand thrown over it and banked against whatever touches the ground, paint scraped to
    the metal, soot around the engine."""
    apply(obj)
    mesh = obj.data
    co = positions(mesh)
    normal = vertex_normals(mesh)
    color = common.get_color(mesh).copy()
    rough = common.get_float(mesh, 'rough', 0.5)
    made = common.get_float(mesh, 'sway', 0.0)
    if scrape:
        bare = smoothstep(0.55 - 0.5 * scrape, 0.8 - 0.5 * scrape, 0.5 + 0.5 * fbm(co, 2.4, octaves=4, seed=seed + 3)) * smoothstep(0.9, 0.0, co[:, 2])
        streak = smoothstep(0.35, 0.75, 0.5 + 0.5 * fbm(co * np.array([0.6, 9.0, 9.0]), 1.0, octaves=2, seed=seed + 4))
        color = mix(color, ALUMINUM, np.clip(bare * (0.5 + 0.5 * streak), 0, 1))
        rough = rough * (1 - 0.25 * bare)
    if soot_at is not None:
        away = np.linalg.norm(co - np.asarray(soot_at, dtype=np.float32), axis=1) / soot_reach
        black = np.clip((1 - smoothstep(0.25, 1.0, away)) * (0.75 + 0.5 * fbm(co, 4.0, octaves=3, seed=seed + 6)), 0, 1)
        color = mix(color, SOOT, black)
        rough = rough + (0.92 - rough) * black
    low = 1 - smoothstep(0.0, foot, co[:, 2] + 0.07 * fbm(co, 3.0, octaves=2, seed=seed + 1))
    top = smoothstep(0.35, 0.95, normal[:, 2]) * (0.6 + 0.4 * fbm(co, 1.7, octaves=3, seed=seed + 2))
    sandy = np.clip(low + dust * top, 0, 0.92)
    color = mix(color, DUNE, sandy)
    rough = rough + (0.93 - rough) * sandy
    common.set_color(mesh, color)
    common.set_float(mesh, 'rough', rough)
    common.set_float(mesh, 'sway', made * (1 - smoothstep(0.3, 0.8, sandy)))  # sand is not sleek
    return obj


def sheet(obj, color, rough=0.42, smooth=38):
    paint(obj, color, rough=rough, sway=SLEEK)
    common.shade(obj, smooth)
    return obj


def lining(coll, obj, color, gap=0.014, rough=0.65):
    """The inner face of a skin: a second surface just inside it, so what shows through a
    tear or a door is the structure's own color, shaded as an inside. Glass stays glass."""
    mesh = obj.data.copy()
    inner = bpy.data.objects.new(obj.name + '.inside', mesh)
    coll.objects.link(inner)
    inner.matrix_world = obj.matrix_world
    glass = common.get_float(mesh, 'rough', 0.5) < 0.1
    mesh.vertices.foreach_set('co', (positions(mesh) - vertex_normals(mesh) * gap).ravel())
    mesh.flip_normals()
    mesh.update()
    count = len(mesh.vertices)
    colors = np.tile(np.asarray(color, dtype=np.float32), (count, 1)) if np.ndim(color) == 1 else np.asarray(color, dtype=np.float32).copy()
    colors[glass] = GLASS
    paint(inner, colors, rough=np.where(glass, 0.07, rough), sway=SLEEK)
    common.shade(inner, 38)
    return inner


def mound(coll, name, center, size, seed, lean=(0, 0)):
    """Sand ploughed up or piled against the wreck: a low heap `size` = (length, width,
    height), its crest pushed towards `lean`. It reaches under the ground, so no gap shows
    where the dune falls away."""
    cells = 26
    u, v = np.meshgrid(np.linspace(-1.3, 1.3, cells + 1), np.linspace(-1.3, 1.3, cells + 1), indexing='ij')
    points = np.stack([u.ravel() * size[0] / 2 + center[0], v.ravel() * size[1] / 2 + center[1], np.zeros(u.size)], axis=1)
    # Its outline wanders, and so does its crest.
    wander = 1 + 0.22 * fbm(points, 0.9, octaves=2, seed=seed + 2)
    r = np.sqrt((u - lean[0] * (1 - u * u)) ** 2 + (v - lean[1] * (1 - v * v)) ** 2).ravel() / wander
    lumpy = 1 + 0.45 * fbm(points, 1.3, octaves=3, seed=seed)
    # It meets the ground flat, then goes under it.
    height = size[2] * np.clip(1 - r ** 2, 0, None) ** 2 * lumpy - 0.3 * smoothstep(1.0, 1.3, r)
    points[:, 2] = height + center[2]
    bm = bmesh.new()
    verts = [bm.verts.new(p) for p in points]
    for i in range(cells):
        for j in range(cells):
            a = i * (cells + 1) + j
            if min(r[[a, a + 1, a + cells + 1, a + cells + 2]]) > 1.3:
                continue
            bm.faces.new((verts[a], verts[a + cells + 1], verts[a + cells + 2], verts[a + 1]))
    bmesh.ops.delete(bm, geom=[w for w in bm.verts if not w.link_faces], context='VERTS')
    obj = add(coll, name, bm)
    co = positions(obj.data)
    paint(obj, DUNE[None, :] * (1 + 0.05 * fbm(co, 2.0, seed=seed))[:, None], rough=0.95)
    common.shade(obj, 180)
    obj['collide'] = False
    return obj


def tube(coll, name, path, radius, color, rough=0.5, sides=8):
    """A pipe, strut or hose through the points of `path`."""
    path = [Vector(p) for p in path]
    radii = radius if isinstance(radius, (list, tuple)) else [radius] * len(path)
    rings = []
    for i, p in enumerate(path):
        tangent = (path[min(i + 1, len(path) - 1)] - path[max(i - 1, 0)]).normalized()
        u = tangent.orthogonal().normalized()
        w = tangent.cross(u)
        rings.append([p + (u * math.cos(a) + w * math.sin(a)) * radii[i] for a in (k / sides * math.tau for k in range(sides))])
    obj = loft(coll, name, rings, caps=(True, True))
    recalc(obj)
    return sheet(obj, color, rough, smooth=50)


def slab(coll, name, size, matrix, color, rough=0.6, bevel=0.0, made=SLEEK):
    obj = common.box(coll, name, size)
    if bevel:
        modifier(obj, 'BEVEL', width=bevel, segments=2)
        apply(obj)
    obj.matrix_world = matrix
    apply(obj)
    paint(obj, color, rough=rough, sway=made)
    common.shade(obj, 40)
    return obj


# --- the fuselage ---------------------------------------------------------------------

# Along the body, by distance behind the tip of the spinner: (station, top, bottom, half width, squareness).
BODY = [
    (0.30, 1.47, 0.86, 0.40, 2.6),
    (0.50, 1.52, 0.76, 0.48, 2.9),
    (0.95, 1.56, 0.68, 0.53, 3.1),
    (1.45, 1.59, BELLY, 0.56, 3.4),   # the firewall
    (1.58, 1.62, BELLY, 0.57, 3.6),   # foot of the windshield
    (2.25, ROOF, BELLY, 0.59, 4.0),   # its top: the wing begins
    (3.95, ROOF - 0.03, BELLY + 0.02, 0.57, 4.0),
    (4.55, 1.90, 0.70, 0.50, 3.6),
    (5.15, 1.68, 0.80, 0.42, 3.2),    # end of the rear window
    (6.50, 1.59, 1.03, 0.25, 2.8),
    (7.85, 1.52, 1.27, 0.10, 2.4),
    (8.15, 1.48, 1.36, 0.04, 2.2),
]
DOOR = (1.64, 2.86)           # stations of its front and rear edges
WINDOW = (1.78, 2.74)         # the window in each door
SIDE_WINDOW = (2.98, 3.86)    # behind the doors
REAR_WINDOW = (4.08, 5.02)
WINDSHIELD = (1.60, 2.23)
BREAK = 5.42                  # where the tail cone broke
# Around the body, in degrees from the keel up the left side: where the paint and the glass change.
STRIPE = (57.0, 70.0)
PIN = (72.5, 74.5)
SILL = 97.0                   # foot of the side windows
SCREEN = 131.0                # the windshield, from one roof corner over to the other
HEAD = 128.0                  # their top
DOOR_FOOT = 44.0


def body_at(station):
    cols = np.array(BODY)
    return [float(np.interp(station, cols[:, 0], cols[:, k])) for k in range(1, 5)]


def body_point(station, degrees):
    """A point of the skin of the body, in the frame of the plane."""
    top, bottom, half, power = body_at(station)
    a = math.radians(degrees)
    def bulge(v):
        return math.copysign(abs(v) ** (2 / power), v)
    middle, tall = (top + bottom) / 2, (top - bottom) / 2
    up = -bulge(math.cos(a))
    # The cabin leans in towards the roof.
    lean = 1 - 0.16 * max(up, 0) ** 2 * smoothstep(1.5, 2.25, station) * (1 - smoothstep(4.0, 5.2, station))
    return Vector((NOSE - station, half * float(lean) * bulge(math.sin(a)), middle + tall * up))


def body_paint(station, degrees):
    """What a point of the body is covered with: (color, roughness)."""
    side = degrees if degrees <= 180 else 360 - degrees
    glass = (GLASS, 0.07)
    if WINDSHIELD[0] < station < WINDSHIELD[1] and side > SCREEN:
        return glass
    if SILL < side < HEAD and (WINDOW[0] < station < WINDOW[1] or SIDE_WINDOW[0] < station < SIDE_WINDOW[1]):
        return glass
    if REAR_WINDOW[0] < station < REAR_WINDOW[1] and side > 112:
        return glass
    # Seams: where the cowling meets the body, and around the door that stayed shut.
    seam = (WHITE * 0.12, 0.6)
    if abs(station - 1.45) < 0.006 and side > 30:
        return seam
    if degrees > 180 and DOOR_FOOT - 0.5 < side < HEAD and min(abs(station - DOOR[0]), abs(station - DOOR[1])) < 0.006:
        return seam
    if degrees > 180 and DOOR[0] < station < DOOR[1] and abs(side - DOOR_FOOT) < 0.5:
        return seam
    # The stripe runs the length of the body.
    if STRIPE[0] < side < STRIPE[1] and station > 0.55:
        return BLUE, 0.42
    if PIN[0] < side < PIN[1] and station > 0.55:
        return NAVY, 0.42
    if side < 22:
        return WHITE * 0.82, 0.5  # the belly: oil and exhaust
    return WHITE, 0.45


def body_rings(stations, angles):
    return [[body_point(s, a) for a in angles] for s in stations]


def skin(coll, name, stations, angles, keep=None, caps=(False, False)):
    """A length of the body, painted."""
    obj = recalc(loft(coll, name, body_rings(stations, angles), keep=keep, caps=caps))
    colors, roughs = zip(*[body_paint(s, a) for s in stations for a in angles])
    paint(obj, np.array(colors), rough=np.array(roughs), sway=SLEEK)
    return obj


def body_angles():
    edges = [STRIPE[0], STRIPE[1], PIN[0], PIN[1], SILL, HEAD, SCREEN, 112.0]
    half = sorted(set(doubled([a for a in np.linspace(0, 180, 25)], edges, gap=0.35)) | set(lined([], [DOOR_FOOT], gap=0.3)))
    return half + [360 - a for a in reversed(half[1:-1])]


def frames(coll, station, angles_deg, inset=0.012, depth=0.05):
    """A ring frame inside the skin, as shows where the body is torn open."""
    outer = [body_point(station, a) for a in angles_deg]
    center = sum(outer, Vector()) / len(outer)
    inner = [p + (center - p).normalized() * depth for p in outer]
    rings = [[p + (center - p).normalized() * inset for p in outer], inner]
    obj = loft(coll, 'frame', rings)
    return sheet(obj, PRIMER, 0.6)


def fuselage(coll, rng):
    """The body ahead of the break: cowling, cabin and the stump of the tail cone."""
    angles = body_angles()
    count = len(angles)
    edges = [WINDOW[0], WINDOW[1], SIDE_WINDOW[0], SIDE_WINDOW[1], REAR_WINDOW[0], REAR_WINDOW[1], WINDSHIELD[0], WINDSHIELD[1]]
    stations = doubled(list(np.arange(0.30, 1.4, 0.075)) + list(np.arange(1.5, BREAK + 0.3, 0.16)), edges)
    stations = sorted(lined(stations, [1.45, DOOR[0], DOOR[1]]))
    stations = [s for s in stations if s <= BREAK + 0.22]

    def side_of(j):
        a = (angles[j] + angles[(j + 1) % count]) / 2
        return a, (a if a <= 180 else 360 - a)

    def keep(i, j):
        s = (stations[i] + stations[i + 1]) / 2
        a, side = side_of(j)
        # The upper cowl is gone and the windshield is out, but for the shards left in its frame.
        if 0.42 < s < 1.42 and side > 96:
            return False
        if WINDSHIELD[0] < s < WINDSHIELD[1] and side > SCREEN:
            return rng.random() < 0.45 * float(smoothstep(0.6, 1.0, max(abs(s - 1.915) / 0.315, (180 - side) / (180 - SCREEN))))
        # The left door stands open: it is made apart.
        if DOOR[0] < s < DOOR[1] and DOOR_FOOT < a < HEAD:
            return False
        # The broken end is torn, not cut.
        if s > BREAK:
            return (s - BREAK) < 0.2 * (0.5 + 0.5 * math.sin(a * 0.11 + 1.0) * math.sin(a * 0.043)) + 0.04
        return True

    obj = skin(coll, 'fuselage', stations, angles, keep=keep)

    # The nose took the blow: shortened, pushed up and to the right, creased.
    def crush(co, normal):
        station = NOSE - co[:, 0]
        front = 1 - smoothstep(0.3, 1.5, station)
        out = co.copy()
        out[:, 0] -= 0.22 * front ** 1.5
        out[:, 2] += 0.07 * front
        out[:, 1] -= 0.05 * front
        out = crumple(out, normal, (NOSE - 0.55, 0.3, 0.85), 0.95, 0.075, 3.2, 11.0)
        # Where it broke, the skin buckled.
        out = crumple(out, normal, (NOSE - BREAK, 0.0, 1.25), 0.75, 0.045, 4.0, 12.0)
        # The cabin wall on the side that hit.
        return crumple(out, normal, (NOSE - 2.2, 0.6, 0.9), 0.7, 0.03, 3.0, 13.0)

    deform(obj, crush)
    common.shade(obj, 38)
    # Inside: the lining of the cabin, primer everywhere else.
    station = NOSE - positions(obj.data)[:, 0]
    lining(coll, obj, mix(PRIMER, TRIM, smoothstep(1.4, 1.5, station) * (1 - smoothstep(5.0, 5.15, station))))
    for station in (BREAK - 0.12, 5.2):
        frames(coll, station, angles)
    # Radio antennas on the roof: one whipped over as the plane rolled.
    tube(coll, 'antenna', [body_point(4.4, 172), body_point(4.4, 172) + Vector((-0.08, 0.02, 0.42))], [0.012, 0.004], WHITE, 0.4, sides=6)
    tube(coll, 'antenna', [body_point(4.9, 190), body_point(4.9, 190) + Vector((-0.1, -0.12, 0.22)), body_point(4.9, 190) + Vector((-0.3, -0.34, 0.26))], [0.012, 0.008, 0.004], WHITE, 0.4, sides=6)
    # The firewall, and the floor and lining that show through the door and the windshield.
    bm = bmesh.new()
    ring = [bm.verts.new(body_point(1.45, a)) for a in angles]
    bm.faces.new(ring)
    wall = add(coll, 'firewall', bm)
    sheet(wall, STEEL * 1.4, 0.45)
    floor = [[Vector((NOSE - s, y, BELLY + 0.14)) for y in (0.5, -0.5)] for s in (1.47, 4.0)]
    sheet(loft(coll, 'floor', floor, wrap=False), TRIM * 0.55, 0.9)
    return obj


def door(coll, rng):
    """The pilot's door: open, bent back past its stop on the one hinge that held."""
    angles = [a for a in body_angles() if DOOR_FOOT <= a <= HEAD]
    stations = doubled(list(np.arange(DOOR[0], DOOR[1] + 0.01, 0.153)), [WINDOW[0], WINDOW[1]])
    obj = recalc(loft(coll, 'door', body_rings(stations, angles), wrap=False))
    colors, roughs = zip(*[body_paint(s, a) for s in stations for a in angles])
    paint(obj, np.array(colors), rough=np.array(roughs), sway=SLEEK)
    # Its lining.
    inside = loft(coll, 'door.lining', [[p + Vector((0, -0.03, 0)) for p in ring] for ring in body_rings(stations, angles)], wrap=False)
    lining = [TRIM if not (WINDOW[0] < s < WINDOW[1] and SILL < a) else GLASS for s in stations for a in angles]
    paint(inside, np.array(lining), rough=0.8, sway=SLEEK)
    hinge = body_point(DOOR[0], 75)
    swing = Matrix.Translation(hinge) @ Matrix.Rotation(math.radians(-112), 4, 'Z') @ Matrix.Rotation(math.radians(9), 4, 'X') @ Matrix.Translation(-hinge)
    for part in (obj, inside):
        deform(part, lambda co, normal: crumple(co, normal, (NOSE - 2.5, 0.6, 1.0), 0.6, 0.03, 4.0, 21.0))
        common.shade(part, 38)
        place(part, swing)
    return obj, inside


def cabin(coll, rng):
    """What is seen through the door and the broken windshield: panel, yokes and seats."""
    parts = []
    # The instrument panel under its glare shield.
    at = NOSE - 1.72
    parts.append(slab(coll, 'panel', (0.07, 1.02, 0.36), Matrix.Translation((at, 0, 1.36)), PANEL, 0.7, bevel=0.01))
    parts.append(slab(coll, 'glareshield', (0.2, 1.06, 0.03), Matrix.Translation((at + 0.05, 0, 1.555)) @ Matrix.Rotation(math.radians(-8), 4, 'Y'), PANEL * 1.5, 0.85, bevel=0.01))
    for row, y, radius in [(0, -0.36, 0.042), (0, -0.25, 0.042), (0, -0.14, 0.042), (1, -0.36, 0.042), (1, -0.25, 0.042), (1, -0.14, 0.042), (0, 0.08, 0.03), (1, 0.08, 0.03), (0, 0.3, 0.03), (1, 0.3, 0.03)]:
        bm = bmesh.new()
        bmesh.ops.create_circle(bm, cap_ends=True, segments=10, radius=radius)
        dial = add(coll, 'dial', bm)
        dial.matrix_world = Matrix.Translation((at - 0.037, -y, 1.44 - 0.105 * row)) @ Matrix.Rotation(math.radians(-90), 4, 'Y')
        apply(dial)
        paint(dial, np.array([0.11, 0.115, 0.12]) if rng.random() < 0.8 else np.array([0.3, 0.3, 0.27]), rough=0.12, sway=SLEEK)
        parts.append(dial)
    for y in (0.27, -0.27):
        parts.append(tube(coll, 'yoke', [(at - 0.03, y, 1.3), (at - 0.24, y, 1.3)], 0.014, PANEL, 0.6, sides=6))
        parts.append(tube(coll, 'yoke.grip', [(at - 0.25, y - 0.13, 1.37), (at - 0.25, y - 0.13, 1.29), (at - 0.25, y + 0.13, 1.29), (at - 0.25, y + 0.13, 1.37)], 0.015, PANEL, 0.6, sides=6))
    # Seats: the pilot's back fell forward when the rails gave way.
    for y, fallen in ((0.27, 0.9), (-0.27, 0.12)):
        base = Matrix.Translation((NOSE - 2.45, y, BELLY + 0.36))
        parts.append(slab(coll, 'seat', (0.46, 0.46, 0.12), base, LEATHER, 0.7, bevel=0.04, made=0.0))
        back = base @ Matrix.Translation((-0.22, 0, 0.04)) @ Matrix.Rotation(-0.25 - fallen, 4, 'Y') @ Matrix.Translation((0, 0, 0.33))
        parts.append(slab(coll, 'seat.back', (0.1, 0.44, 0.66), back, LEATHER * 0.92, 0.7, bevel=0.04, made=0.0))
    bench = Matrix.Translation((NOSE - 3.45, 0, BELLY + 0.34))
    parts.append(slab(coll, 'bench', (0.46, 0.98, 0.12), bench, LEATHER, 0.7, bevel=0.04, made=0.0))
    parts.append(slab(coll, 'bench.back', (0.1, 0.98, 0.6), bench @ Matrix.Translation((-0.24, 0, 0.3)) @ Matrix.Rotation(-0.22, 4, 'Y'), LEATHER * 0.92, 0.7, bevel=0.04, made=0.0))
    return parts


def engine(coll, rng):
    """A flat four on its mount, bared by the missing cowl: crankcase, finned cylinders,
    exhaust, the baffles that ducted the air, hoses torn loose."""
    parts = []
    x0 = NOSE - 0.98
    z0 = 1.14
    case = slab(coll, 'crankcase', (0.74, 0.25, 0.3), Matrix.Translation((x0, 0, z0)), CASE, 0.55, bevel=0.03)
    parts.append(case)
    parts.append(slab(coll, 'sump', (0.5, 0.2, 0.14), Matrix.Translation((x0 - 0.03, 0, z0 - 0.2)), CASE * 0.8, 0.6, bevel=0.03))
    parts.append(slab(coll, 'accessories', (0.14, 0.34, 0.26), Matrix.Translation((x0 - 0.43, 0, z0 + 0.01)), STEEL, 0.5, bevel=0.02))
    for side in (1, -1):
        for along in (0.19, -0.17):
            # A cylinder: the barrel and its cooling fins, then the head with the rocker cover.
            profile = [(0.058, 0.0)]
            for k in range(7):
                z = 0.012 + k * 0.021
                profile += [(0.058, z), (0.096, z + 0.003), (0.096, z + 0.008), (0.058, z + 0.011)]
            profile += [(0.058, 0.165), (0.1, 0.168), (0.1, 0.235), (0.0, 0.235)]
            barrel = common.lathe(coll, 'cylinder', profile, segments=12)
            barrel.matrix_world = Matrix.Translation((x0 + along, side * 0.125, z0 + 0.01)) @ Matrix.Rotation(-side * math.pi / 2, 4, 'X')
            apply(barrel)
            recalc(barrel)
            sheet(barrel, STEEL * 0.75, 0.6, smooth=30)
            parts.append(barrel)
            parts.append(slab(coll, 'rocker', (0.17, 0.045, 0.15), Matrix.Translation((x0 + along, side * 0.385, z0 + 0.01)), CASE * 1.25, 0.45, bevel=0.015))
            # Exhaust: down from the head and back under the engine.
            y = side * 0.33
            parts.append(tube(coll, 'exhaust', [(x0 + along, y, z0 - 0.07), (x0 + along, y, z0 - 0.2), (x0 + along - 0.1, side * 0.2, z0 - 0.3), (x0 - 0.42, side * 0.14, z0 - 0.36)], 0.024, RUST, 0.8, sides=7))
            # Ignition leads from the magnetos.
            parts.append(tube(coll, 'lead', [(x0 - 0.4, side * 0.1, z0 + 0.13), (x0 - 0.2, side * 0.2, z0 + 0.2), (x0 + along, side * 0.3, z0 + 0.13)], 0.006, np.array([0.3, 0.05, 0.04]), 0.6, sides=5))
    # Baffles: thin plates that boxed the cylinders in.
    for side in (1, -1):
        plate = loft(coll, 'baffle', [[Vector((x0 + 0.4, side * 0.14, z0 + 0.02)), Vector((x0 + 0.4, side * 0.46, z0 + 0.02))], [Vector((x0 + 0.4, side * 0.14, z0 + 0.27)), Vector((x0 + 0.43, side * 0.43, z0 + 0.24))]], wrap=False)
        parts.append(sheet(plate, ALUMINUM * 0.8, 0.5))
        back = loft(coll, 'baffle', [[Vector((x0 - 0.36, side * 0.14, z0 + 0.02)), Vector((x0 - 0.36, side * 0.46, z0 + 0.02))], [Vector((x0 - 0.36, side * 0.14, z0 + 0.29)), Vector((x0 - 0.33, side * 0.44, z0 + 0.25))]], wrap=False)
        parts.append(sheet(back, ALUMINUM * 0.8, 0.5))
    # The mount: steel tubes from the firewall.
    for side in (1, -1):
        for z in (0.2, -0.22):
            parts.append(tube(coll, 'mount', [(NOSE - 1.45, side * 0.36, 1.12 + z * 1.4), (x0 - 0.3, side * 0.12, z0 + z * 0.5)], 0.012, STEEL * 0.6, 0.6, sides=6))
    # The air filter and intake under the propeller, an oil filler, a hose hanging out.
    parts.append(tube(coll, 'filler', [(x0 - 0.1, 0.06, z0 + 0.14), (x0 - 0.12, 0.09, z0 + 0.3)], 0.016, np.array([0.5, 0.42, 0.08]), 0.5, sides=7))
    parts.append(tube(coll, 'hose', [(x0 - 0.42, -0.12, z0 + 0.05), (x0 - 0.3, -0.34, z0 + 0.22), (x0 + 0.05, -0.5, z0 + 0.3), (x0 + 0.3, -0.64, z0 + 0.1), (x0 + 0.34, -0.7, z0 - 0.2)], 0.014, RUBBER * 2, 0.75, sides=6))
    return parts


def propeller(coll):
    """Two blades and the spinner: one blade curled back as it struck, the other gone into the sand."""
    parts = []
    hub = NOSE - 0.2
    spinner = common.lathe(coll, 'spinner', [(0.0, 0.0), (0.05, 0.02), (0.1, 0.07), (0.135, 0.15), (0.15, 0.24), (0.15, 0.3)], segments=16)
    spinner.matrix_world = Matrix.Translation((NOSE, 0, 1.165)) @ Matrix.Rotation(-math.pi / 2, 4, 'Y')
    apply(spinner)
    recalc(spinner)
    parts.append(sheet(spinner, WHITE * 0.95, 0.3, smooth=60))
    for turn, curl in ((math.radians(28), 0.9), (math.radians(208), 0.35)):
        rings = []
        for k in range(15):
            t = k / 14
            r = 0.1 + 0.85 * t
            chord = 0.15 * (0.55 + 1.1 * t) * (1 - t ** 4 * 0.75)
            thick = 0.028 * (1 - 0.75 * t)
            pitch = math.radians(55 - 38 * t)
            ring = []
            for a in np.linspace(0, math.tau, 8, endpoint=False):
                u, w = math.cos(a) * chord / 2, math.sin(a) * thick / 2
                ring.append(Vector((u * math.sin(pitch) + w * math.cos(pitch), u * math.cos(pitch) - w * math.sin(pitch), r)))
            rings.append(ring)
        blade = loft(coll, 'blade', rings, caps=(True, True))
        recalc(blade)
        tip = np.array([smoothstep(0.86, 0.9, k / 14) for k in range(15)]).repeat(8)
        paint(blade, mix(np.array([0.035, 0.035, 0.04]), np.array([0.55, 0.42, 0.04]), tip), rough=0.4, sway=SLEEK)
        # The blade folds back from the middle of its length.
        deform(blade, lambda co, normal, curl=curl: bend(co, (0, 0, 0.42), (0, 1, 0), -curl, (0, 0, 1), width=0.3))
        common.shade(blade, 50)
        blade.matrix_world = Matrix.Translation((hub, 0, 1.165)) @ Matrix.Rotation(turn, 4, 'X')
        parts.append(blade)
    # The crankshaft bent as the nose went in: everything on it sits back and askew.
    shove = Matrix.Translation((-0.2, -0.05, 0.06)) @ Matrix.Translation((hub, 0, 1.165)) @ Matrix.Rotation(math.radians(7), 4, 'Z') @ Matrix.Rotation(math.radians(-9), 4, 'Y') @ Matrix.Translation((-hub, 0, -1.165))
    for part in parts:
        place(part, shove)
    return parts


# --- wings and tail -------------------------------------------------------------------

def airfoil(points=9, thickness=0.12, camber=0.02, at=0.4, cut=1.0):
    """A wing section as (chordwise, up) pairs for a chord of 1, around from the trailing edge
    over the top. `cut` ends it short of the trailing edge, where a flap or an aileron is let in."""
    xs = [cut * 0.5 * (1 - math.cos(math.pi * k / (points - 1))) for k in range(points)]
    def half(x):
        return 5 * thickness * (0.2969 * math.sqrt(x) - 0.126 * x - 0.3516 * x ** 2 + 0.2843 * x ** 3 - 0.1036 * x ** 4)
    def mean(x):
        return camber / at ** 2 * (2 * at * x - x * x) if x < at else camber / (1 - at) ** 2 * (1 - 2 * at + 2 * at * x - x * x)
    upper = [(x, mean(x) + half(x)) for x in reversed(xs)]
    lower = [(x, mean(x) - half(x)) for x in xs[1:]]
    return upper + lower


HINGE = 0.7   # share of the chord where the flaps and ailerons begin
FLAP = (0.62, 2.9)
AILERON = (2.96, 5.28)


def control(coll, name, span, shape, down, sign=1):
    """A flap or an aileron in its recess, hanging `down` degrees. `sign`: 1 on the left wing."""
    chord_at, lead_at, rise_at, colors_at = shape
    profile = [(1.0, 0.0), (0.82, 0.021), (HINGE + 0.012, 0.047), (HINGE - 0.012, 0.012), (HINGE + 0.012, -0.022), (0.82, -0.006)]
    spans = [sign * y for y in np.linspace(span[0], span[1], 8)]
    obj = panel(coll, name, spans, chord_at, lead_at, rise_at, colors_at, profile, caps=(True, True))
    a = Vector((lead_at(spans[0]) - HINGE * chord_at(spans[0]), spans[0], rise_at(spans[0]) + 0.012 * chord_at(spans[0])))
    b = Vector((lead_at(spans[-1]) - HINGE * chord_at(spans[-1]), spans[-1], rise_at(spans[-1]) + 0.012 * chord_at(spans[-1])))
    obj.matrix_world = Matrix.Translation(a) @ Matrix.Rotation(-math.radians(down) * sign, 4, (b - a).normalized()) @ Matrix.Translation(-a)
    return apply(obj)


def panel(coll, name, spans, chord_at, lead_at, rise_at, colors_at, section, thickness=1.0, caps=(False, True)):
    """A wing or tail surface along y: one section per span station. `lead_at(y)`: x of
    the leading edge, `rise_at(y)`: height of the chord line."""
    rings = []
    colors = []
    for y in spans:
        chord = chord_at(y)
        points = section(y) if callable(section) else section
        rings.append([Vector((lead_at(y) - u * chord, y, rise_at(y) + w * chord * thickness)) for u, w in points])
        colors += [colors_at(y, u) for u, w in points]
    obj = loft(coll, name, rings, caps=caps)
    recalc(obj)
    paint(obj, np.array(colors), rough=0.45, sway=SLEEK)
    return obj


def wing_shape(side):
    def chord_at(y):
        return float(np.interp(abs(y), [0, 2.6, HALF_SPAN], [CHORD[0], CHORD[0], CHORD[1]]))
    def lead_at(y):
        return NOSE - WING_LE - 0.12 * float(np.interp(abs(y), [0, 2.6, HALF_SPAN], [0, 0, 1]))
    def rise_at(y):
        return ROOF - 0.06 + abs(y) * math.tan(math.radians(1.7))
    def colors_at(y, u):
        if abs(y) > HALF_SPAN - 0.42:
            return BLUE
        if HALF_SPAN - 0.5 < abs(y) < HALF_SPAN - 0.44:
            return NAVY
        return WHITE
    return chord_at, lead_at, rise_at, colors_at


def ribs(coll, y, chord_at, lead_at, rise_at, section, shrink=0.94):
    """A rib across the wing and the two spars through it: what a torn wing shows."""
    chord = chord_at(y)
    bm = bmesh.new()
    middle = Vector((lead_at(y) - 0.45 * chord, y, rise_at(y) + 0.02 * chord))
    outline = [middle + (Vector((lead_at(y) - u * chord, y, rise_at(y) + w * chord)) - middle) * shrink for u, w in section]
    bm.faces.new([bm.verts.new(p) for p in outline])
    rib = add(coll, 'rib', bm)
    return sheet(rib, PRIMER, 0.6)


def left_wing(coll, rng):
    """Still on the plane: its tip went into the sand and the outer panel folded up."""
    chord_at, lead_at, rise_at, colors_at = wing_shape(1)
    whole, cut = airfoil(), airfoil(cut=HINGE - 0.015)
    def section(y):
        return cut if FLAP[0] - 0.02 < abs(y) < AILERON[1] + 0.02 else whole
    spans = doubled(list(np.arange(0.5, HALF_SPAN - 0.01, 0.17)), [HALF_SPAN - 0.42, HALF_SPAN - 0.5, HALF_SPAN - 0.44, FLAP[0] - 0.02, AILERON[1] + 0.02]) + [HALF_SPAN, HALF_SPAN + 0.07]
    def shrunk(y):
        return chord_at(y) * (0.72 if y > HALF_SPAN + 0.01 else 1.0)
    obj = panel(coll, 'wing.left', spans, shrunk, lead_at, rise_at, colors_at, section)
    shape = (chord_at, lead_at, rise_at, colors_at)
    surfaces = [control(coll, 'flap.left', FLAP, shape, 31), control(coll, 'aileron.left', AILERON, shape, -14)]

    def damage(co, normal):
        fold = (NOSE - WING_LE - 0.5, 3.75, ROOF)
        out = bend(co, fold, (1, 0.12, 0), math.radians(21), (0, 1, 0), width=0.2)
        out = crumple(out, normal, fold, 0.85, 0.06, 3.5, 31.0)
        # The leading edge, dented along its length.
        front = smoothstep(0.35, 0.0, (lead_at(0) - co[:, 0]) / CHORD[0])
        return out + np.array([-1.0, 0, 0])[None, :] * (0.035 * front * np.clip(fbm(co, 2.2, octaves=3, seed=32.0), 0, 1))[:, None]

    for part in (obj, *surfaces):
        deform(part, damage)
        common.shade(part, 38)
    # The strut, buckled.
    foot = body_point(2.75, 40)
    top = Vector((NOSE - WING_LE - 0.55, 2.55, rise_at(2.55) - 0.09))
    middle = foot.lerp(top, 0.55) + Vector((0.1, 0.05, -0.2))
    strut = tube(coll, 'strut.left', [foot, foot.lerp(middle, 0.6) + Vector((0, 0, -0.03)), middle, top], [0.03, 0.03, 0.026, 0.03], WHITE, 0.4, sides=8)
    return [obj, *surfaces], strut


def right_wing(coll, rng):
    """Torn off at the root. Returns the wing, built where it grew, and the stub it left."""
    chord_at, lead_at, rise_at, colors_at = wing_shape(-1)
    whole, cut = airfoil(), airfoil(cut=HINGE - 0.015)
    def section(y):
        return cut if abs(y) < AILERON[1] + 0.02 else whole
    tear = 1.05
    spans = [-y for y in doubled(list(np.arange(tear - 0.3, HALF_SPAN - 0.01, 0.17)), [HALF_SPAN - 0.42, HALF_SPAN - 0.5, HALF_SPAN - 0.44, AILERON[1] + 0.02]) + [HALF_SPAN, HALF_SPAN + 0.07]]
    def shrunk(y):
        return chord_at(y) * (0.72 if abs(y) > HALF_SPAN + 0.01 else 1.0)
    count = len(whole)

    def torn(i, j):
        y = abs(spans[i] + spans[i + 1]) / 2
        return y > tear + 0.16 * math.sin(j * 1.9) * math.sin(j * 0.7 + 1.0)

    wing = panel(coll, 'wing.right', spans, shrunk, lead_at, rise_at, colors_at, section)
    bm = bmesh.new()
    bm.from_mesh(wing.data)
    bm.faces.ensure_lookup_table()
    doomed = [f for f in bm.faces if len(f.verts) == 4 and not torn(min(v.index for v in f.verts) // count, min(v.index for v in f.verts) % count)]
    bmesh.ops.delete(bm, geom=doomed, context='FACES_ONLY')
    bm.to_mesh(wing.data)
    bm.free()

    def damage(co, normal):
        out = crumple(co, normal, (lead_at(0) - 0.6, -tear - 0.1, ROOF), 0.9, 0.07, 3.6, 41.0)
        out = bend(out, (lead_at(0) - 0.6, -3.4, ROOF), (1, 0, 0), math.radians(-9), (0, -1, 0), width=0.4)
        return crumple(out, normal, (lead_at(0) - 0.1, -3.3, ROOF), 0.8, 0.05, 3.0, 42.0)

    # The flap went with the body; the aileron hangs by one hinge.
    aileron = control(coll, 'aileron.right', AILERON, (chord_at, lead_at, rise_at, colors_at), 38, sign=-1)
    for part in (wing, aileron):
        deform(part, damage)
        common.shade(part, 38)
    inner = [aileron, lining(coll, wing, PRIMER), *[ribs(coll, -y, chord_at, lead_at, rise_at, cut) for y in (tear + 0.32, tear + 0.95)]]
    # The spars, snapped, and a control cable.
    for u, size in ((0.26, 0.13), (0.64, 0.085)):
        x = lead_at(0) - u * CHORD[0]
        inner.append(slab(coll, 'spar', (0.035, 0.75, size), Matrix.Translation((x, -tear - 0.05, ROOF - 0.03)) @ Matrix.Rotation(rng.uniform(-0.12, 0.12), 4, 'X'), ALUMINUM, 0.45))
    inner.append(tube(coll, 'cable', [(lead_at(0) - 0.9, -tear - 0.3, ROOF - 0.04), (lead_at(0) - 0.95, -tear + 0.2, ROOF - 0.1), (lead_at(0) - 1.1, -tear + 0.55, ROOF - 0.32), (lead_at(0) - 1.0, -tear + 0.8, ROOF - 0.6)], 0.006, STEEL, 0.5, sides=5))

    # What stayed on the plane.
    stub_spans = [-0.4, -0.55, -0.7, -0.85, -1.0]
    stub = panel(coll, 'wing.stub', stub_spans, chord_at, lead_at, rise_at, colors_at, cut, caps=(False, False))
    def ripped(co, normal):
        ragged = smoothstep(0.55, 1.0, -co[:, 1])
        out = co + np.array([0, -1.0, 0])[None, :] * (0.22 * ragged * fbm(co * np.array([3.0, 0.5, 9.0]), 1.0, octaves=2, seed=43.0))[:, None]
        return crumple(out, normal, (lead_at(0) - 0.7, -1.0, ROOF), 0.8, 0.07, 4.0, 44.0)
    deform(stub, ripped)
    common.shade(stub, 38)
    remains = [stub, lining(coll, stub, PRIMER), ribs(coll, -0.72, chord_at, lead_at, rise_at, cut)]
    for u, size, out in ((0.26, 0.13, 0.5), (0.64, 0.085, 0.3)):
        x = lead_at(0) - u * CHORD[0]
        remains.append(slab(coll, 'spar', (0.035, out, size), Matrix.Translation((x, -1.0 - out / 2 + 0.1, ROOF - 0.02)) @ Matrix.Rotation(rng.uniform(0.15, 0.4), 4, 'X'), ALUMINUM, 0.45))
    # Its strut hangs from the body.
    foot = body_point(2.75, 320)
    remains.append(tube(coll, 'strut.right', [foot, foot + Vector((-0.1, -0.7, 0.25)), foot + Vector((-0.35, -1.25, -0.1)), foot + Vector((-0.5, -1.7, -0.75))], [0.03, 0.03, 0.028, 0.026], WHITE, 0.4, sides=8))
    return [wing, *inner], remains


def tail(coll, rng):
    """Everything behind the break: the cone, the fin and rudder, the stabilizer."""
    angles = body_angles()
    stations = list(np.arange(BREAK - 0.2, 8.16, 0.17)) + [8.15]

    def keep(i, j):
        s = (stations[i] + stations[i + 1]) / 2
        return s > BREAK + 0.14 * math.sin(angles[j] * 0.09) * math.sin(angles[j] * 0.031 + 2.0) + 0.02

    cone = skin(coll, 'tail.cone', stations, angles, keep=keep, caps=(False, True))
    deform(cone, lambda co, normal: crumple(co, normal, (NOSE - BREAK - 0.1, 0, 1.25), 0.8, 0.05, 4.0, 51.0))
    common.shade(cone, 38)
    parts = [cone, lining(coll, cone, PRIMER), frames(coll, BREAK + 0.3, angles), frames(coll, 6.4, angles)]
    # Control cables pulled out of the break.
    for y, droop in ((0.08, 0.35), (-0.1, 0.5)):
        parts.append(tube(coll, 'cable', [(NOSE - BREAK - 0.5, y, 1.2), (NOSE - BREAK - 0.1, y * 1.5, 1.12), (NOSE - BREAK + 0.3, y * 2.4, 1.2 - droop)], 0.006, STEEL, 0.5, sides=5))

    section = airfoil(points=7, thickness=0.09, camber=0.0)
    def fin_color(y, u):
        return WHITE
    # The stabilizer and elevators, as one surface on each side.
    for side in (1, -1):
        spans = [side * y for y in (0.05, 0.4, 0.8, 1.2, 1.55, 1.7, 1.74)]
        stab = panel(coll, 'stabilizer', spans, lambda y: float(np.interp(abs(y), [0, 1.7, 1.74], [1.05, 0.72, 0.5])), lambda y: NOSE - 7.1 - 0.12 * abs(y), lambda y: 1.44, fin_color, section)
        if side < 0:
            # The right one struck the ground and folded down.
            deform(stab, lambda co, normal: crumple(bend(co, (NOSE - 7.5, -0.85, 1.44), (1, 0, 0), math.radians(-20), (0, -1, 0), width=0.15), normal, (NOSE - 7.5, -0.85, 1.44), 0.5, 0.04, 5.0, 52.0))
        common.shade(stab, 38)
        parts.append(stab)
    # The fin and rudder: built lying on its side, then stood up.
    def fin_chord(y):
        return float(np.interp(y, [0, 0.35, 1.55, 1.6], [2.0, 1.45, 0.72, 0.5]))
    def fin_lead(y):
        return NOSE - 6.25 - float(np.interp(y, [0, 0.35, 1.6], [0, 0.72, 1.34]))
    def fin_paint(y, u):
        return BLUE if y > 1.12 else NAVY if y > 1.06 else WHITE
    heights = doubled([0.0, 0.18, 0.35, 0.6, 0.85, 1.3, 1.55, 1.6], [1.12, 1.06])
    fin = panel(coll, 'fin', heights, fin_chord, fin_lead, lambda y: 0.0, fin_paint, airfoil(points=7, thickness=0.07, camber=0.0))
    fin.matrix_world = Matrix.Translation((0, 0, 1.5)) @ Matrix.Rotation(math.pi / 2, 4, 'X')
    apply(fin)
    # The rudder is hard over.
    deform(fin, lambda co, normal: bend(co, (NOSE - 7.75, 0, 1.5), (0.33, 0, 1), math.radians(21), (-1, 0, 0), width=0.04))
    common.shade(fin, 38)
    parts.append(fin)
    # The tail tie-down ring and the beacon on top of the fin.
    parts.append(common.ball(coll, 'beacon', 0.045, (NOSE - 7.85, 0, 3.13), detail=2))
    paint(parts[-1], np.array([0.5, 0.04, 0.03]), rough=0.15, sway=SLEEK)
    common.shade(parts[-1], 60)
    return parts


# --- undercarriage and what was thrown out --------------------------------------------

def wheel(coll, name, matrix, radius=0.2, width=0.15):
    tire = [(radius * 0.45, -width * 0.42), (radius * 0.8, -width * 0.5), (radius * 0.97, -width * 0.3), (radius, 0), (radius * 0.97, width * 0.3), (radius * 0.8, width * 0.5), (radius * 0.45, width * 0.42)]
    obj = common.lathe(coll, name, [(0.0, -width * 0.25), (radius * 0.45, -width * 0.3)] + tire + [(radius * 0.45, width * 0.3), (0.0, width * 0.25)], segments=16)
    recalc(obj)
    co = positions(obj.data)
    rim = np.hypot(co[:, 0], co[:, 1]) < radius * 0.5
    paint(obj, np.where(rim[:, None], (WHITE * 0.9)[None, :], RUBBER[None, :]), rough=np.where(rim, 0.4, 0.85), sway=SLEEK)
    common.shade(obj, 40)
    obj.matrix_world = matrix @ Matrix.Rotation(math.pi / 2, 4, 'X')
    return obj


def gear_leg(coll, name, matrix, side):
    """A main leg: a leaf of spring steel from the body down and out to its wheel."""
    path = [Vector((0, 0, 0)), Vector((0, side * 0.35, -0.12)), Vector((0, side * 0.85, -0.42)), Vector((0, side * 1.05, -0.5))]
    rings = []
    for k, p in enumerate(path):
        wide, thick = 0.16 - 0.03 * k, 0.03
        rings.append([p + Vector((wide / 2 * a, 0, thick / 2 * b)) for a, b in ((1, 1), (-1, 1), (-1, -1), (1, -1))])
    leg = loft(coll, name, rings, caps=(True, True))
    recalc(leg)
    sheet(leg, WHITE * 0.95, 0.4, smooth=30)
    leg.matrix_world = matrix
    tire = wheel(coll, name + '.wheel', matrix @ Matrix.Translation((0, side * 1.12, -0.5)))
    return [leg, tire]


def cowl_panel(coll, rng):
    """The upper cowl, where it landed after it sprang off: a curved sheet, bent."""
    angles = [a for a in body_angles() if 96 <= a <= 264]
    stations = list(np.arange(0.42, 1.43, 0.1))
    obj = recalc(loft(coll, 'cowl.top', body_rings(stations, angles), wrap=False))
    paint(obj, np.tile(WHITE, (len(obj.data.vertices), 1)), rough=0.38, sway=SLEEK)
    deform(obj, lambda co, normal: crumple(bend(co, (NOSE - 0.9, 0, 1.5), (0, 1, 0), math.radians(20), (-1, 0, 0), width=0.2), normal, (NOSE - 0.8, 0.2, 1.5), 0.7, 0.06, 4.0, 61.0))
    common.shade(obj, 38)
    obj['collide'] = False
    inner = lining(coll, obj, ALUMINUM * 0.8)
    inner['collide'] = False
    return [obj, inner]


def scrap(coll, rng, center, size, turn):
    """A torn piece of skin lying on the sand."""
    cells = 5
    points, bm = [], bmesh.new()
    for i in range(cells + 1):
        for j in range(cells + 1):
            edge = i in (0, cells) or j in (0, cells)
            jag = rng.uniform(-0.25, 0.1) if edge else 0
            u, v = (i / cells - 0.5) * (1 + jag), (j / cells - 0.5) * (1 + jag)
            points.append(bm.verts.new((u * size[0], v * size[1], 0)))
    for i in range(cells):
        for j in range(cells):
            a = i * (cells + 1) + j
            bm.faces.new((points[a], points[a + cells + 1], points[a + cells + 2], points[a + 1]))
    obj = add(coll, 'scrap', bm)
    def curl(co, normal):
        out = co.copy()
        out[:, 2] = 0.05 + 0.07 * size[0] * fbm(co, 3.0 / max(size), octaves=3, seed=rng.uniform(0, 90)) + 0.25 * co[:, 0] ** 2 / size[0]
        return out
    deform(obj, curl)
    paint(obj, np.tile(WHITE if rng.random() < 0.7 else BLUE, (len(obj.data.vertices), 1)), rough=0.4, sway=SLEEK)
    common.shade(obj, 38)
    obj.matrix_world = Matrix.Translation(center) @ Matrix.Rotation(turn, 4, 'Z') @ Matrix.Rotation(rng.uniform(-0.2, 0.2), 4, 'X')
    obj['collide'] = False
    return obj


def luggage(coll, rng):
    """What was in the hold: a hard case burst open on its side, a kit bag, a jerrycan."""
    parts = []
    case = Matrix.Translation((3.4, 3.9, 0.15)) @ Matrix.Rotation(0.5, 4, 'Z') @ Matrix.Rotation(0.12, 4, 'Y')
    hide = np.array([0.3, 0.17, 0.08])
    parts.append(slab(coll, 'case', (0.62, 0.42, 0.2), case, hide, 0.6, bevel=0.03, made=0.0))
    parts.append(slab(coll, 'case.lid', (0.62, 0.42, 0.04), case @ Matrix.Translation((0, 0.3, 0.25)) @ Matrix.Rotation(1.15, 4, 'X'), hide, 0.6, bevel=0.015, made=0.0))
    parts.append(slab(coll, 'case.cloth', (0.46, 0.32, 0.1), case @ Matrix.Translation((0.02, 0.0, 0.12)) @ Matrix.Rotation(0.2, 4, 'Z'), np.array([0.5, 0.48, 0.43]), 0.9, bevel=0.04, made=0.0))
    parts.append(slab(coll, 'case.shirt', (0.5, 0.3, 0.035), Matrix.Translation((3.9, 3.3, 0.03)) @ Matrix.Rotation(1.9, 4, 'Z') @ Matrix.Rotation(0.08, 4, 'X'), np.array([0.5, 0.48, 0.43]), 0.9, bevel=0.015, made=0.0))
    # A kit bag: a roll of canvas with round ends, two straps around it and a handle.
    lay = Matrix.Translation((2.9, 2.3, 0.17)) @ Matrix.Rotation(-0.7, 4, 'Z') @ Matrix.Rotation(math.pi / 2, 4, 'Y')
    profile = [(0.0, -0.4), (0.1, -0.395), (0.16, -0.37), (0.185, -0.33)] + [(0.19 + 0.008 * math.sin(k * 2.1), -0.3 + k * 0.075) for k in range(9)] + [(0.185, 0.33), (0.16, 0.37), (0.1, 0.395), (0.0, 0.4)]
    bag = common.lathe(coll, 'bag', profile, segments=14)
    bag.matrix_world = lay
    apply(bag)
    recalc(bag)
    # It sags where it lies.
    deform(bag, lambda co, normal: np.stack([co[:, 0], co[:, 1], 0.02 + (co[:, 2] - 0.02) * 0.78], axis=1))
    common.roughen(bag, 0.012, 6.0, seed=71.0, octaves=2)
    paint(bag, CANVAS, rough=0.9, vary=0.12, vary_scale=6.0, seed=71.0)
    common.shade(bag, 60)
    parts.append(bag)
    for along in (-0.2, 0.2):
        strap = common.lathe(coll, 'bag.strap', [(0.2, along - 0.022), (0.2, along + 0.022)], segments=14)
        strap.matrix_world = lay
        apply(strap)
        deform(strap, lambda co, normal: np.stack([co[:, 0], co[:, 1], 0.02 + (co[:, 2] - 0.02) * 0.78], axis=1))
        parts.append(sheet(strap, LEATHER * 0.5, 0.7))
    parts.append(tube(coll, 'bag.handle', [lay @ Vector((-0.17, 0.0, -0.2)), lay @ Vector((-0.27, 0.03, -0.1)), lay @ Vector((-0.27, 0.03, 0.1)), lay @ Vector((-0.17, 0.0, 0.2))], 0.012, LEATHER * 0.5, 0.7, sides=6))
    can = Matrix.Translation((-2.2, -3.2, 0.14)) @ Matrix.Rotation(1.9, 4, 'Z') @ Matrix.Rotation(math.pi / 2 - 0.1, 4, 'X')
    parts.append(slab(coll, 'jerrycan', (0.34, 0.16, 0.44), can, np.array([0.18, 0.2, 0.1]), 0.55, bevel=0.03))
    parts.append(tube(coll, 'jerrycan.spout', [can @ Vector((0.1, 0, 0.22)), can @ Vector((0.1, 0, 0.29))], 0.025, np.array([0.05, 0.05, 0.05]), 0.5, sides=8))
    for part in parts:
        part['collide'] = False
    return parts


# --- the wreck ------------------------------------------------------------------------

def wreck(name, seed):
    coll = collection(name)
    rng = random.Random(seed)

    # How the main body came to rest: on its belly, nose down in the sand, leaning on its left wing.
    # It turned about the middle of the cabin floor.
    pivot = Vector((NOSE - 2.9, 0, BELLY))
    rest = Matrix.Translation(pivot + Vector((0.25, 0, -BELLY - 0.02))) @ Matrix.Rotation(math.radians(-ROLL), 4, 'X') @ Matrix.Rotation(math.radians(PITCH), 4, 'Y') @ Matrix.Translation(-pivot)
    engine_at = rest @ Vector((NOSE - 0.9, 0, 1.2))

    body = [fuselage(coll, rng), *door(coll, rng)]
    wings, strut = left_wing(coll, rng)
    torn, stub = right_wing(coll, rng)
    inside = cabin(coll, rng) + engine(coll, rng) + propeller(coll)
    loose = [o for o in coll.objects if o not in body and o not in (*wings, strut) and o not in torn and o not in stub and o not in inside]
    for obj in [*body, *wings, strut, *stub, *inside, *loose]:
        place(obj, rest)
    for obj in [*body, *wings, strut, *stub]:
        settle(obj, soot_at=engine_at, soot_reach=1.3, scrape=0.5, seed=seed)
    for obj in [*inside, *loose]:
        settle(obj, dust=0.2, soot_at=engine_at, soot_reach=1.1, seed=seed + 1)

    # The tail: broke behind the cabin, dropped and swung to the right.
    hinge = rest @ Vector((NOSE - BREAK, 0, 1.55))
    swing = Matrix.Translation(hinge + Vector((-0.1, -0.05, -0.22))) @ Matrix.Rotation(math.radians(-17), 4, 'Z') @ Matrix.Rotation(math.radians(-13), 4, 'X') @ Matrix.Rotation(math.radians(-29), 4, 'Y') @ Matrix.Translation(-hinge) @ rest
    for obj in tail(coll, rng):
        settle(place(obj, swing), scrape=0.25, seed=seed + 2)

    # The right wing: flat on the sand behind the plane, upside down, its root towards the body.
    wing_middle = Vector((NOSE - WING_LE - 0.75, -3.2, ROOF))
    laid = Matrix.Translation((-4.3, -4.9, 0.1)) @ Matrix.Rotation(math.radians(-128), 4, 'Z') @ Matrix.Rotation(math.radians(174), 4, 'X') @ Matrix.Rotation(math.radians(-4), 4, 'Y') @ Matrix.Translation(-wing_middle)
    for obj in torn:
        settle(place(obj, laid), dust=0.45, scrape=0.5, seed=seed + 3)

    # The undercarriage: the left leg folded flat under the body, the right one torn off whole.
    for obj in gear_leg(coll, 'gear.left', rest @ Matrix.Translation((NOSE - 2.95, 0.45, BELLY + 0.04)) @ Matrix.Rotation(math.radians(-24), 4, 'X') @ Matrix.Rotation(math.radians(-35), 4, 'Z'), 1):
        settle(obj, seed=seed + 4)
    for obj in gear_leg(coll, 'gear.right', Matrix.Translation((-6.9, -1.9, 0.16)) @ Matrix.Rotation(math.radians(70), 4, 'Z') @ Matrix.Rotation(math.radians(-25), 4, 'X'), -1):
        obj['collide'] = False
        settle(obj, dust=0.5, seed=seed + 5)
    nose_wheel = wheel(coll, 'gear.nose', Matrix.Translation((4.6, -1.5, 0.11)) @ Matrix.Rotation(0.5, 4, 'Z') @ Matrix.Rotation(math.radians(74), 4, 'Y'), radius=0.17, width=0.13)
    nose_wheel['collide'] = False
    settle(nose_wheel, dust=0.5, seed=seed + 6)

    # Thrown clear, along the way it slid in.
    for obj in cowl_panel(coll, rng):
        place(obj, Matrix.Translation((4.7, -2.7, 0.22)) @ Matrix.Rotation(math.radians(-140), 4, 'Z') @ Matrix.Rotation(math.radians(-38), 4, 'Y') @ Matrix.Translation((-(NOSE - 0.9), 0, -1.3)))
        settle(obj, dust=0.4, scrape=0.4, seed=seed + 7)
    for center, size, turn in [((-3.0, 1.8, 0.0), (0.9, 0.6), 0.6), ((-5.6, 0.9, 0.0), (0.6, 0.45), 2.0), ((-7.4, -2.8, 0.0), (1.1, 0.5), 1.1), ((1.9, -2.6, 0.0), (0.5, 0.4), 4.0), ((-1.2, -6.9, 0.0), (0.7, 0.4), 2.9), ((3.6, 3.6, 0.0), (0.4, 0.3), 5.2)]:
        settle(scrap(coll, rng, center, size, turn), dust=0.5, foot=0.06, scrape=0.6, seed=seed + center[0])
    for obj in luggage(coll, rng):
        settle(obj, dust=0.35, foot=0.08, seed=seed + 8)

    # The sand it ploughed up: heaped over the nose, banked along the body and the wing tip,
    # and thrown up on both sides of the furrow it came in along.
    nose = rest @ Vector((NOSE - 0.5, 0, BELLY))
    mound(coll, 'sand.nose', (nose.x + 0.75, nose.y + 0.1, -0.05), (3.2, 3.4, 0.4), seed + 10, lean=(-0.3, 0))
    tip = rest @ Vector((NOSE - WING_LE - 0.6, HALF_SPAN - 0.9, ROOF))
    mound(coll, 'sand.tip', (tip.x - 0.2, tip.y + 0.1, -0.04), (2.6, 3.2, 0.34), seed + 11, lean=(-0.2, 0))
    mound(coll, 'sand.side', (0.3, 0.75, -0.05), (4.4, 1.5, 0.3), seed + 12)
    mound(coll, 'sand.side', (-0.4, -0.85, -0.05), (4.0, 1.5, 0.36), seed + 13)
    for side, off in ((1, 0.0), (-1, 0.4)):
        mound(coll, 'sand.furrow', (-5.6 + off, side * 1.05, -0.06), (6.6, 1.5, 0.3), seed + 14 + side, lean=(0.3, -0.25 * side))
    mound(coll, 'sand.wing', (-4.3, -4.9, -0.05), (3.4, 5.6, 0.14), seed + 16)
    return coll


MODELS = {
    'plane_wreck': lambda: wreck('plane_wreck', seed=17),
}


def export(name):
    return common.export(MODELS[name](), name, occlusion=1.4, occlusion_strength=0.8)
