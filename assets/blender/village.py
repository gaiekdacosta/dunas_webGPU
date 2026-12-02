"""An abandoned mud-brick village of the desert: houses with flat roofs and stepped corners,
roof beams sticking out of the walls, small openings, outside stairs; some of them fallen in.
Every model stands on the ground at its origin and is exported on its own, so the game can
lay out a different village at every site.
"""
import math
import random

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree

import common
from common import add, apply, ball, box, collection, cut, fbm, fuse, join, mix, modifier, move, paint, positions, rod, roughen, smoothstep, thin, weathered

ADOBE = np.array([0.47, 0.33, 0.2])
PLASTER = np.array([0.6, 0.5, 0.36])
WOOD = np.array([0.2, 0.135, 0.085])
WOOD_BLEACHED = np.array([0.36, 0.3, 0.23])
WALL = 0.45  # thickness of a mud wall, in meters


def blob(coll, rng, center, radius, squash=(1, 1, 1)):
    """An irregular lump, for breaking pieces off walls."""
    lump = ball(coll, 'cutter', radius, center, detail=3, squash=squash)
    apply(lump)
    return roughen(lump, radius * 0.35, 0.9 / radius, seed=rng.uniform(0, 50), octaves=2)


def timber(coll, name, a, b, radius, rng, bleached=0.5):
    """A rough pole of palm or tamarisk wood: never quite straight, grey where the sun got to it."""
    pole = rod(coll, name, a, b, radius, radius * rng.uniform(0.75, 0.95), sides=8)
    apply(pole)
    # Cut along its length, so it can bend.
    bm = bmesh.new()
    bm.from_mesh(pole.data)
    length = (Vector(b) - Vector(a)).length
    bmesh.ops.subdivide_edges(bm, edges=[e for e in bm.edges if e.calc_length() > 0.6 * length], cuts=max(int(length / 0.5), 1))
    bm.to_mesh(pole.data)
    bm.free()
    roughen(pole, radius * 0.25, 2.5, seed=rng.uniform(0, 50), octaves=2)
    co = positions(pole.data)
    grain = 1 + 0.18 * fbm(co * np.array([9.0, 9.0, 1.2]), 3.0, octaves=2, seed=rng.uniform(0, 50))
    color = mix(WOOD, WOOD_BLEACHED, np.clip(bleached + 0.4 * fbm(co, 1.5, octaves=2), 0, 1)) * grain[:, None]
    paint(pole, color, rough=0.85)
    common.shade(pole, 60)
    return pole


def plank(coll, name, size, location, rotation, rng):
    board = box(coll, name, size, location, rotation)
    modifier(board, 'BEVEL', width=0.008, segments=1)
    apply(board)
    co = positions(board.data)
    color = mix(WOOD, WOOD_BLEACHED, np.clip(0.55 + 0.5 * fbm(co, 2.0, octaves=2, seed=rng.uniform(0, 50)), 0, 1))
    paint(board, color, rough=0.85)
    common.shade(board, 40)
    return board


def door(coll, hinge, swing, rng, width=1.0, height=1.9):
    """A door of rough planks on its hinge post, left open at an angle `swing` (radians)."""
    turn = Matrix.Translation(hinge) @ Matrix.Rotation(swing, 4, 'Z')
    boards = 4
    for i in range(boards):
        w = width / boards
        tall = height - rng.uniform(0, 0.08)
        board = plank(coll, 'door.plank', (w - 0.012, 0.035, tall), (0, 0, 0), (0, 0, 0), rng)
        board.matrix_world = turn @ Matrix.Translation(((i + 0.5) * w, 0, tall / 2 + 0.04))
    for z in (0.35, height - 0.35):
        batten = plank(coll, 'door.batten', (width - 0.06, 0.03, 0.11), (0, 0, 0), (0, 0, 0), rng)
        batten.matrix_world = turn @ Matrix.Translation((width / 2, 0.033, z))


def drift(coll, name, center, size, seed):
    """Sand the wind has piled against something."""
    mound = ball(coll, name, 1.0, center, detail=4, squash=size)
    apply(mound)
    roughen(mound, 0.12 * min(size[0], size[1]), 0.5, seed=seed, octaves=2)
    # Only what is above the ground is kept.
    bm = bmesh.new()
    bm.from_mesh(mound.data)
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if v.co.z < -0.02], context='VERTS')
    bm.to_mesh(mound.data)
    bm.free()
    co = positions(mound.data)
    paint(mound, common.SAND[None, :] * (1 + 0.05 * fbm(co, 2.0, seed=seed))[:, None], rough=0.95)
    common.shade(mound, 180)
    mound['collide'] = False
    return mound


