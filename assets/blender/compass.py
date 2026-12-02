"""The player's left hand holding a brass pocket compass (public/models/compass.mesh).

The same arm as arm.py, sleeve and watch included, turned palm up by the game: the wrist is
flexed until the palm lies level, the fingers are cupped and the thumb rests against the side
of the case. The compass is a hunter case: a lid on a hinge covers the dial. It is modeled
closed; the game opens it by turning the lid about the hinge, and paints the rose and the
needle on the dial.

Arm space as in arm.py (here, before the export turns Z up into Y up): X runs to the fingers,
Z comes out of the back of the wrist, -Y is the thumb side. The palm faces -Z, and so does
the dial, exactly.

The `sway` attribute tells the parts apart for the game: 0 the arm, 0.25 the case, 0.5 the
lid and everything that turns with it, 1 the dial.
"""
import math

import bmesh
import numpy as np
from mathutils import Matrix, Vector

import arm
import common
from common import add, collection, fbm, mix, paint, positions, smoothstep

CASE, LID, DIAL = 0.25, 0.5, 1.0


def about(axis, degrees):
    """A turn about an axis of arm space, as arm.relax takes it: in the space of the base
    mesh, which is arm space mirrored (hence the opposite sense)."""
    return (tuple(arm.TO_ARM.transposed() @ Vector(axis)), -degrees)


# How far each joint closes, in degrees, root first: fingers cupped around the far side of the compass.
GRIP = {'index': [22, 30, 16], 'middle': [25, 33, 18], 'ring': [28, 35, 18], 'pinky': [31, 37, 20], 'thumb': [0, 0, 0]}
# The wrist flexes until the palm is level, and the thumb comes in to lie along the side of
# the case, its pad against the band.
TURN = {
    'palm': [about((0, 1, 0), 11)],
    'thumb.0': [about((0.471, 0.118, 0.874), 17.3)],
    'thumb.1': [about((0.176, -0.053, 0.983), 46.0)],
    'thumb.2': [about((0.150, 0.120, 0.981), 44.1)],
}
# Where the compass lies: the middle of its back, in arm space, on the leather of the glove. It
# presses a little into the ball of the thumb.
SEAT = Vector((0.099, 0.002, -0.0318 - arm.GLOVE_THICKNESS))

# The compass in its own space, in meters: z up out of the back, the hinge on +x.
RADIUS = 0.026
DIAL_RADIUS = 0.022
DIAL_HEIGHT = 0.008
BEZEL_HEIGHT = 0.0104
HINGE = (RADIUS + 0.0012, BEZEL_HEIGHT + 0.0004)  # x and z of its axis, which runs along y
TURNS = 64

BRASS = np.array([0.89, 0.65, 0.30])
TARNISH = np.array([0.33, 0.21, 0.09])
PAPER = np.array([0.8, 0.76, 0.66])


