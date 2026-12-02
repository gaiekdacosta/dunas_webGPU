"""The player's left forearm in a pilot's flight suit, with a gloved hand and a wristwatch
(public/models/arm.mesh).

The hand comes from the Blender Studio "Human Base Meshes" bundle (CC0, vendor/realistic_hand.blend):
it is mirrored into a left hand, its fingers are relaxed with a small skeleton, and it is
subdivided, folded at the joints and dressed in a dark leather flying glove whose gauntlet
runs up the forearm. The sleeve of a sage green flight suit closes over the gauntlet right
behind the watch: a hemmed cuff cinched by a tab, gathers, long folds and a felled seam, with
its stitches modeled one by one. The watch is strapped over the gauntlet. No skin shows.

Arm space, as the game expects it (after the export turns Z up into Y up): the watch sits at
the origin, X runs to the fingers, Z comes out of the back of the wrist and of the watch
face, and -Y is the thumb side.
"""
import math
import os

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Quaternion, Vector, noise

import common
from common import add, apply, collection, fbm, mix, modifier, paint, positions, set_color, set_float, smoothstep

VENDOR = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'vendor', 'realistic_hand.blend')

# Face sets of the base mesh: the palm with the wrist, then each finger from its root to its tip.
PALM = 24
FINGERS = {'index': [19, 16, 3], 'middle': [18, 15, 4], 'ring': [17, 14, 5], 'pinky': [13, 12, 11], 'thumb': [23, 22, 21]}
# How far each joint closes from the open pose of the base mesh, in degrees, root first:
# a hand at rest, each finger a little more curled than the one before.
CURL = {'index': [5, 12, 6], 'middle': [8, 15, 8], 'ring': [11, 18, 9], 'pinky': [14, 20, 10], 'thumb': [0, 8, 10]}
# Where the watch sits along the forearm of the base mesh (its Z, in meters).
WATCH_AT = 0.03
# The watch face: its radius, and how far above the skin the crystal lies.
DIAL_RADIUS = 0.0177
DIAL_LIFT = 0.0085
# Share of the triangles of the subdivided hand kept in the game mesh.
HAND_KEPT = 0.4

LEATHER = np.array([0.1, 0.06, 0.04])
STEEL = np.array([0.2, 0.2, 0.21])
# The glove: where its hand is sewn to its gauntlet (x, in meters, the watch is at 0), how
# thick its leather is, its color, the color it wears to where it rubs, and the thread of its seams.
CUFF = 0.026
GLOVE_THICKNESS = 0.0009
LEATHER_COLOR = np.array([0.03, 0.021, 0.015])
LEATHER_WORN = np.array([0.075, 0.06, 0.05])
THREAD = np.array([0.1, 0.08, 0.06])
# The flight suit: sage green cloth, the tone it fades to where it rubs and creases, the
# thread of its seams and the dark pile of the fastener of its cuff.
SUIT = np.array([0.135, 0.16, 0.085])
SUIT_FADED = np.array([0.23, 0.25, 0.155])
SUIT_THREAD = np.array([0.2, 0.22, 0.13])
FASTENER = np.array([0.06, 0.07, 0.042])
# The sleeve along the arm (x, in meters): the edge of its cuff, right behind the watch case,
# how wide the band of the cuff is, and where the sleeve ends, past the elbow.
SLEEVE_EDGE = -0.026
CUFF_BAND = 0.034
SLEEVE_END = -0.35
# Across the arm: the radii of the cuff around the wrist (thumb to pinky, palm to back) and
# how much wider the sleeve is where it hangs loose. How many points go around it.
WRIST = (0.0346, 0.0284)
SLACK = (0.027, 0.0235)
SLEEVE_SIDES = 112
# Around the arm, in degrees from the pinky side (+y) towards the back of the wrist (+z):
# the seam of the sleeve, the tab of the cuff from its sewn end to its tip, and the patch of
# fastener the tip presses on. How far the tab and the patch stand over the cloth.
SEAM_AT = 28
TAB = (40, 128)
PATCH = (100, 160)
TAB_LIFT = 0.0013
PATCH_LIFT = 0.0005


def load_hand(coll):
    with bpy.data.libraries.load(VENDOR, link=False) as (src, dst):
        dst.objects = ['realistic_hand']
    hand = dst.objects[0]
    coll.objects.link(hand)
    hand.location = (0, 0, 0)
    apply(hand)  # bakes the sculpted level in
    hand.name = 'arm.hand'
    return hand


def parts_of(mesh):
    """Per vertex, the face sets it touches."""
    sets = np.empty(len(mesh.polygons), dtype=np.int32)
    mesh.attributes['.sculpt_face_set'].data.foreach_get('value', sets)
    touching = [set() for _ in mesh.vertices]
    for polygon in mesh.polygons:
        for v in polygon.vertices:
            touching[v].add(int(sets[polygon.index]))
    return touching