def rubble(coll, rng, center, spread, count, size=0.28):
    """Fallen lumps of mud brick."""
    for _ in range(count):
        angle, away = rng.uniform(0, math.tau), spread * math.sqrt(rng.random())
        s = size * rng.uniform(0.5, 1.4)
        lump = box(coll, 'rubble', (s * rng.uniform(0.8, 1.6), s, s * rng.uniform(0.5, 0.9)),
                   (center[0] + math.cos(angle) * away, center[1] + math.sin(angle) * away, s * 0.25),
                   (rng.uniform(-0.4, 0.4), rng.uniform(-0.4, 0.4), rng.uniform(0, 3)))
        modifier(lump, 'SUBSURF', levels=2, render_levels=2)
        apply(lump)
        roughen(lump, s * 0.12, 3.0, seed=rng.uniform(0, 50))
        thin(lump, 0.35)
        weathered(lump, ADOBE * rng.uniform(0.85, 1.1), seed=rng.uniform(0, 50), base=0.8)
        common.shade(lump, 180)
        lump['collide'] = False


def shell(coll, name, width, depth, height, rng, stairs=False, annex=None):
    """The mud of a house, before anything is cut out of it: four walls that lean in a
    little, a flat roof behind a parapet with stepped corners, and whatever is built against it."""
    top = height + 0.55  # the parapet stands above the roof
    parts = [
        box(coll, 'wall', (width, WALL, top), (0, depth / 2 - WALL / 2, top / 2)),
        box(coll, 'wall', (width, WALL, top), (0, -depth / 2 + WALL / 2, top / 2)),
        box(coll, 'wall', (WALL, depth, top), (width / 2 - WALL / 2, 0, top / 2)),
        box(coll, 'wall', (WALL, depth, top), (-width / 2 + WALL / 2, 0, top / 2)),
        box(coll, 'roof', (width - WALL, depth - WALL, 0.3), (0, 0, height)),
    ]
    for sx in (-1, 1):
        for sy in (-1, 1):
            x, y = sx * (width / 2 - 0.3), sy * (depth / 2 - 0.3)
            parts.append(box(coll, 'merlon', (0.6, 0.6, 0.35), (x, y, top + 0.17)))
            parts.append(box(coll, 'merlon', (0.34, 0.34, 0.3), (x, y, top + 0.48)))
    # A bench of mud by the door.
    parts.append(box(coll, 'bench', (1.7, 0.5, 0.42), (width / 4 + 0.6, -depth / 2 - 0.25, 0.21)))
    if stairs:
        # Solid steps up the side wall to the roof.
        steps = int(height / 0.22)
        for i in range(steps):
            rise = (i + 1) * height / steps
            parts.append(box(coll, 'step', (0.95, 0.34, rise), (-width / 2 - 0.47, depth / 2 - 0.4 - (steps - 1 - i) * 0.34, rise / 2)))
    if annex:
        w, d, h = annex
        cx, cy = width / 2 + w / 2 - WALL, depth / 2 - d / 2
        parts += [
            box(coll, 'wall', (w, WALL, h + 0.4), (cx, cy + d / 2 - WALL / 2, (h + 0.4) / 2)),
            box(coll, 'wall', (w, WALL, h + 0.4), (cx, cy - d / 2 + WALL / 2, (h + 0.4) / 2)),
            box(coll, 'wall', (WALL, d, h + 0.4), (cx + w / 2 - WALL / 2, cy, (h + 0.4) / 2)),
            box(coll, 'roof', (w - WALL, d - WALL, 0.28), (cx, cy, h)),
        ]
    body = join(parts, name)
    return fuse(body, 0.07)


