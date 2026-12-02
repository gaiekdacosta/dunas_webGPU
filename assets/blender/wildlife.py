"""The animals of the desert: a sand racer, the fast slender snake of the dunes, and an eagle
soaring on spread wings. Both are modelled in the pose the game bends them from: the snake
lying perfectly straight, the eagle with its wings flat and level.

They are laid out in the game's axes: x forward, y up, z to the right (the snake's snout and
the eagle's beak point to +x).
"""
import math
import random

import bmesh
import bpy
import numpy as np

import common
from common import collection

# Linear albedo.
SNAKE_BUFF = np.array([0.43, 0.335, 0.215])
SNAKE_PALE = np.array([0.53, 0.44, 0.3])
SNAKE_STRIPE = np.array([0.135, 0.095, 0.06])
SNAKE_LINE = np.array([0.22, 0.16, 0.105])
SNAKE_BELLY = np.array([0.7, 0.64, 0.5])
SNAKE_IRIS = np.array([0.3, 0.17, 0.05])

BROWN = np.array([0.07, 0.046, 0.03])
TAWNY_BAR = np.array([0.155, 0.105, 0.062])
GOLD = np.array([0.4, 0.25, 0.1])
FLIGHT = np.array([0.04, 0.03, 0.024])
FLIGHT_BASE = np.array([0.135, 0.108, 0.086])
TAWNY = np.array([0.21, 0.135, 0.072])
YELLOW = np.array([0.62, 0.4, 0.04])
HORN = np.array([0.2, 0.21, 0.22])
BLACK = np.array([0.014, 0.014, 0.016])
EAGLE_IRIS = np.array([0.3, 0.17, 0.05])


def curve(table, at):
    """Smooth curves through the rows of `table` (first column: where; the others: values),
    read at the positions `at`."""
    table = np.asarray(table, dtype=np.float64)
    at = np.asarray(at, dtype=np.float64)
    where = table[:, 0]
    i = np.clip(np.searchsorted(where, at) - 1, 0, len(where) - 2)
    span = where[i + 1] - where[i]
    t = np.clip((at - where[i]) / span, 0, 1)
    out = np.empty((len(at), table.shape[1] - 1))
    for c in range(1, table.shape[1]):
        value = table[:, c]
        slope = np.gradient(value, where)
        out[:, c - 1] = ((2 * t ** 3 - 3 * t ** 2 + 1) * value[i] + (t ** 3 - 2 * t ** 2 + t) * span * slope[i]
                         + (-2 * t ** 3 + 3 * t ** 2) * value[i + 1] + (t ** 3 - t ** 2) * span * slope[i + 1])
    return out


def smooth(e0, e1, x):
    t = min(max((x - e0) / (e1 - e0), 0.0), 1.0)
    return t * t * (3 - 2 * t)


class Soup:
    """A mesh collected point by point, in the game's axes, with what each point looks like."""

    def __init__(self):
        self.points, self.faces, self.colors, self.rough, self.sway = [], [], [], [], []

    def point(self, p, color, rough, sway=0.0):
        self.points.append((float(p[0]), float(p[1]), float(p[2])))
        self.colors.append(np.clip(color, 0, 1))
        self.rough.append(rough)
        self.sway.append(sway)
        return len(self.points) - 1

    def face(self, *corners, up=False):
        """`up`: wound so that it faces the sky (flat things that have no inside)."""
        if up:
            a, b, c = (np.array(self.points[i]) for i in corners[:3])
            if np.cross(b - a, c - a)[1] < 0:
                corners = corners[::-1]
        self.faces.append(corners)

    def loft(self, rings, start=None, end=None):
        """Skins a row of rings (lists of points, all the same size); `start` and `end` are points that close it."""
        sides = len(rings[0])
        for low, high in zip(rings, rings[1:]):
            for j in range(sides):
                self.face(low[j], low[(j + 1) % sides], high[(j + 1) % sides], high[j])
        if start is not None:
            for j in range(sides):
                self.face(start, rings[0][(j + 1) % sides], rings[0][j])
        if end is not None:
            for j in range(sides):
                self.face(end, rings[-1][j], rings[-1][(j + 1) % sides])

    def dome(self, center, out, radius, shades, rough, segments=8):
        """Half a ball bulging towards `out`: an eye. `shades`: its color at the pole and at each ring down to the rim."""
        out = np.asarray(out, dtype=np.float64) / np.linalg.norm(out)
        a = np.cross(out, (0.0, 1.0, 0.0) if abs(out[1]) < 0.9 else (1.0, 0.0, 0.0))
        a /= np.linalg.norm(a)
        b = np.cross(out, a)
        pole = self.point(np.asarray(center) + out * radius, shades[0], rough)
        rings = []
        for k, shade in enumerate(shades[1:], start=1):
            polar = math.pi / 2 * k / (len(shades) - 1)
            rings.append([self.point(np.asarray(center) + radius * (out * math.cos(polar) + (a * math.cos(t) + b * math.sin(t)) * math.sin(polar)), shade, rough)
                          for t in (j / segments * math.tau for j in range(segments))])
        self.loft(rings, start=pole)

    def object(self, coll, name, closed=True):
        """Puts it in a collection, turned to Blender's axes. `closed`: it has an inside, and faces look away from it."""
        mesh = bpy.data.meshes.new(name)
        mesh.from_pydata([(x, -z, y) for x, y, z in self.points], [], self.faces)
        mesh.update()
        if closed:
            bm = bmesh.new()
            bm.from_mesh(mesh)
            bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
            bm.to_mesh(mesh)
            bm.free()
        obj = common.add(coll, name, mesh=mesh)
        common.paint(obj, np.array(self.colors, dtype=np.float32), rough=np.array(self.rough, dtype=np.float32), sway=np.array(self.sway, dtype=np.float32))
        common.shade(obj, 180)
        return obj