def joints_of(mesh, touching):
    """For each finger: the centers of its three joints and its tip."""
    co = positions(mesh)
    out = {}
    for name, sets in FINGERS.items():
        chain = [PALM] + sets
        centers = [co[[i for i, s in enumerate(touching) if a in s and b in s]].mean(axis=0) for a, b in zip(chain, chain[1:])]
        tip = co[[i for i, s in enumerate(touching) if sets[-1] in s]]
        # The tip of the last bone: the point of the last segment farthest from its joint.
        centers.append(tip[np.argmax(np.linalg.norm(tip - centers[-1], axis=1))])
        out[name] = [Vector(c) for c in centers]
    return out


def relax(coll, hand, joints, curl=CURL, turn=None):
    """Poses the hand with a throwaway skeleton: `curl` closes each finger joint, in degrees,
    and `turn` adds turns to bones by name ('palm', 'thumb.0', ...), each a list of (axis,
    degrees) in the space of the base mesh, applied in order after the curl."""
    data = bpy.data.armatures.new('arm.rig')
    rig = bpy.data.objects.new('arm.rig', data)
    coll.objects.link(rig)
    bpy.context.view_layer.objects.active = rig
    with bpy.context.temp_override(active_object=rig, object=rig, selected_objects=[rig], selected_editable_objects=[rig]):
        bpy.ops.object.mode_set(mode='EDIT')
        root = data.edit_bones.new('forearm')
        root.head, root.tail = (0, 0, 0.09), (0, 0, -0.02)
        palm = data.edit_bones.new('palm')
        palm.head, palm.tail = (0, 0, -0.02), (0, 0, -0.1)
        palm.parent = root
        for name, chain in joints.items():
            parent = palm
            for i in range(3):
                bone = data.edit_bones.new(f'{name}.{i}')
                bone.head, bone.tail = chain[i], chain[i + 1]
                bone.parent = parent
                parent = bone
        bpy.ops.object.mode_set(mode='OBJECT')
    with bpy.context.temp_override(active_object=rig, object=rig, selected_objects=[hand, rig], selected_editable_objects=[hand, rig]):
        bpy.ops.object.parent_set(type='ARMATURE_AUTO')
    back = Vector((0, -1, 0))  # the back of the hand faces -Y in the base mesh
    for name, chain in joints.items():
        for i in range(3):
            bone = rig.pose.bones[f'{name}.{i}']
            direction = (chain[i + 1] - chain[i]).normalized()
            # Fingers close around the axis across them; the thumb closes across the palm.
            axis = direction.cross(-back).normalized() if name != 'thumb' else direction.cross(Vector((-0.6, -0.5, 0.6))).normalized()
            local = rig.data.bones[bone.name].matrix_local.to_3x3().inverted() @ axis
            bone.rotation_mode = 'QUATERNION'
            bone.rotation_quaternion = Quaternion(local, math.radians(curl[name][i]))
    for name, turns in (turn or {}).items():
        bone = rig.pose.bones[name]
        bone.rotation_mode = 'QUATERNION'
        to_local = rig.data.bones[name].matrix_local.to_3x3().inverted()
        for axis, degrees in turns:
            bone.rotation_quaternion = Quaternion(to_local @ Vector(axis), math.radians(degrees)) @ bone.rotation_quaternion
    bpy.context.view_layer.update()
    apply(hand)
    hand.parent = None
    hand.vertex_groups.clear()
    bpy.data.objects.remove(rig, do_unlink=True)
    bpy.data.armatures.remove(data)


# Turns the base mesh (a right hand: fingers to -Z, back to -Y, thumb to +X) into a left hand in arm space.
TO_ARM = Matrix(((0, 0, -1), (-1, 0, 0), (0, -1, 0)))


def to_arm_space(hand):
    mesh = hand.data
    co = positions(mesh)
    ring = co[np.abs(co[:, 2] - WATCH_AT) < 0.006]
    center = Vector((float(ring[:, 0].min() + ring[:, 0].max()) / 2, float(ring[:, 1].min() + ring[:, 1].max()) / 2, WATCH_AT))
    mesh.transform(TO_ARM.to_4x4() @ Matrix.Translation(-center))
    mesh.flip_normals()  # the mirror turned every face inside out
    mesh.update()


def lengthen(hand, reach):
    """Stretches the stub of forearm back to x = -reach, so it ends well inside the sleeve."""
    mesh = hand.data
    co = positions(mesh)
    start = -0.028
    behind = co[:, 0] < start
    co[behind, 0] = start + (co[behind, 0] - start) * (reach + start) / (-co[:, 0].min() + start)
    mesh.vertices.foreach_set('co', co.ravel())
    mesh.update()