def openings(coll, width, depth, height, rng, door_at, annex=None):
    """What is cut out of a house: the doorway, a few small windows and, under the roof,
    rows of the triangular vents of the mud houses of Arabia."""
    cutters = [box(coll, 'cutter', (1.05, WALL * 3, 2.0), (door_at, -depth / 2, 1.0))]
    for sx in (-1, 1):
        cutters.append(box(coll, 'cutter', (WALL * 3, 0.5, 0.65), (sx * width / 2, rng.uniform(-0.25, 0.25) * depth, 1.75)))
    cutters.append(box(coll, 'cutter', (0.5, WALL * 3, 0.65), (-width / 4, depth / 2, 1.8)))

    def vents(count, along, at):
        for i in range(count):
            bm = bmesh.new()
            bmesh.ops.create_cone(bm, cap_ends=True, segments=3, radius1=0.19, radius2=0.19, depth=WALL * 3)
            prism = add(coll, 'cutter', bm)
            offset = (i - (count - 1) / 2) * 0.48
            # The prism lies through the wall with one corner up.
            if along == 'x':
                prism.rotation_euler = (math.radians(90), math.radians(90), 0)
                prism.location = (at[0] + offset, at[1], at[2])
            else:
                prism.rotation_euler = (math.radians(90), math.radians(90), math.radians(90))
                prism.location = (at[0], at[1] + offset, at[2])
            cutters.append(prism)

    vents(5, 'x', (-width / 4 - 0.3, -depth / 2, height - 0.55))
    vents(4, 'y', (width / 2, 0, height - 0.55))
    vents(4, 'y', (-width / 2, depth / 6, height - 0.55))
    if annex:
        w, d, h = annex
        cutters.append(box(coll, 'cutter', (1.0, WALL * 3, 1.85), (width / 2 + w / 2 - WALL, depth / 2 - d, 0.92)))
        cutters.append(box(coll, 'cutter', (WALL * 3, 0.45, 0.55), (width / 2 + w - WALL, depth / 2 - d / 2, 1.5)))
    return join(cutters, 'cutter')


def house(name, width, depth, height, seed, ruin=0, stairs=False, annex=None):
    """One house. `ruin` counts the bites time has taken out of it: 0 leaves it whole,
    with its roof; more of them open the walls and bring the roof down."""
    rng = random.Random(seed)
    coll = collection(name)
    door_at = width / 4 - 1.0
    body = shell(coll, name + '.mud', width, depth, height, rng, stairs, annex)
    cut(body, openings(coll, width, depth, height, rng, door_at, annex))
    top = height + 0.55
    fallen = []
    for i in range(ruin):
        # Walls fail from the top, at the corners first.
        angle = rng.uniform(0, math.tau)
        x, y = math.cos(angle) * width * 0.5, math.sin(angle) * depth * 0.5
        radius = rng.uniform(1.4, 2.4)
        cut(body, blob(coll, rng, (x, y, top + rng.uniform(-0.6, 0.5)), radius, squash=(1, 1, rng.uniform(0.9, 1.6))))
        fallen.append((x * 1.25, y * 1.25))
    if ruin >= 3:
        # The roof went with them: what is left of it hangs on along one wall.
        cut(body, box(coll, 'cutter', (width - WALL * 2 - 1.2, depth - WALL * 2 - 0.2, 1.2), (0.6, 0, height)))
    fuse(body, 0.055)
    # Mud walls lean in, sag and wear: nothing is straight, no edge is sharp.
    move(body, lambda co: co * np.stack([1 - 0.035 * co[:, 2] / top, 1 - 0.035 * co[:, 2] / top, np.ones(len(co))], axis=1))
    roughen(body, 0.07, 0.45, seed=seed)
    roughen(body, 0.025, 2.2, seed=seed + 9)
    thin(body, 0.085)
    weathered(body, ADOBE * rng.uniform(0.92, 1.08), seed=seed)
    common.shade(body, 55)

    # Roof beams: their ends stick out of the front and back walls, just under the roof.
    # Where a wall is gone the beam has come down with it, or lies with one end on the ground.
    mud = BVHTree.FromObject(body, bpy.context.evaluated_depsgraph_get())
    held = lambda x, y: mud.find_nearest(Vector((x, y, height - 0.2)))[3] < 0.2
    count = int((width - 1.0) / 0.75)
    for i in range(count):
        x = -width / 2 + 0.6 + i * (width - 1.2) / max(count - 1, 1)
        reach = depth / 2 + rng.uniform(0.2, 0.45)
        front, back = held(x, -depth / 2 + WALL / 2), held(x, depth / 2 - WALL / 2)
        roofless = ruin >= 3 and abs(x - 0.6) < (width - WALL * 2 - 1.2) / 2
        if front and back and not roofless:
            timber(coll, 'beam', (x, -reach, height - 0.2), (x + rng.uniform(-0.05, 0.05), reach, height - 0.2 + rng.uniform(-0.03, 0.03)), 0.07, rng)
        elif (front or back) and rng.random() < 0.6:
            side = 1 if back else -1
            timber(coll, 'beam', (x, side * reach, height - 0.2), (x + rng.uniform(-0.4, 0.4), side * (depth / 2 - 1.6 - rng.uniform(0, 1.5)), 0.12), 0.07, rng)
    # Lintel over the doorway, and the door itself: ajar, or long gone.
    timber(coll, 'lintel', (door_at - 0.8, -depth / 2 + 0.2, 2.06), (door_at + 0.8, -depth / 2 + 0.2, 2.06), 0.075, rng, bleached=0.3)
    if ruin < 2:
        door(coll, (door_at - 0.5, -depth / 2 + 0.1, 0), math.radians(rng.uniform(-115, -50)), rng)
    elif ruin == 2:
        # Off its hinges, lying where it fell.
        plank(coll, 'door.fallen', (0.95, 1.85, 0.04), (door_at + 0.3, -depth / 2 - 1.4, 0.05), (0.05, 0.03, rng.uniform(-0.5, 0.5)), rng)
    for x, y in fallen:
        rubble(coll, rng, (x, y), 1.3, 7)
    # The wind piles sand against one side.
    drift(coll, 'drift', (width / 2 + 0.2, 0.4, -0.05), (2.0, depth * 0.5, 0.5), seed)
    drift(coll, 'drift', (-width / 4, depth / 2 + 0.3, -0.05), (width * 0.38, 1.6, 0.38), seed + 1)
    return coll