# --- snake ----------------------------------------------------------------------------

SNAKE_LENGTH = 1.25
# Where the rows of the skin run, as angles from the spine down to the middle of the belly: closer together on the back, where the stripes are.
SNAKE_ROWS = [0, 13, 27, 42, 60, 80, 103, 130, 180]
# Along the body from the snout (m): half its width and its height (mm).
SNAKE_GIRTH = [
    (0.0, 2.2, 3.0), (0.003, 3.8, 4.8), (0.008, 5.1, 6.3), (0.014, 6.3, 7.6), (0.021, 7.5, 8.6), (0.027, 7.9, 9.0),
    (0.034, 7.0, 8.6), (0.045, 6.2, 8.4), (0.08, 7.6, 10.5), (0.2, 11.5, 15.5), (0.42, 14.0, 19.0), (0.62, 13.6, 18.5),
    (0.8, 11.0, 15.0), (0.95, 7.5, 10.5), (1.1, 4.0, 5.6), (1.2, 1.6, 2.2), (1.25, 0.3, 0.4),
]
SNAKE_HEAD = 0.034
SNAKE_EYE = 0.0145


def snake(name, seed):
    """A sand racer, the length of a tall man's stride and no thicker than a thumb: a narrow
    head with large eyes, a body striped from neck to tail in the colors of the sand, a
    pale belly flattened where it lies on the ground."""
    rng = random.Random(seed)
    coll = collection(name)
    soup = Soup()
    head = [0.0, 0.0015, 0.003, 0.0055, 0.008, 0.011, 0.0145, 0.018, 0.021, 0.024, 0.027, 0.0305, 0.034, 0.039, 0.045, 0.052, 0.06, 0.07, 0.08]
    body = np.linspace(0.08, SNAKE_LENGTH, 121)[1:]
    along = np.concatenate([head, body])
    girth = curve(SNAKE_GIRTH, along) / 1000
    points = np.array([(-s, 0.0, 0.0) for s in along])
    tone = 1 + 0.09 * common.fbm(points, 55.0, octaves=2, seed=seed) + 0.05 * common.fbm(points, 260.0, octaves=2, seed=seed + 1)
    rings = []
    for k, s in enumerate(along):
        wide, tall = girth[k]
        up, down = 0.6 * tall, 0.4 * tall
        in_head = 1 - smooth(SNAKE_HEAD, SNAKE_HEAD + 0.02, s)
        ring = []
        around = [(m, math.radians(a)) for m, a in enumerate(SNAKE_ROWS)] + [(m, -math.radians(SNAKE_ROWS[m])) for m in range(len(SNAKE_ROWS) - 2, 0, -1)]
        for m, a in around:
            c, sn = math.cos(a), math.sin(a)
            # The crown of the head is flat and the belly flatter still.
            y = down + (up * abs(c) ** (1 - 0.3 * in_head) if c >= 0 else -down * abs(c) ** 0.55)
            z = wide * math.copysign(abs(sn) ** 0.9, sn)
            # A pale line down the spine between two broad dark stripes, a thin dark line low on each flank, a cream belly.
            shade = [SNAKE_PALE * 0.92, SNAKE_STRIPE, SNAKE_STRIPE * 1.25, SNAKE_PALE, SNAKE_BUFF * 1.1, SNAKE_LINE, SNAKE_BELLY * 0.92, SNAKE_BELLY, SNAKE_BELLY][m]
            if in_head > 0:
                # The head: a mottled crown, a dark stripe through the eye, pale lips and chin.
                crown = SNAKE_BUFF * (0.78 + 0.25 * rng.random())
                mask = [crown, crown, crown, SNAKE_BUFF * 0.9, SNAKE_STRIPE, SNAKE_STRIPE * 1.1, SNAKE_BELLY * 0.97, SNAKE_BELLY, SNAKE_BELLY][m]
                shade = common.mix(shade, mask, np.float32(in_head))
            # The stripes break up into flecks towards the tail.
            fleck = 1 + (0.12 if m in (1, 2, 5) else 0.04) * math.sin(s * 310 + m * 2.1) * smooth(0.05, 0.3, s)
            ring.append(soup.point((-s, y, z), shade * tone[k] * fleck * (1 + 0.04 * (rng.random() - 0.5)), 0.42 if m >= 6 else 0.5))
        rings.append(ring)
    tall = girth[0][1]
    snout = soup.point((0.0012, 0.42 * tall, 0.0), SNAKE_BUFF * 0.85, 0.5)
    tail = soup.point((-SNAKE_LENGTH, 0.0002, 0.0), SNAKE_BUFF, 0.5)
    soup.loft(rings, start=snout, end=tail)
    # Shift everything so the snout tip sits exactly at x = 0.
    soup.points = [(x - 0.0012, y, z) for x, y, z in soup.points]

    # The eyes: large, round-pupilled, set on the side of the head under a brow.
    wide, tall = curve(SNAKE_GIRTH, [SNAKE_EYE])[0] / 1000
    for side in (1, -1):
        a = math.radians(68)
        out = np.array([0.12, math.cos(a), side * math.sin(a)])
        surface = np.array([-SNAKE_EYE - 0.0012, 0.4 * tall + 0.6 * tall * math.cos(a) ** 0.7, side * wide * math.sin(a) ** 0.9])
        radius = 0.0022
        soup.dome(surface - out / np.linalg.norm(out) * radius * 0.62, out, radius, [BLACK, BLACK, BLACK, SNAKE_IRIS, SNAKE_IRIS * 0.7, SNAKE_STRIPE * 0.5], 0.1, segments=10)
    soup.object(coll, name)
    return coll, {'length': round(max(-x for x, _, _ in soup.points), 4)}