def detail(hand, joints):
    """Subdivides the hand and dresses it in a leather flying glove. Under the leather the
    joints still fold. The glove thickens the hand, is sewn along each side of the fingers,
    has three raised points on its back and a welted seam at the wrist. From there a thinner
    gauntlet runs up the forearm into the sleeve: creased along the arm, flat where the watch
    is strapped over it."""
    modifier(hand, 'SUBSURF', levels=2, render_levels=2)
    apply(hand)
    mesh = hand.data
    touching_sets = parts_of(mesh)
    co = positions(mesh)
    normal = common.vertex_normals(mesh)
    push = np.zeros(len(co), dtype=np.float32)
    knuckles = np.zeros(len(co), dtype=np.float32)

    for name, chain in joints.items():
        for j in range(3):
            center, ahead = np.array(chain[j]), np.array(chain[j + 1])
            direction = (ahead - center) / np.linalg.norm(ahead - center)
            rel = co - center
            along = rel @ direction
            across = np.linalg.norm(rel - np.outer(along, direction), axis=1)
            width = 0.011 if j else 0.016
            near = (across < width * 1.35) & (np.abs(along) < 0.012)
            # The back of a joint: slack gathered in a few fine folds. The inside: one deep crease.
            dorsal = smoothstep(0.1, 0.6, normal[:, 2])
            palmar = smoothstep(0.2, 0.7, -normal[:, 2])
            folds = np.cos(along / 0.0019 * math.tau * 0.5) * np.exp(-((along / 0.0045) ** 2))
            crease = -np.exp(-((along / 0.0012) ** 2))
            strength = 0.00028 if name != 'thumb' or j else 0.0
            push += near * (dorsal * folds * strength + palmar * crease * 0.0005 * (1.0 if j else 0.6))
            knuckles += near * dorsal * np.exp(-((along / 0.008) ** 2)) * (1 - smoothstep(width * 0.7, width * 1.3, across))

    # Fine unevenness everywhere, so no stretch of leather is a perfect surface.
    push += 0.00012 * fbm(co, 420.0, octaves=2, seed=5.0)

    # The hand of the glove: thick leather, loose at the wrist, where a welt joins it to the
    # gauntlet, and sewn along the sides of the four fingers.
    x = co[:, 0]
    glove = smoothstep(CUFF, CUFF + 0.003, x)
    push += glove * (GLOVE_THICKNESS + 0.0012 * (1 - smoothstep(CUFF, CUFF + 0.025, x)))
    push += 0.0006 * np.exp(-(((x - CUFF - 0.0015) / 0.0012) ** 2))
    push += glove * 0.00018 * fbm(co * np.array([1.0, 4.0, 4.0]), 300.0, octaves=2, seed=33.0)
    four = {index for name, sets in FINGERS.items() if name != 'thumb' for index in sets}
    fingers = np.array([bool(s & four) for s in touching_sets], dtype=np.float32)
    seam = fingers * smoothstep(0.92, 0.985, np.abs(normal[:, 1])) * glove
    push -= 0.0003 * seam
    stitch = np.exp(-(((x - CUFF - 0.006) / 0.0006) ** 2)) * glove

    # The points: three lines sewn into the back of the hand, from behind the knuckles
    # towards the wrist, drawing a little closer on the way. The leather is pinched into a
    # ridge along each, and dips on either side of it.
    back = smoothstep(0.45, 0.8, normal[:, 2])
    points = np.zeros(len(co), dtype=np.float32)
    dips = np.zeros(len(co), dtype=np.float32)
    for name in ('index', 'middle', 'ring'):
        knuckle = joints[name][0]
        along = (knuckle.x - 0.014 - x) / 0.044  # 0 behind the knuckle, 1 at the wrist end of the line
        aside = co[:, 1] - knuckle.y * (1 - 0.28 * np.clip(along, 0, 1))
        reach = smoothstep(0.0, 0.08, along) * (1 - smoothstep(0.9, 1.0, along)) * back
        points = np.maximum(points, np.exp(-((aside / 0.0015) ** 2)) * reach)
        dips = np.maximum(dips, np.exp(-((aside / 0.0038) ** 2)) * reach)
    push += 0.0007 * points - 0.00028 * dips

    # The gauntlet: thin leather that follows the forearm, with long creases behind the watch.
    behind = smoothstep(-0.02, -0.032, x)
    push += behind * 0.0003 * fbm(co * np.array([0.5, 5.0, 5.0]), 200.0, octaves=2, seed=35.0)

    co += normal * push[:, None]
    mesh.vertices.foreach_set('co', co.ravel())
    mesh.update()
    return {'knuckles': np.clip(knuckles, 0, 1), 'seam': seam, 'stitch': stitch, 'points': points, 'dips': np.clip(dips - points, 0, 1)}