def wall(name, length, height, seed, arch=False):
    """A stretch of the wall that closed the village: broken at the ends and along the top,
    with a gateway through it if `arch`."""
    rng = random.Random(seed)
    coll = collection(name)
    parts = [box(coll, 'wall', (length, WALL * 1.15, height), (0, 0, height / 2))]
    if arch:
        # The gate stands taller than the wall, between two buttresses.
        parts.append(box(coll, 'gate', (3.6, WALL * 1.5, height + 0.9), (0, 0, (height + 0.9) / 2)))
        for sx in (-1, 1):
            parts.append(box(coll, 'buttress', (0.7, 1.1, height + 1.2), (sx * 1.75, 0, (height + 1.2) / 2)))
            parts.append(box(coll, 'merlon', (0.42, 0.42, 0.4), (sx * 1.75, 0, height + 1.4)))
    else:
        parts.append(box(coll, 'buttress', (0.6, 1.0, height * 0.7), (rng.uniform(-0.2, 0.2) * length, 0.3, height * 0.35)))
    body = fuse(join(parts, name + '.mud'), 0.07)
    if arch:
        opening = [box(coll, 'cutter', (1.9, 3, 2.1), (0, 0, 1.05))]
        bm = bmesh.new()
        bmesh.ops.create_cone(bm, cap_ends=True, segments=24, radius1=0.95, radius2=0.95, depth=3)
        round_top = add(coll, 'cutter', bm)
        round_top.rotation_euler = (math.radians(90), 0, 0)
        round_top.location = (0, 0, 2.1)
        opening.append(round_top)
        for cutter in opening:  # one at a time: they overlap, and a cutter must be a clean solid
            cut(body, cutter)
    for sx in (-1, 1):
        cut(body, blob(coll, rng, (sx * length / 2, 0, height * rng.uniform(0.75, 1.1)), rng.uniform(1.3, 2.0), squash=(1, 1.2, 1.3)))
    for _ in range(2):
        x = rng.uniform(-0.35, 0.35) * length
        if arch and abs(x) < 2.6:
            x = math.copysign(2.6 + rng.uniform(0, 1), x)
        cut(body, blob(coll, rng, (x, 0, height + rng.uniform(0.1, 0.5)), rng.uniform(0.8, 1.3)))
    fuse(body, 0.055)
    roughen(body, 0.07, 0.45, seed=seed)
    roughen(body, 0.025, 2.2, seed=seed + 9)
    thin(body, 0.1)
    weathered(body, ADOBE * rng.uniform(0.9, 1.05), seed=seed)
    common.shade(body, 55)
    if arch:
        timber(coll, 'lintel', (-1.6, 0, height + 0.55), (1.6, 0, height + 0.55), 0.07, rng)
    for sx in (-1, 1):
        rubble(coll, rng, (sx * (length / 2 + 0.3), 0), 1.2, 6)
    drift(coll, 'drift', (length * 0.15, 0.5, -0.05), (length * 0.3, 1.5, 0.4), seed)
    return coll