# --- eagle ----------------------------------------------------------------------------

SHOULDER = 0.09
WRIST = 0.5
# Along the body (x, m): half its width, half its height and the height of its middle.
EAGLE_BODY = [
    (-0.25, 0.016, 0.008, 0.004), (-0.215, 0.036, 0.02, 0.002), (-0.17, 0.055, 0.036, 0.0), (-0.11, 0.072, 0.054, -0.004),
    (-0.04, 0.085, 0.068, -0.008), (0.03, 0.09, 0.076, -0.01), (0.095, 0.086, 0.074, -0.008), (0.15, 0.07, 0.064, -0.002),
    (0.195, 0.052, 0.05, 0.004), (0.232, 0.044, 0.044, 0.009), (0.268, 0.043, 0.043, 0.012), (0.298, 0.038, 0.039, 0.012),
    (0.322, 0.028, 0.031, 0.01), (0.338, 0.017, 0.021, 0.007), (0.352, 0.012, 0.016, 0.004), (0.366, 0.0085, 0.012, -0.001),
    (0.377, 0.005, 0.008, -0.008), (0.3835, 0.002, 0.004, -0.016),
]
# Across the wing (z, m): where its leading edge is (x), how far back the coverts reach and how thick it is.
EAGLE_ARM = [
    (0.05, 0.1, 0.165, 0.036), (0.09, 0.1, 0.16, 0.034), (0.25, 0.102, 0.15, 0.024), (0.4, 0.115, 0.14, 0.018), (0.5, 0.127, 0.13, 0.015),
    (0.6, 0.118, 0.105, 0.011), (0.7, 0.088, 0.07, 0.007), (0.74, 0.062, 0.035, 0.004),
]