def paint_glove(hand, marks):
    """Old leather: uneven in tone, worn lighter and smoother on the knuckles, the fingertips,
    the palm and the points, dark in its seams, with a line of stitches around the wrist."""
    mesh = hand.data
    co = positions(mesh)
    normal = common.vertex_normals(mesh)
    palm = smoothstep(0.0, 0.7, -normal[:, 2]) * smoothstep(0.0, 0.03, co[:, 0])
    tips = smoothstep(0.15, 0.2, co[:, 0]) * 0.5
    leather = LEATHER_COLOR * (1 + 0.2 * fbm(co, 90.0, octaves=3, seed=31.0) + 0.1 * fbm(co, 700.0, octaves=2, seed=32.0))[:, None]
    worn = np.clip(0.7 * marks['knuckles'] + 0.9 * tips + 0.35 * palm + 0.5 * marks['points'], 0, 1) * np.clip(0.6 + fbm(co, 150.0, octaves=2, seed=34.0), 0, 1)
    leather = mix(leather, LEATHER_WORN, 0.6 * worn)
    leather = leather * (1 - 0.45 * marks['seam'] - 0.3 * marks['dips'])[:, None]
    dashes = (np.sin(np.arctan2(co[:, 2], co[:, 1]) * 70) > 0.2).astype(np.float32)
    leather = mix(leather, THREAD, 0.8 * marks['stitch'] * dashes)
    set_color(mesh, leather)
    set_float(mesh, 'rough', 0.56 - 0.14 * worn + 0.12 * marks['seam'])
    set_float(mesh, 'sway', np.zeros(len(co)))
    common.shade(hand, 180)


def build_hand(coll, curl=CURL, turn=None):
    hand = load_hand(coll)
    relax(coll, hand, joints_of(hand.data, parts_of(hand.data)), curl, turn)
    to_arm_space(hand)
    lengthen(hand, 0.12)
    joints = joints_of(hand.data, parts_of(hand.data))  # read before the hand is subdivided
    marks = detail(hand, joints)
    paint_glove(hand, marks)
    # Half a million corners are more than the eye can tell apart: the flat stretches are thinned out.
    modifier(hand, 'DECIMATE', ratio=HAND_KEPT)
    apply(hand)
    common.shade(hand, 180)
    return hand


def ring(x, radius_y, radius_z, sides, center=(0.0, 0.0)):
    return [Vector((x, center[0] + radius_y * math.cos(a), center[1] + radius_z * math.sin(a))) for a in (i / sides * math.tau for i in range(sides))]


def loft(rings, closed=True):
    """A bmesh skin through rings of points, all with as many points."""
    bm = bmesh.new()
    rows = [[bm.verts.new(p) for p in row] for row in rings]
    sides = len(rows[0])
    for a, b in zip(rows, rows[1:]):
        for j in range(sides if closed else sides - 1):
            bm.faces.new((a[j], a[(j + 1) % sides], b[(j + 1) % sides], b[j]))
    return bm


# --- the sleeve of the flight suit ------------------------------------------------------

def _step(e0, e1, x):
    t = min(max((x - e0) / (e1 - e0), 0.0), 1.0)
    return t * t * (3 - 2 * t)


def _sleeve_stations():
    """How far behind the edge of the cuff each ring of the sleeve lies: close together over
    the hem, then over the band and the gathers, wider up the arm."""
    out = [0.0, 0.0015, 0.003, 0.0045, 0.006, 0.0075, 0.009, 0.0115]
    while out[-1] < 0.11:
        out.append(out[-1] + 0.004)
    while out[-1] < SLEEVE_EDGE - SLEEVE_END:
        out.append(out[-1] + 0.0055)
    return out


STATIONS = _sleeve_stations()