def shrine(name, seed):
    """A small domed tomb at the edge of the village: once whitewashed, now flaking."""
    rng = random.Random(seed)
    coll = collection(name)
    side, height = 4.2, 2.9
    parts = [
        box(coll, 'wall', (side, WALL, height), (0, side / 2 - WALL / 2, height / 2)),
        box(coll, 'wall', (side, WALL, height), (0, -side / 2 + WALL / 2, height / 2)),
        box(coll, 'wall', (WALL, side, height), (side / 2 - WALL / 2, 0, height / 2)),
        box(coll, 'wall', (WALL, side, height), (-side / 2 + WALL / 2, 0, height / 2)),
        box(coll, 'roof', (side, side, 0.35), (0, 0, height)),
        ball(coll, 'dome', 1.75, (0, 0, height + 0.1), detail=4, squash=(1, 1, 1.05)),
        ball(coll, 'finial', 0.16, (0, 0, height + 2.05), detail=2, squash=(1, 1, 1.6)),
    ]
    for sx in (-1, 1):
        for sy in (-1, 1):
            parts.append(box(coll, 'merlon', (0.5, 0.5, 0.5), (sx * (side / 2 - 0.25), sy * (side / 2 - 0.25), height + 0.4)))
    body = fuse(join(parts, name + '.mud'), 0.07)
    opening = [box(coll, 'cutter', (0.95, 3, 1.5), (0, -side / 2, 0.75))]
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, segments=20, radius1=0.475, radius2=0.475, depth=3)
    round_top = add(coll, 'cutter', bm)
    round_top.rotation_euler = (math.radians(90), 0, 0)
    round_top.location = (0, -side / 2, 1.5)
    opening.append(round_top)
    for sx in (-1, 1):
        opening.append(box(coll, 'cutter', (3, 0.3, 0.5), (sx * side / 2, 0, 1.9)))
    for cutter in opening:
        cut(body, cutter)
    cut(body, blob(coll, rng, (side / 2, side / 2, height + 0.3), 1.0))
    fuse(body, 0.055)
    roughen(body, 0.05, 0.5, seed=seed)
    roughen(body, 0.02, 2.4, seed=seed + 9)
    thin(body, 0.1)
    weathered(body, ADOBE, seed=seed)
    # Whitewash: it lasts on the dome and high on the walls, and has flaked off in patches.
    mesh = body.data
    co = positions(mesh)
    kept = smoothstep(-0.25, 0.2, fbm(co, 0.9, seed=seed + 4)) * smoothstep(0.3, 1.6, co[:, 2])
    common.set_color(mesh, mix(common.get_color(mesh), PLASTER, 0.8 * kept))
    common.shade(body, 55)
    drift(coll, 'drift', (-side / 2 - 0.2, 0.3, -0.05), (1.6, side * 0.5, 0.45), seed)
    return coll