def feather(soup, root, heading, length, width, paint, segments=4, pinch=0.0, camber=0.1, tilt=0.0, drop=0.0, sway=(0.0, 0.0)):
    """One feather lying flat: from `root` towards `heading` (an angle in the ground plane,
    0 = straight back, a quarter turn = straight out along +z). `pinch`: how much its outer
    half narrows (the fingers of a wingtip). `tilt`: how it is rolled about its shaft, so
    neighbors overlap like slats. `drop`: how far its tip lies below its root.
    `paint(u, v)`: its color from root to tip (u) and across (v: -1, 0 on the shaft, 1)."""
    ahead = np.array([-math.cos(heading), 0.0, math.sin(heading)])
    aside = np.array([-math.sin(heading), 0.0, -math.cos(heading)])
    root = np.asarray(root, dtype=np.float64)
    rows = []
    # Evenly spaced rows up to where the tip begins to round, then one more across the round and the tip itself.
    stops = [0.87 * k / (segments - 1) for k in range(segments)] + [0.96, 1.0]
    for u in stops:
        half = 0.5 * width * (0.5 + 0.5 * smooth(0.0, 0.22, u)) * (1 - pinch * smooth(0.36, 0.6, u)) * (1 - 0.45 * pinch * smooth(0.6, 1.0, u))
        if u > 0.87:
            half *= math.sqrt(max(1 - ((u - 0.87) / 0.13) ** 2, 0.0))
        bend = sway[0] + (sway[1] - sway[0]) * u ** 1.4
        spine = root + ahead * (length * u) + np.array([0.0, -drop * u, 0.0])
        if u == 1.0:
            rows.append([soup.point(spine, paint(u, 0), 0.7, bend)])
            break
        rows.append([soup.point(spine + aside * (v * half) + np.array([0.0, (tilt * v - camber * abs(v)) * half, 0.0]), paint(u, v), 0.62 if v == 0 else 0.7, bend) for v in (-1, 0, 1)])
    for low, high in zip(rows, rows[1:]):
        if len(high) == 1:
            soup.face(low[0], low[1], high[0], up=True)
            soup.face(low[1], low[2], high[0], up=True)
        else:
            soup.face(low[0], low[1], high[1], high[0], up=True)
            soup.face(low[1], low[2], high[2], high[1], up=True)