def _sleeve_shape(behind, a):
    """The cloth of the sleeve at `behind` meters from the edge of the cuff and the angle `a`
    around the arm (from the pinky side, +y, towards the back of the wrist, +z): its two radii,
    its center, and how far a fold lifts it there (-1 the bottom of a valley .. 1 a ridge)."""
    x = SLEEVE_EDGE - behind
    c, s = math.cos(a), math.sin(a)
    # The band of the cuff is cinched flat by its tab; behind it the cloth is gathered into
    # the band; up the arm it hangs loose, and at the elbow it is crushed into rings.
    band = 1 - _step(CUFF_BAND, CUFF_BAND + 0.025, behind)
    loose = _step(0.03, 0.2, behind)
    folds = (0.085 * noise.noise(Vector((x * 18 + 7, c * 1.4, s * 1.4))) + 0.034 * noise.noise(Vector((x * 45, c * 2.2, s * 2.2)))) * (1 - 0.9 * band)
    gathers = math.sin(a * 13 + 2.5 * noise.noise(Vector((x * 30, c, s)))) * _step(CUFF_BAND - 0.006, CUFF_BAND + 0.012, behind) * (1 - _step(CUFF_BAND + 0.02, CUFF_BAND + 0.085, behind))
    crush = math.sin(x * 200 + 3 * noise.noise(Vector((c * 1.5, s * 1.5, 3.0)))) * _step(0.21, 0.27, behind)
    swell = 1 + 1.25 * folds
    # Gathered cloth stands out from the band it is sewn into; nowhere does a fold sink into the arm.
    billow = 0.0045 * _step(CUFF_BAND - 0.004, CUFF_BAND + 0.03, behind) + 0.003 * gathers + 0.003 * crush
    radius_y = max((WRIST[0] + SLACK[0] * loose) * swell + billow, WRIST[0])
    radius_z = max((WRIST[1] + SLACK[1] * loose) * swell + billow, WRIST[1])
    # The hem: the cloth turned under and sewn, twice as thick.
    lift = 0.0006 * (1 - _step(0.0072, 0.009, behind))
    # The felled seam along the sleeve: a flat band two layers thick.
    radius = WRIST[0] + 0.5 * (SLACK[0] + SLACK[1]) * loose
    across = (((a - math.radians(SEAM_AT)) + math.pi) % math.tau - math.pi) * radius
    lift += 0.00045 * (1 - _step(0.003, 0.0042, abs(across)))
    ridge = min(max(folds / 0.07 + 0.6 * gathers + 0.6 * crush, -1.0), 1.0)
    return radius_y + lift, radius_z + lift, 0.002 - 0.012 * loose, ridge


def _at_station(behind, a, lift=0.0):
    radius_y, radius_z, center_z, ridge = _sleeve_shape(behind, a)
    return Vector((SLEEVE_EDGE - behind, -0.001 + (radius_y + lift) * math.cos(a), center_z + (radius_z + lift) * math.sin(a))), ridge


def on_sleeve(behind, a, lift=0.0):
    """A point `lift` meters over the outside of the sleeve as it is meshed: straight between
    its rings, so what is sewn onto it neither sinks into the cloth nor floats over it."""
    after = next((i for i, station in enumerate(STATIONS) if station >= behind), len(STATIONS) - 1)
    before = max(after - 1, 0)
    if after == before:
        return _at_station(STATIONS[after], a, lift)[0]
    share = (behind - STATIONS[before]) / (STATIONS[after] - STATIONS[before])
    return _at_station(STATIONS[before], a, lift)[0].lerp(_at_station(STATIONS[after], a, lift)[0], share)


def _sleeve_angles(behind):
    """The angles of the points of a ring: evenly around, but for a tight cluster across the
    seam, as wide in meters at the elbow as at the cuff."""
    seam = math.radians(SEAM_AT)
    window = math.radians(14)
    radius = WRIST[0] + 0.5 * (SLACK[0] + SLACK[1]) * _step(0.03, 0.2, behind)
    even = [i / SLEEVE_SIDES * math.tau for i in range(SLEEVE_SIDES)]
    even = [a for a in even if abs(((a - seam) + math.pi) % math.tau - math.pi) > window]
    cluster = [seam + offset / radius for offset in (-0.006, -0.0046, -0.004, -0.0033, -0.002, 0.0, 0.002, 0.0033, 0.004, 0.0046, 0.006)]
    return sorted(even + cluster)