def well(name, seed):
    """The village well: a ring of field stones, two posts and a beam for the rope, long dry."""
    rng = random.Random(seed)
    coll = collection(name)
    radius, around = 1.15, 13
    blocks = []
    for course in range(3):
        for i in range(around):
            angle = (i + 0.5 * (course % 2)) / around * math.tau
            size = (0.34 * rng.uniform(0.85, 1.1), 0.5 * rng.uniform(0.85, 1.12), 0.24)
            matrix = (Matrix.Rotation(angle, 4, 'Z') @ Matrix.Translation((radius, 0, 0.12 + course * 0.245))
                      @ Matrix.Rotation(rng.uniform(-0.08, 0.08), 4, 'Z') @ Matrix.Rotation(rng.uniform(-0.05, 0.05), 4, 'X'))
            blocks.append((size, matrix))
    common.masonry(coll, 'well.stones', blocks, np.array([0.42, 0.35, 0.27]), seed=seed)
    # The shaft: dark all the way down.
    shaft = common.lathe(coll, 'well.shaft', [(radius - 0.15, 0.72), (radius - 0.2, -1.6), (0.0, -1.6)], segments=around * 2)
    paint(shaft, np.array([0.05, 0.04, 0.03]), rough=1.0)
    common.shade(shaft, 180)
    shaft['collide'] = False
    for sy in (-1, 1):
        timber(coll, 'post', (0, sy * (radius + 0.25), 0), (0.05 * sy, sy * (radius + 0.12), 2.1), 0.065, rng)
    timber(coll, 'beam', (0, -radius - 0.5, 2.02), (0.03, radius + 0.5, 2.06), 0.06, rng)
    rope = rod(coll, 'rope', (0.02, 0.1, 2.0), (0.06, 0.16, 0.95), 0.012, sides=6)
    paint(rope, np.array([0.47, 0.41, 0.3]), rough=0.9)
    rope['collide'] = False
    bucket = common.lathe(coll, 'bucket', [(0.0, 0.62), (0.13, 0.62), (0.17, 0.95), (0.15, 0.95), (0.115, 0.65), (0.0, 0.65)], segments=14)
    bucket.location = (0.06, 0.16, 0.0)
    apply(bucket)
    paint(bucket, WOOD_BLEACHED * 0.8, rough=0.8, vary=0.2, vary_scale=8.0)
    common.shade(bucket, 50)
    bucket['collide'] = False
    return coll


def jars(name, seed):
    """Storage jars left behind: two standing, one on its side, one in pieces."""
    rng = random.Random(seed)
    coll = collection(name)
    clay = np.array([0.5, 0.29, 0.17])
    profile = [(0.0, 0.0), (0.16, 0.0), (0.27, 0.16), (0.31, 0.38), (0.28, 0.6), (0.19, 0.76), (0.13, 0.82), (0.15, 0.9), (0.165, 0.92), (0.14, 0.9), (0.11, 0.82), (0.17, 0.74), (0.25, 0.59), (0.28, 0.38), (0.24, 0.17), (0.14, 0.03), (0.0, 0.03)]
    spots = [((0, 0, 0), (0, 0, 0), 1.0, False), ((0.75, 0.25, 0), (0, 0, 1.0), 0.78, False), ((0.2, -0.85, 0.27), (math.radians(96), 0, 0.6), 0.9, False), ((-0.8, -0.2, 0), (0, 0, 2.0), 1.05, True)]
    for location, rotation, scale, broken in spots:
        jar = common.lathe(coll, 'jar', [(r * scale, z * scale) for r, z in profile], segments=20)
        jar.location, jar.rotation_euler = location, rotation
        apply(jar)
        if broken:
            # Only the base is left, with a ragged rim.
            bm = bmesh.new()
            bm.from_mesh(jar.data)
            bmesh.ops.delete(bm, geom=[v for v in bm.verts if v.co.z > 0.33 + 0.12 * math.sin(math.atan2(v.co.y - location[1], v.co.x - location[0]) * 3)], context='VERTS')
            bm.to_mesh(jar.data)
            bm.free()
        weathered(jar, clay * rng.uniform(0.85, 1.1), seed=rng.uniform(0, 50), rough=0.75, base=0.4, dust=0.35)
        common.shade(jar, 50)
        jar['collide'] = False
    return coll


MODELS = {
    'house_a': lambda: house('house_a', 6.2, 4.6, 3.1, seed=11),
    'house_b': lambda: house('house_b', 7.4, 5.2, 3.5, seed=23, ruin=1, stairs=True, annex=(3.6, 3.4, 2.5)),
    'house_ruin': lambda: house('house_ruin', 6.6, 5.0, 3.2, seed=37, ruin=4),
    'wall': lambda: wall('wall', 9.0, 2.5, seed=41),
    'gate': lambda: wall('gate', 9.0, 2.7, seed=43, arch=True),
    'shrine': lambda: shrine('shrine', seed=51),
    'well': lambda: well('well', seed=61),
    'jars': lambda: jars('jars', seed=71),
}
OCCLUSION = {'well': 1.0, 'jars': 0.5}


def export(name):
    return common.export(MODELS[name](), name, occlusion=OCCLUSION.get(name, 2.2))