def turned(coll, name, profile, wave=None):
    """A profile of (radius, height) points turned around the vertical axis; a point on the
    axis closes the surface there. `wave`: per point, how its radius changes around the turn
    (a function of the angle), for outlines that are not circles. Returns the object and, per
    vertex, the index of the point of the profile it came from."""
    bm = bmesh.new()
    rows, source = [], []
    for index, (radius, height) in enumerate(profile):
        if radius == 0:
            rows.append([bm.verts.new((0, 0, height))])
            source.append(index)
            continue
        swell = wave[index] if wave and wave[index] else (lambda a: 1.0)
        rows.append([bm.verts.new((radius * swell(a) * math.cos(a), radius * swell(a) * math.sin(a), height)) for a in (i / TURNS * math.tau for i in range(TURNS))])
        source += [index] * TURNS
    for low, high in zip(rows, rows[1:]):
        for j in range(TURNS):
            k = (j + 1) % TURNS
            if len(low) == 1:
                bm.faces.new((low[0], high[j], high[k]))
            elif len(high) == 1:
                bm.faces.new((low[j], low[k], high[0]))
            else:
                bm.faces.new((low[j], low[k], high[k], high[j]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return add(coll, name, bm), np.array(source)


def brass(obj, part, tarnish, rough=0.32, seed=0.0):
    """Old brass: mottled, darker where `tarnish` (0..1 per vertex) says hands never rub it."""
    co = positions(obj.data)
    tone = 1 + 0.07 * fbm(co, 160.0, octaves=3, seed=seed) + 0.05 * fbm(co, 900.0, octaves=2, seed=seed + 1)
    stain = np.clip(tarnish + 0.3 * np.clip(fbm(co, 260.0, octaves=3, seed=seed + 2), 0, 1), 0, 1)
    color = mix(BRASS[None, :] * tone[:, None], TARNISH, 0.85 * stain)
    paint(obj, color, rough=np.clip(rough + 0.14 * stain + 0.03 * fbm(co, 500.0, octaves=2, seed=seed + 3), 0.12, 0.45), sway=part)
    common.shade(obj, 38)
    return obj


def build_case(coll):
    """The body: a domed back, a fluted band around the side, and a raised bezel whose
    inside wall goes down to the dial."""
    profile = [(0.0, 0.0007), (0.008, 0.0005), (0.016, 0.0003), (0.0215, 0.0009), (0.0243, 0.0022), (0.0256, 0.0038),
               (0.026, 0.0046), (0.026, 0.0064), (0.0256, 0.0072), (0.0258, 0.0078), (0.0256, 0.0091), (0.0251, 0.0099),
               (0.0243, BEZEL_HEIGHT), (0.0234, BEZEL_HEIGHT), (0.0227, 0.0098), (0.0222, 0.0088), (DIAL_RADIUS, DIAL_HEIGHT)]
    case, source = turned(coll, 'compass.case', profile)
    co = positions(case.data)
    angle = np.arctan2(co[:, 1], co[:, 0])
    # The flutes of the band: every other vertex around it is a groove.
    flute = ((source == 6) | (source == 7)) & (np.round(angle / math.tau * TURNS).astype(int) % 2 == 0)
    co[flute, :2] *= 1 - 0.00035 / RADIUS
    case.data.vertices.foreach_set('co', co.ravel())
    # Dark in the grooves, in the corner under the bezel and inside it; rubbed bright on the back and the rim.
    tarnish = 0.75 * flute + 0.8 * (source == 8) + 0.5 * (source == 9) + 0.6 * (source >= 14) + 0.25 * (source <= 1)
    return brass(case, CASE, tarnish, seed=20.0)


def build_dial(coll):
    """The face: flat, plain. The game paints the rose and the needle on it."""
    bm = bmesh.new()
    rim = [bm.verts.new((DIAL_RADIUS * math.cos(a), DIAL_RADIUS * math.sin(a), DIAL_HEIGHT)) for a in (i / TURNS * math.tau for i in range(TURNS))]
    hub = bm.verts.new((0, 0, DIAL_HEIGHT))
    for i in range(TURNS):
        bm.faces.new((hub, rim[i], rim[(i + 1) % TURNS]))
    return paint(add(coll, 'compass.dial', bm), PAPER, rough=0.15, sway=DIAL)


def star(angle):
    """Outline of the eight-pointed star engraved on the lid, as a share of its reach: long
    points to the four winds, short ones between."""
    turn = angle / math.tau * 8 % 2
    point = abs(turn % 1 - 0.5) * 2  # 1 at a point, 0 in the notch between two
    longer = 1.0 if turn < 0.5 or turn >= 1.5 else 0.62
    return 0.3 + (longer - 0.3) * point


def build_lid(coll):
    """The lid: a shallow dome with a star of the winds and two rings engraved, polished
    inside, closed over the dial."""
    rest = BEZEL_HEIGHT + 0.0001
    dome = lambda r: rest + 0.0012 + 0.0019 * (1 - (r / RADIUS) ** 2)
    reach = 0.0142
    raised, groove = 0.00028, -0.00022
    profile = [(0.0, dome(0) + raised)]
    wave = [None]
    for share in (0.34, 0.67, 1.0):  # the star, standing out of the field
        profile.append((reach * share, dome(reach * share * 0.6) + raised))
        wave.append(star)
    profile.append((reach * 1.03, dome(reach * 0.62)))
    wave.append(star)
    field = len(profile)
    for r, cut in ((0.0158, 0), (0.0176, 0), (0.0182, groove), (0.0188, 0), (0.0197, 0), (0.0203, groove), (0.0209, 0), (0.0232, 0), (0.0249, 0)):
        profile.append((r, dome(r) + cut))
    edge = len(profile)
    # The rim comes down to the bezel, and the inside follows the outside back to the middle.
    profile += [(0.0257, rest + 0.0009), (0.0258, rest + 0.0003), (0.0255, rest), (0.0247, rest), (0.0241, rest + 0.0005)]
    inside = len(profile)
    profile += [(r, dome(r) - 0.0007) for r in (0.0225, 0.017, 0.009)] + [(0.0, dome(0) - 0.0007)]
    wave += [None] * (len(profile) - len(wave))
    lid, source = turned(coll, 'compass.lid', profile, wave)
    co = positions(lid.data)
    radius = np.hypot(co[:, 0], co[:, 1])
    cut = np.isin(source, [field + 2, field + 5])
    # The field around the star is stippled and never rubbed; the star, the dome and the rim shine.
    stipple = (source >= field - 1) & (source < field + 2) & (radius < 0.0176)
    tarnish = 0.9 * cut + 0.55 * stipple + 0.45 * (source == field - 1) + 0.35 * np.isin(source, [edge + 2, edge + 3, edge + 4])
    brass(lid, LID, tarnish, rough=0.28, seed=21.0)
    # The inside was never touched: a mirror, a little clouded.
    rough = common.get_float(lid.data, 'rough')
    rough[source >= inside] = 0.15
    common.set_float(lid.data, 'rough', rough)
    return lid


def bar(coll, name, center, size):
    obj = common.box(coll, name, size, location=center)
    common.modifier(obj, 'BEVEL', width=0.00025, segments=2)
    return common.apply(obj)


def knuckle(coll, name, start, end, radius=0.0013):
    """A barrel of the hinge, along its axis."""
    obj = common.rod(coll, name, (HINGE[0], start, HINGE[1]), (HINGE[0], end, HINGE[1]), radius, sides=12)
    return common.apply(obj)


def build_hinge(coll):
    """Three barrels on one pin: the middle one is the case's, the outer two turn with the lid."""
    parts = []
    for start, end in ((-0.0098, -0.0036), (0.0036, 0.0098)):
        middle = (start + end) / 2
        parts.append(brass(knuckle(coll, 'compass.lid.knuckle', start, end), LID, 0.5, seed=22.0))
        parts.append(brass(bar(coll, 'compass.lid.leaf', (HINGE[0] - 0.0013, middle, HINGE[1] + 0.0004), (0.0028, end - start, 0.0012)), LID, 0.5, seed=23.0))
    parts.append(brass(knuckle(coll, 'compass.knuckle', -0.0031, 0.0031), CASE, 0.5, seed=24.0))
    parts.append(brass(bar(coll, 'compass.leaf', (HINGE[0] - 0.001, 0, HINGE[1] - 0.0013), (0.0024, 0.0062, 0.0018)), CASE, 0.5, seed=25.0))
    return parts


def build_bow(coll):
    """Opposite the hinge: the stem with its knurled button, and the ring a chain went through."""
    height = 0.0056
    stem = common.apply(common.rod(coll, 'compass.stem', (-RADIUS + 0.0006, 0, height), (-RADIUS - 0.0042, 0, height), 0.0024, sides=14))
    brass(stem, CASE, 0.35, seed=26.0)
    button = common.apply(common.rod(coll, 'compass.button', (-RADIUS - 0.0042, 0, height), (-RADIUS - 0.0072, 0, height), 0.0033, sides=20))
    common.modifier(button, 'BEVEL', width=0.0004, segments=2, limit_method='ANGLE')
    common.apply(button)
    co = positions(button.data)
    grooves = np.sign(np.sin(np.arctan2(co[:, 2] - height, co[:, 1]) * 10)) < 0
    brass(button, CASE, 0.7 * grooves, seed=27.0)
    bm = bmesh.new()
    major, minor, around, across = 0.0068, 0.00105, 24, 8
    ring = [[bm.verts.new(((major + minor * math.cos(b)) * math.cos(a), (major + minor * math.cos(b)) * math.sin(a), minor * math.sin(b)))
             for b in (j / across * math.tau for j in range(across))] for a in (i / around * math.tau for i in range(around))]
    for i in range(around):
        for j in range(across):
            bm.faces.new((ring[i][j], ring[(i + 1) % around][j], ring[(i + 1) % around][(j + 1) % across], ring[i][(j + 1) % across]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bow = add(coll, 'compass.bow', bm)
    # It hangs from the button, tipped down towards the palm.
    bow.matrix_world = Matrix.Translation((-RADIUS - 0.0062, 0, height)) @ Matrix.Rotation(math.radians(-18), 4, 'Y') @ Matrix.Translation((-major + 0.0006, 0, 0))
    common.apply(bow)
    brass(bow, CASE, 0.3, seed=28.0)
    return [stem, button, bow]


def build_compass(coll):
    """The whole compass, set in the palm: turned over, since the palm faces -Z."""
    parts = [build_case(coll), build_dial(coll), build_lid(coll), *build_hinge(coll), *build_bow(coll)]
    for obj in parts:
        if common.get_float(obj.data, 'sway')[0] == LID:
            # Modeled closed, seen open: the lid must not darken the dial, nor the dial the lid.
            obj['occlude'] = False
            obj['shaded'] = False
        co = positions(obj.data)
        co = np.stack([SEAT.x + co[:, 0], SEAT.y - co[:, 1], SEAT.z - co[:, 2]], axis=1)
        obj.data.vertices.foreach_set('co', co.ravel())
        obj.data.update()
    return parts


def build():
    coll = collection('compass')
    hand = arm.build_hand(coll, GRIP, TURN)
    arm.build_sleeve(coll)
    arm.build_cuff(coll)
    arm.build_watch(coll, hand)
    for obj in coll.objects:
        obj.name = obj.name.replace('arm.', 'compass.arm.')
    build_compass(coll)
    # In the game's axes: (x, y, z) here is (x, z, -y) there.
    face = [round(SEAT.x, 5), round(SEAT.z - DIAL_HEIGHT, 5), round(-SEAT.y, 5)]
    hinge = [round(SEAT.x + HINGE[0], 5), round(SEAT.z - HINGE[1], 5)]
    return coll, {'face': {'center': face, 'radius': DIAL_RADIUS}, 'hinge': hinge}


def export():
    coll, extra = build()
    return common.export(coll, 'compass', occlusion=0.012, occlusion_strength=0.75, collide=False, extra=extra)