def build_sleeve(coll):
    """The sleeve of a sage green flight suit, from right behind the watch to past the elbow.
    Its cuff is a hemmed band lined inside; behind the band the cloth is gathered, then hangs
    loose in long folds, sags under the arm and is crushed at the elbow. A felled seam runs
    its length. Returns the sleeve."""
    rings, marks = [], []  # per point: how far behind the edge, the fold there, 1 on the lining
    for behind in reversed(STATIONS):
        row = []
        for a in _sleeve_angles(behind):
            point, ridge = _at_station(behind, a)
            row.append(point)
            marks.append((behind, ridge, 0.0))
        rings.append(row)
    # The cloth turns in at the edge and lines the cuff.
    for behind, thickness in ((-0.0006, 0.0006), (0.0, 0.0012), (0.006, 0.0012), (0.016, 0.0012), (0.03, 0.0012)):
        row = []
        for a in _sleeve_angles(0.0):
            row.append(_at_station(max(behind, 0.0), a, -thickness)[0] + Vector((min(behind, 0.0) * -1, 0, 0)))
            marks.append((0.0, 0.0, 1.0 if behind > 0 else 0.5))
        rings.append(row)
    sleeve = add(coll, 'arm.sleeve', loft(rings))
    behind, ridge, lining = (np.array(column, dtype=np.float32) for column in zip(*marks))
    co = positions(sleeve.data)
    up = common.vertex_normals(sleeve.data)[:, 2]
    # Dyed cloth, never even; faded where a fold stands out and along the edge of the cuff, where
    # it rubs, darker down in the folds; the dust of the dunes on what faces the sky.
    weave = 1 + 0.06 * fbm(co, 30.0, octaves=3, seed=11.0) + 0.04 * fbm(co * np.array([1.0, 6.0, 6.0]), 60.0, octaves=2, seed=12.0)
    color = SUIT[None, :] * weave[:, None]
    color = mix(color, SUIT_FADED, np.clip(0.62 * smoothstep(0.1, 0.9, ridge) + 0.4 * np.exp(-((behind / 0.0015) ** 2)), 0, 0.75))
    color = color * (1 - 0.3 * smoothstep(-0.1, -0.9, ridge))[:, None]
    dust = 0.1 * np.clip(0.4 + 0.8 * fbm(co, 14.0, octaves=3, seed=13.0), 0, 1) * smoothstep(-0.2, 0.6, up)
    color = mix(color, common.SAND * 0.5, dust * (1 - lining))
    color = color * (1 - 0.4 * lining)[:, None]
    paint(sleeve, color, rough=0.93)
    common.shade(sleeve, 180)
    return sleeve


def _outline(across, around, tip=0.0, rows=40):
    """The outline of a piece of cloth sewn flat onto the cuff: it lies from `across[0]` to
    `across[1]` meters behind the edge of the cuff and around the arm between the angles
    `around`, in degrees; `tip` meters of its far end are rounded off. Per row: the angle,
    the two distances behind the edge between which the piece lies, and how far its end is."""
    middle, half = (across[0] + across[1]) / 2, (across[1] - across[0]) / 2
    start, end = math.radians(around[0]), math.radians(around[1])
    out = []
    for i in range(rows + 1):
        a = start + (end - start) * i / rows
        to_end = (end - a) * WRIST[0]
        width = half * math.sqrt(max(1 - (1 - to_end / tip) ** 2, 0.0)) if tip and to_end < tip else half
        out.append((a, middle - width, middle + width, min((a - start) * WRIST[0], to_end + (width if tip else 0.0))))
    return out


def _patch(coll, name, across, around, lift, tip=0.0, columns=10, rows=40):
    """A piece of cloth sewn onto the cuff (see _outline): it stands `lift` meters over the
    sleeve, its border sloping down into it."""
    grid = []
    for a, low, high, to_end in _outline(across, around, tip, rows):
        row = []
        for j in range(columns + 1):
            share = j / columns
            # How far in from the outline, in meters.
            inside = min(min(share, 1 - share) * (high - low), to_end)
            row.append(on_sleeve(low + (high - low) * share, a, -0.0002 + (lift + 0.0002) * _step(0.0, 0.0013, inside)))
        grid.append(row)
    return add(coll, name, loft(grid, closed=False))


def _around(across, around, lift, inset, tip=0.0):
    """The path of a row of stitches once around such a piece, `inset` meters in from its edge."""
    turn = math.degrees(inset / WRIST[0])
    outline = _outline((across[0] + inset, across[1] - inset), (around[0] + turn, around[1] - turn), max(tip - inset, 0.0), 48)
    near = [(low, a, lift) for a, low, _, _ in outline]
    far = [(high, a, lift) for a, _, high, _ in outline]
    return near + far[::-1] + near[:1]


def stitches(coll, name, paths, pitch=0.0031, length=0.0021, width=0.00055, height=0.00024):
    """Rows of thread: one small ridge per stitch along each path, a list of (meters behind
    the edge of the cuff, angle, meters over the sleeve). The paths are followed in straight
    steps, so give them as many points as their curve needs."""
    bm = bmesh.new()
    for path in paths:
        points = [on_sleeve(*step) for step in path]
        ups = [Vector((0, math.cos(a) / WRIST[0], math.sin(a) / WRIST[1])).normalized() for _, a, _ in path]
        run = [0.0]
        for a, b in zip(points, points[1:]):
            run.append(run[-1] + (b - a).length)

        def at(distance):
            index = next((i for i in range(1, len(run)) if run[i] >= distance), len(run) - 1)
            share = (distance - run[index - 1]) / max(run[index] - run[index - 1], 1e-9)
            return points[index - 1].lerp(points[index], share), ups[index - 1].lerp(ups[index], share).normalized()

        distance = 0.5 * (pitch - length)
        while distance + length <= run[-1]:
            (tail, up), (head, _) = at(distance), at(distance + length)
            side = (head - tail).cross(up).normalized() * (width / 2)
            base = [bm.verts.new(tail - side), bm.verts.new(tail + side), bm.verts.new(head + side), bm.verts.new(head - side)]
            crest = [bm.verts.new(tail.lerp(head, 0.22) + up * height), bm.verts.new(tail.lerp(head, 0.78) + up * height)]
            for corners in ((base[0], base[3], crest[1], crest[0]), (base[2], base[1], crest[0], crest[1]), (base[1], base[0], crest[0]), (base[3], base[2], crest[1])):
                face = bm.faces.new(corners)
                face.normal_update()
                if face.normal.dot(up) < 0:
                    face.normal_flip()
            distance += pitch
    thread = add(coll, name, bm)
    paint(thread, SUIT_THREAD, rough=0.8)
    common.shade(thread, 70)
    return thread