def eagle(name, seed):
    """A golden eagle of the mountains and steppes, soaring: broad wings held flat, their tips
    spread into fingers, the tail fanned, feet drawn up under it."""
    rng = random.Random(seed)
    coll = collection(name)
    body, plumes = Soup(), Soup()

    # Body, head and the hooked beak: one skin from the root of the tail to the tip of the beak.
    sides = 12
    stations = np.concatenate([np.linspace(-0.25, 0.322, 21), [0.33, 0.338, 0.345, 0.352, 0.359, 0.366, 0.372, 0.377, 0.3805, 0.3835]])
    shape = curve(EAGLE_BODY, stations)
    rings = []
    for (x, (wide, tall, middle)) in zip(stations, shape):
        ring = []
        for j in range(sides):
            a = j / sides * math.tau
            c, s = math.cos(a), math.sin(a)
            top = max(c, 0.0)
            if x > 0.338:
                # The beak: horn-colored from the yellow cere, black at the hook; the lower half is the shorter jaw.
                shade = common.mix(YELLOW, common.mix(HORN, BLACK, np.float32(smooth(0.352, 0.374, x))), np.float32(smooth(0.343, 0.35, x)))
                rough = 0.35
            else:
                nape = smooth(0.17, 0.215, x) * (1 - smooth(0.285, 0.315, x)) * smooth(-0.35, 0.3, c)
                shade = common.mix(BROWN, GOLD * (0.85 + 0.3 * rng.random()), np.float32(nape))
                # Paler under the tail and on the belly between the legs, darkest on the back.
                shade = common.mix(shade, TAWNY, np.float32(0.7 * smooth(-0.1, -0.2, x) * smooth(0.0, -0.6, c)))
                shade = shade * (0.82 + 0.3 * rng.random()) * (1 + 0.15 * top)
                rough = 0.72
            ring.append(body.point((x, middle + tall * c, wide * s), shade, rough))
        rings.append(ring)
    tail_root = body.point((-0.262, 0.004, 0.0), BROWN, 0.72)
    hook = body.point((0.3825, -0.024, 0.0), BLACK, 0.3)
    body.loft(rings, start=tail_root, end=hook)
    for side in (1, -1):
        body.dome((0.303, 0.022, side * 0.0325), (0.25, 0.15, side), 0.0075, [BLACK, BLACK, EAGLE_IRIS, BLACK], 0.12, segments=6)
        # The legs, feathered to the toes and drawn up under the tail, and the clenched yellow feet.
        for center, radii, shade, rough in (((-0.125, -0.058, side * 0.04), (0.075, 0.022, 0.028), TAWNY, 0.75), ((-0.2, -0.05, side * 0.034), (0.022, 0.01, 0.013), YELLOW * 0.8, 0.45)):
            lump = []
            for k in range(1, 6):
                polar = math.pi * k / 6
                lump.append([body.point((center[0] + radii[0] * math.cos(polar), center[1] + radii[1] * math.sin(polar) * math.cos(t), center[2] + radii[2] * math.sin(polar) * math.sin(t)),
                                        shade * (0.85 + 0.3 * rng.random()), rough) for t in (j / 8 * math.tau for j in range(8))])
            body.loft(lump, start=body.point((center[0] + radii[0], center[1], center[2]), shade, rough), end=body.point((center[0] - radii[0], center[1], center[2]), shade, rough))

    def flight(u, v, tone, bars):
        """Flight feathers: grey-brown and faintly barred at the base, blackish towards the tip, a paler shaft."""
        base = FLIGHT_BASE * (1 + bars * 0.22 * math.sin(u * 34))
        shade = common.mix(base, FLIGHT, np.float32(smooth(0.3, 0.72, u)))
        return shade * tone * (1.2 if v == 0 else 0.95)

    for side in (1, -1):
        # The arm of the wing, under its coverts: a thin wing section from the shoulder out to the hand.
        across = np.concatenate([[0.05], np.arange(0.09, 0.7, 0.05), [0.7, 0.725, 0.74]])
        arm = curve(EAGLE_ARM, across)
        sections = []
        for z, (lead, chord, thick) in zip(across, arm):
            section = []
            # Around the section: the leading edge, back over the top, the trailing edge, forward underneath.
            for c, lift in ((0.0, 0.0), (0.07, 0.55), (0.3, 0.62), (0.65, 0.36), (1.0, 0.0), (0.65, -0.2), (0.3, -0.4), (0.07, -0.34)):
                upper = lift >= 0 and c > 0
                # A tawny bar runs along the middle of the upper coverts; the leading edge and the underside stay dark.
                bar = smooth(0.2, 0.32, c) * (1 - smooth(0.62, 0.8, c)) * smooth(0.12, 0.2, z) * (1 - smooth(0.5, 0.64, z)) if upper else 0.0
                shade = common.mix(BROWN, TAWNY_BAR, np.float32(bar)) * (0.8 + 0.3 * rng.random())
                if not upper:
                    shade = shade * 1.12
                section.append(body.point((lead - chord * c, lift * thick, side * z), shade, 0.72))
            sections.append(section)
        tip = body.point((0.045, 0.0, side * 0.752), BROWN, 0.72)
        body.loft(sections, end=tip)

        slat = side * 0.11

        # Secondaries: a row straight back along the arm, longest at the bend of the wing.
        count = 14
        for i in range(count):
            t = i / (count - 1)
            z = 0.1 + 0.39 * t
            lead, chord, thick = curve(EAGLE_ARM, [z])[0]
            start = lead - chord + 0.035
            reach = start - (-0.2 - 0.025 * math.sin(t * math.pi) - 0.01 * t)
            tone = 0.85 + 0.3 * rng.random()
            feather(plumes, (start, 0.0, side * z), side * math.radians(-6 + 16 * t), reach, 0.062, lambda u, v, tone=tone: flight(u, v, tone, 1.0),
                    segments=4, camber=0.08, tilt=slat, sway=(0.0, 0.3))
        # Primaries: fanned from the hand, the outer seven narrowed into separate fingers.
        lengths = [0.215, 0.23, 0.255, 0.295, 0.335, 0.375, 0.398, 0.4, 0.372, 0.31]
        for i, reach in enumerate(lengths):
            t = i / 9
            z = 0.505 + 0.195 * t
            lead, chord, thick = curve(EAGLE_ARM, [z])[0]
            start = lead - chord + 0.035 + 0.01 * t
            fingered = smooth(2.5, 4.5, i)
            tone = 0.85 + 0.3 * rng.random()
            feather(plumes, (start, 0.0, side * z), side * math.radians(20 + 77 * t ** 0.9), reach, 0.064 - 0.006 * fingered, lambda u, v, tone=tone, f=fingered: flight(u, v, tone, 1.0 - 0.6 * f),
                    segments=8, pinch=0.52 * fingered, camber=0.1, tilt=slat, sway=(0.0, 0.45 + 0.55 * smooth(1.0, 6.0, i)))
        # The innermost feathers close the gap between the wing and the body.
        for i in range(3):
            feather(plumes, (-0.035 - 0.01 * i, 0.002, side * (0.085 - 0.012 * i)), side * math.radians(-10 - 9 * i), 0.165 - 0.012 * i, 0.06, lambda u, v: flight(u, v, 0.9, 0.0) * 0.9,
                    segments=3, camber=0.08, tilt=slat, sway=(0.0, 0.05))
        # Coverts: a row of short feathers over the roots of the flight feathers, above and below.
        for above in (True, False):
            rows = 17
            for i in range(rows):
                t = i / (rows - 1)
                z = 0.095 + 0.6 * t
                lead, chord, thick = curve(EAGLE_ARM, [z])[0]
                start = lead - chord + 0.03
                tone = 0.8 + 0.35 * rng.random()
                shade = (BROWN * 1.15 if above else common.mix(BROWN, TAWNY, np.float32(0.25))) * tone
                feather(plumes, (start, (0.012 if above else -0.012) * min(thick / 0.015, 1.5), side * z), side * math.radians(-4 + 30 * t ** 2), (0.085 if above else 0.105) * (1 - 0.35 * t ** 3), 0.05,
                        lambda u, v, shade=shade: shade * (1.15 if v == 0 else 1.0) * (1 - 0.25 * u), segments=2, camber=0.1, tilt=slat,
                        drop=(0.009 if above else -0.009) * min(thick / 0.015, 1.5), sway=(0.0, 0.08))

    # The tail: twelve feathers fanned from its root, the middle pair on top.
    for i in range(12):
        k = i - 5.5
        spread = math.radians(5.6 * k)
        tone = 0.85 + 0.3 * rng.random()

        def banded(u, v, tone=tone):
            """Grey bars near the root, a broad dark band at the tip."""
            bars = FLIGHT_BASE * 0.85 * (1 + 0.3 * math.sin(u * 30))
            return common.mix(bars, FLIGHT, np.float32(smooth(0.5, 0.72, u))) * tone * (1.2 if v == 0 else 0.95)

        feather(plumes, (-0.185, 0.003 - 0.0016 * abs(k), 0.016 * k / 5.5), spread, 0.275 - 0.004 * abs(k), 0.062, banded,
                segments=5, camber=0.07, tilt=math.copysign(0.09, k), sway=(0.0, 1.0))
    # Short feathers over and under the root of the tail.
    for above in (True, False):
        for i in range(5):
            k = i - 2
            feather(plumes, (-0.2, 0.012 if above else -0.012, 0.012 * k), math.radians(9 * k), 0.1 if above else 0.13, 0.05,
                    lambda u, v, above=above: (BROWN if above else TAWNY) * (1.1 if v == 0 else 0.95), segments=2, camber=0.1, drop=0.008 if above else -0.007, sway=(0.0, 0.15))

    body.object(coll, name + '.body')
    feathers = plumes.object(coll, name + '.feathers', closed=False)
    feathers['occlude'] = False  # single sheets: shaded by the body and the arm, not by each other
    half_span = max(abs(z) for _, _, z in plumes.points)
    return coll, {'shoulder': SHOULDER, 'wrist': WRIST, 'halfSpan': round(half_span, 3)}


MODELS = {
    'snake': lambda: snake('snake', seed=4),
    'eagle': lambda: eagle('eagle', seed=9),
}
OCCLUSION = {'snake': 0.0, 'eagle': 0.15}


def export(name):
    coll, extra = MODELS[name]()
    return common.export(coll, name, occlusion=OCCLUSION[name], occlusion_strength=0.55, collide=False, extra=extra)