def build_cuff(coll):
    """What is sewn onto the sleeve: the tab that cinches the cuff, lying over the back of the
    wrist with its rounded tip pressed onto a patch of fastener, and every row of stitches:
    the hem, the two rows of the felled seam, and the outlines of the tab and of the patch."""
    across = (0.0085, 0.0305)  # the tab lies between these distances behind the edge of the cuff
    wider = (across[0] - 0.0008, across[1] + 0.0008)
    patch = _patch(coll, 'arm.fastener', wider, PATCH, PATCH_LIFT, rows=28)
    co = positions(patch.data)
    # The loop side of the fastener: a dark pile, speckled, that takes no shine.
    pile = FASTENER[None, :] * (1 + 0.35 * fbm(co, 2600.0, octaves=1, seed=21.0) + 0.1 * fbm(co, 300.0, octaves=2, seed=22.0))[:, None]
    paint(patch, pile, rough=1.0)
    common.shade(patch, 180)

    tip = (across[1] - across[0]) / 2
    tab = _patch(coll, 'arm.tab', across, TAB, TAB_LIFT, tip=tip, rows=44)
    co = positions(tab.data)
    # Webbing: ribbed along its length, a shade darker than the cloth.
    webbing = SUIT[None, :] * (0.9 + 0.07 * fbm(co * np.array([6.0, 1.0, 1.0]), 500.0, octaves=2, seed=23.0) + 0.05 * fbm(co, 40.0, octaves=2, seed=24.0))[:, None]
    paint(tab, webbing, rough=0.9)
    common.shade(tab, 180)

    paths = [
        # The hem, all the way around.
        [(0.0068, math.radians(degree), 0.0) for degree in range(0, 361, 2)],
        _around(across, TAB, TAB_LIFT, 0.0018, tip),
        _around(wider, PATCH, PATCH_LIFT, 0.0016),
    ]
    # Where the tab is sewn down: a square of stitches, crossed.
    low, high = across[0] + 0.0035, across[1] - 0.0035
    first, last = math.radians(TAB[0]) + 0.0035 / WRIST[0], math.radians(TAB[0]) + 0.0185 / WRIST[0]
    paths.append([(low, last, TAB_LIFT), (high, last, TAB_LIFT)])
    for corner, opposite in (((low, first), (high, last)), ((high, first), (low, last))):
        paths.append([(corner[0] + (opposite[0] - corner[0]) * i / 8, corner[1] + (opposite[1] - corner[1]) * i / 8, TAB_LIFT) for i in range(9)])
    # The felled seam: a row of stitches along each of its edges, from the hem to the elbow.
    seam = math.radians(SEAM_AT)
    for side in (-0.0031, 0.0031):
        path = []
        for behind in np.arange(0.0095, SLEEVE_EDGE - SLEEVE_END - 0.002, 0.002):
            radius = WRIST[0] + 0.5 * (SLACK[0] + SLACK[1]) * _step(0.03, 0.2, behind)
            path.append((float(behind), seam + side / radius, 0.0))
        paths.append(path)
    stitches(coll, 'arm.stitches', paths)


def build_watch(coll, hand):
    """A leather strap around the wrist and a steel case with lugs and a crown. The face is a
    flat disc the game paints the dial on. Returns the height of the face above the wrist."""
    co = positions(hand.data)
    under = co[(np.abs(co[:, 0]) < 0.012) & (np.abs(co[:, 1]) < 0.012)]
    skin_top = float(under[:, 2].max())
    face = round(skin_top + DIAL_LIFT, 4)

    # Strap: a band that follows the outline of the wrist under it, with the thickness of leather.
    sides = 72
    near = co[np.abs(co[:, 0]) < 0.011]
    angle = np.arctan2(near[:, 2], near[:, 1])
    reach = np.hypot(near[:, 1], near[:, 2])
    bins = np.floor((angle / math.tau % 1) * sides).astype(int) % sides
    outline = np.array([reach[bins == b].max() if np.any(bins == b) else 0.0 for b in range(sides)])
    for _ in range(4):  # veins and tendons are bridged, not followed
        outline = np.maximum(outline, (np.roll(outline, 1) + outline + np.roll(outline, -1)) / 3)
    rows = [[Vector((x, (r + 0.0003) * math.cos((b + 0.5) / sides * math.tau), (r + 0.0003) * math.sin((b + 0.5) / sides * math.tau))) for b, r in enumerate(outline)]
            for x in (-0.0105, -0.0035, 0.0035, 0.0105)]
    band = add(coll, 'arm.strap', loft(rows))
    modifier(band, 'SOLIDIFY', thickness=0.0024, offset=-1)
    modifier(band, 'BEVEL', width=0.0006, segments=2, limit_method='ANGLE')
    apply(band)
    grain = 1 + 0.12 * fbm(positions(band.data), 900.0, octaves=2, seed=4.0)
    paint(band, LEATHER[None, :] * grain[:, None], rough=0.62)
    common.shade(band, 40)

    # Case: a profile turned around the axis of the face, from the wrist to the rim over the crystal.
    profile = [(0.0, -0.0006), (0.0188, -0.0006), (0.0206, 0.0002), (0.0214, 0.0016), (0.0214, 0.0058), (0.0208, 0.0078),
               (0.0199, 0.0091), (0.0188, 0.0094), (0.0181, 0.0091), (0.0179, DIAL_LIFT - 0.0001)]
    turn = 72
    rings = [[Vector((r * math.cos(a), r * math.sin(a), skin_top + z)) for a in (i / turn * math.tau for i in range(turn))] for r, z in profile[1:]]
    bm = loft(rings)
    case = add(coll, 'arm.case', bm)
    modifier(case, 'BEVEL', width=0.00025, segments=2, limit_method='ANGLE', angle_limit=math.radians(25))
    apply(case)
    brushed = 1 + 0.06 * fbm(positions(case.data) * np.array([1.0, 1.0, 12.0]), 500.0, octaves=2, seed=6.0)
    paint(case, STEEL[None, :] * brushed[:, None], rough=0.3)
    common.shade(case, 35)

    # The face: flat, exactly at the height the shader looks for.
    bm = bmesh.new()
    rim = [bm.verts.new((0.0179 * math.cos(a), 0.0179 * math.sin(a), face)) for a in (i / turn * math.tau for i in range(turn))]
    hub = bm.verts.new((0, 0, face))
    for i in range(turn):
        bm.faces.new((hub, rim[i], rim[(i + 1) % turn]))
    dial = add(coll, 'arm.dial', bm)
    paint(dial, np.array([0.03, 0.03, 0.03]), rough=0.15)

    # Lugs holding the strap, and the crown on the side of the hand.
    for sx in (-1, 1):
        for sy in (-1, 1):
            bm = bmesh.new()
            bmesh.ops.create_cube(bm, size=1.0)
            bmesh.ops.scale(bm, vec=(0.0042, 0.0034, 0.0056), verts=bm.verts)
            bmesh.ops.translate(bm, vec=(sx * 0.0125, sy * 0.0196, skin_top + 0.0028), verts=bm.verts)
            lug = add(coll, 'arm.lug', bm)
            modifier(lug, 'BEVEL', width=0.0007, segments=3)
            apply(lug)
            paint(lug, STEEL, rough=0.3)
            common.shade(lug, 40)
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, segments=20, radius1=0.0031, radius2=0.0031, depth=0.0034)
    bmesh.ops.rotate(bm, cent=(0, 0, 0), matrix=Matrix.Rotation(math.radians(90), 3, 'Y'), verts=bm.verts)
    bmesh.ops.translate(bm, vec=(0.0214 + 0.0019, 0, skin_top + 0.0038), verts=bm.verts)
    crown = add(coll, 'arm.crown', bm)
    modifier(crown, 'BEVEL', width=0.0005, segments=2, limit_method='ANGLE')
    apply(crown)
    # Knurled: dark grooves around it.
    grooves = 0.75 + 0.25 * np.sign(np.sin(np.arctan2(positions(crown.data)[:, 2] - skin_top - 0.0038, positions(crown.data)[:, 1]) * 10))
    paint(crown, STEEL[None, :] * grooves[:, None], rough=0.35)
    common.shade(crown, 40)
    return face


def build():
    coll = collection('arm')
    hand = build_hand(coll)
    build_sleeve(coll)
    build_cuff(coll)
    face = build_watch(coll, hand)
    return coll, {'dial': {'height': face, 'radius': DIAL_RADIUS}}


def export():
    coll, extra = build()
    return common.export(coll, 'arm', occlusion=0.012, occlusion_strength=0.75, collide=False, extra=extra)
