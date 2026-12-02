"""What stands in the desert besides the village: the ancient stone tower, the tents of the
abandoned camp, the date palms, grass and reeds of the oasis, boulders and the sandstone
outcrop with its cave. Every model stands on the ground at its origin.
"""
import math
import random

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector

import common
from common import add, apply, ball, box, collection, cut, fbm, fuse, join, mix, modifier, move, paint, positions, rod, roughen, smoothstep, thin, weathered
from village import drift, timber

STONE = np.array([0.43, 0.36, 0.27])
SANDSTONE = np.array([0.5, 0.36, 0.23])
GOAT_HAIR = np.array([0.1, 0.085, 0.075])
STRIPE = np.array([0.46, 0.4, 0.31])
ROPE = np.array([0.47, 0.41, 0.3])
TRUNK = np.array([0.24, 0.185, 0.135])
FROND = np.array([0.15, 0.27, 0.07])
FROND_DRY = np.array([0.4, 0.31, 0.16])


# --- tower ----------------------------------------------------------------------------

def tower(name, seed):
    """A round watchtower of cut stone, laid course by course: a doorway, a few slits, and
    the top fallen in on one side, its blocks lying where they landed."""
    rng = random.Random(seed)
    coll = collection(name)
    courses, around, rise = 30, 22, 0.5
    base, crown = 3.5, 2.95
    breach = rng.uniform(0.6, 2.4)  # the side that fell, as an angle
    slits = {(9, 5), (10, 5), (9, 16), (10, 16), (18, 2), (19, 2), (18, 11), (19, 11)}

    def top(angle):
        """How high the wall still stands in a direction, in courses."""
        facing = max(math.cos(angle - breach), 0.0)
        return courses - 13 * facing ** 1.6 - 1.5 * (0.5 + 0.5 * math.sin(angle * 5 + seed))

    blocks, fallen = [], []
    for course in range(courses):
        radius = base + (crown - base) * course / courses
        for i in range(around):
            angle = (i + 0.5 * (course % 2)) / around * math.tau
            if course >= top(angle):
                continue
            in_door = course < 4 and min(angle, math.tau - angle) < 1.02 * math.tau / around
            if in_door or (course, i) in slits or (course > 2 and rng.random() < 0.02):
                continue
            size = (0.62, math.tau * radius / around * rng.uniform(0.94, 0.995), rise * rng.uniform(0.95, 0.99))
            matrix = (Matrix.Rotation(angle, 4, 'Z') @ Matrix.Translation((radius + rng.uniform(-0.035, 0.035), 0, (course + 0.5) * rise))
                      @ Matrix.Rotation(rng.uniform(-0.025, 0.025), 4, 'Z') @ Matrix.Rotation(rng.uniform(-0.02, 0.02), 4, 'Y'))
            blocks.append((size, matrix))
    # The lintel: one long stone over the doorway.
    blocks.append(((0.7, 2.3, 0.5), Matrix.Translation((base - 0.2, 0, 4.25 * rise + 0.1))))
    # What fell lies on the breached side, some of it inside.
    for _ in range(30):
        angle = breach + rng.uniform(-0.9, 0.9)
        away = rng.choice([rng.uniform(4.3, 8.5), rng.uniform(0.3, 2.4)])
        size = (0.6 * rng.uniform(0.7, 1), 0.9 * rng.uniform(0.6, 1), 0.48)
        fallen.append((size, Matrix.Translation((math.cos(angle) * away, math.sin(angle) * away, 0.16 + 0.1 * rng.random()))
                       @ Matrix.Rotation(rng.uniform(0, 3), 4, 'Z') @ Matrix.Rotation(rng.uniform(-0.5, 0.5), 4, 'X') @ Matrix.Rotation(rng.uniform(-0.4, 0.4), 4, 'Y')))
    stones = common.masonry(coll, name + '.stones', blocks, STONE, seed=seed, bevel=0.04, segments=1)
    common.shade(stones, 180)  # the worn edge of a stone is round, and one normal per corner keeps the tower light
    common.masonry(coll, name + '.fallen', fallen, STONE * 0.95, seed=seed + 1, bevel=0.04, segments=1)

    # Behind the facing stones: the dark fill of rubble and mortar, seen through every gap.
    turn, levels = around * 2, courses * 2
    bm = bmesh.new()
    grid = {}
    for k in range(levels + 1):
        z = k * rise / 2
        radius = base + (crown - base) * z / (courses * rise) - 0.34
        for j in range(turn):
            angle = j / turn * math.tau
            grid[k, j] = bm.verts.new((radius * math.cos(angle), radius * math.sin(angle), z))
    for k in range(levels):
        for j in range(turn):
            angle = (j + 0.5) / turn * math.tau
            if (k + 1) * rise / 2 > (top(angle) - 0.4) * rise or (k < 8 and min(angle, math.tau - angle) < 1.0 * math.tau / around):
                continue
            bm.faces.new((grid[k, j], grid[k, (j + 1) % turn], grid[k + 1, (j + 1) % turn], grid[k + 1, j]))
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context='VERTS')
    core = add(coll, name + '.core', bm)
    weathered(core, STONE * 0.5, seed=seed + 2, base=0.3, dust=0.2)
    common.shade(core, 180)
    drift(coll, 'drift', (math.cos(breach + 2.4) * (base + 0.6), math.sin(breach + 2.4) * (base + 0.6), -0.05), (2.6, 2.6, 0.55), seed)
    return coll


# --- camp -----------------------------------------------------------------------------

def tent(name, length, depth, standing, seed):
    """A long, low Bedouin tent ("beit al-sha'ar") of woven goat hair: a row of center poles,
    lower ones at the open front and along the back wall, ropes pegged out on every side.
    The cloth is hung on its poles and ropes and left to settle under its own weight.
    `standing` below 1 lets poles lean and the roof come down, as years without anyone do."""
    rng = random.Random(seed)
    coll = collection(name)
    cell = 0.16
    nu, nv = int(length / cell), int((depth + 1.2) / cell)
    bays = max(int(length / 2.6), 2)
    slump = lambda x: standing + (1 - standing) * 0.5 * (1 + math.sin(x * 1.3 + seed))

    def pole_height(row):
        return (2.35, 1.7, 1.25)[row]  # ridge, front, back

    rows = (0.05 * depth, -depth / 2, depth / 2)  # y of the ridge, the open front, the back
    poles = []
    for row, y in enumerate(rows):
        for b in range(bays + 1):
            x = (b / bays - 0.5) * (length - 0.8)
            poles.append((x, y, pole_height(row) * slump(x) * rng.uniform(0.96, 1.02)))

    def rest(x, y):
        """Height of the cloth before it settles: straight between the rows of poles."""
        if y < rows[0]:
            t = (y - rows[1]) / (rows[0] - rows[1])
            h = pole_height(1) + (pole_height(0) - pole_height(1)) * max(t, 0)
            if t < 0:
                h = pole_height(1) + t * 0.5  # the front valance hangs a little
        else:
            t = (y - rows[0]) / (rows[2] - rows[0])
            h = pole_height(0) + (pole_height(2) - pole_height(0)) * min(t, 1)
            if t > 1:
                h = pole_height(2) - (t - 1) * (rows[2] - rows[0]) * 2.2  # the back wall goes down to the sand
        ends = 1 - float(smoothstep(length / 2 - 0.5, length / 2 + 0.9, abs(x)))
        return max(h * slump(x) * ends, 0.03)

    bm = bmesh.new()
    grid = [[bm.verts.new(((i / nu - 0.5) * (length + 1.8), -depth / 2 - 0.45 + j / nv * (depth + 1.05), 0)) for j in range(nv + 1)] for i in range(nu + 1)]
    for i in range(nu + 1):
        for j in range(nv + 1):
            v = grid[i][j]
            v.co.z = rest(v.co.x, v.co.y)
    for i in range(nu):
        for j in range(nv):
            bm.faces.new((grid[i][j], grid[i + 1][j], grid[i + 1][j + 1], grid[i][j + 1]))
    cloth = add(coll, name + '.cloth', bm)

    # Pinned where a pole holds it up and where it meets the ground; the rest hangs free.
    co = positions(cloth.data)
    pinned = np.zeros(len(co), dtype=np.float32)
    for x, y, h in poles:
        near = np.hypot(co[:, 0] - x, co[:, 1] - y)
        pinned[near < cell * 1.1] = 1
        co[near < cell * 1.1, 2] = h
    pinned[co[:, 2] < 0.08] = 1
    cloth.data.vertices.foreach_set('co', co.ravel())
    group = cloth.vertex_groups.new(name='pin')
    for index in np.nonzero(pinned)[0]:
        group.add([int(index)], 1.0, 'REPLACE')
    sim = cloth.modifiers.new('Cloth', 'CLOTH')
    sim.settings.vertex_group_mass = 'pin'
    sim.settings.quality = 6
    sim.settings.mass = 0.4
    sim.settings.tension_stiffness = 12
    sim.settings.compression_stiffness = 12
    sim.settings.shear_stiffness = 4
    sim.settings.bending_stiffness = 0.6
    sim.collision_settings.use_collision = False
    scene = bpy.context.scene
    for frame in range(1, 40):
        scene.frame_set(frame)
    apply(cloth)
    scene.frame_set(1)
    move(cloth, lambda p: np.stack([p[:, 0], p[:, 1], np.maximum(p[:, 2], 0.02)], axis=1))

    # Woven strips sewn side by side: dark goat hair with pale bands, under years of dust.
    co = positions(cloth.data)
    across = (co[:, 1] + depth / 2 + 0.45) / (depth + 1.05)
    band = np.clip(np.cos(across * math.tau * 4.5) * 6 - 4.6, 0, 1)
    weave = 1 + 0.12 * fbm(co * np.array([1.0, 9.0, 1.0]), 2.0, octaves=2, seed=seed)
    color = mix(GOAT_HAIR, STRIPE, band) * weave[:, None]
    dust = np.clip(0.28 + 0.25 * fbm(co, 0.7, seed=seed + 1), 0, 0.7) * smoothstep(0.2, 0.9, common.vertex_normals(cloth.data)[:, 2])
    color = mix(color, common.SAND, dust)
    # The wind moves the spans between the poles, not what is held or lies on the sand.
    hold = np.min([np.hypot(co[:, 0] - x, co[:, 1] - y) for x, y, _ in poles], axis=0)
    sway = np.clip(hold / 1.3, 0, 1) * smoothstep(0.1, 0.6, co[:, 2]) * 0.6
    paint(cloth, color, rough=0.95, sway=sway)
    common.shade(cloth, 180)
    cloth['collide'] = True

    for x, y, h in poles:
        lean = (1 - standing) * rng.uniform(-0.5, 0.5)
        timber(coll, 'pole', (x + lean, y + lean * 0.5, 0), (x, y, h + 0.04), 0.045, rng)
    # Guy ropes from the edge poles to pegs in the sand.
    for x, y, h in poles:
        out = Vector((0, -1 if y < 0 else 1, 0)) if abs(y) > depth / 4 else None
        if abs(x) > length / 2 - 0.6:
            out = Vector((math.copysign(1, x), 0, 0)) if out is None else (out + Vector((math.copysign(1, x), 0, 0))).normalized()
        if out is None:
            continue
        peg = Vector((x, y, 0)) + out * rng.uniform(2.0, 2.7)
        rope = rod(coll, 'rope', (x, y, h), (peg.x, peg.y, 0.12), 0.012, sides=5)
        paint(rope, ROPE, rough=0.9)
        rope['collide'] = False
        stake = timber(coll, 'peg', (peg.x + out.x * 0.1, peg.y + out.y * 0.1, -0.05), (peg.x - out.x * 0.05, peg.y - out.y * 0.05, 0.3), 0.025, rng)
        stake['collide'] = False
    drift(coll, 'drift', (0, depth / 2 + 0.5, -0.05), (length * 0.4, 1.3, 0.3), seed)
    return coll


def stones_ring(coll, name, radius, count, rng, size=0.3, courses=1, gap=None, color=STONE):
    """Field stones set in a circle, each its own shape. `gap`: (angle, width) left open."""
    for course in range(courses):
        for i in range(count):
            angle = (i + 0.5 * (course % 2) + rng.uniform(-0.15, 0.15)) / count * math.tau
            if gap and abs((angle - gap[0] + math.pi) % math.tau - math.pi) < gap[1] / 2:
                continue
            s = size * rng.uniform(0.75, 1.25)
            lump = ball(coll, name, 0.5, (math.cos(angle) * radius, math.sin(angle) * radius, s * (0.32 + 0.62 * course)), detail=2,
                        squash=(s * rng.uniform(0.9, 1.5), s * rng.uniform(0.9, 1.5), s * rng.uniform(0.65, 0.9)))
            lump.rotation_euler = (rng.uniform(-0.3, 0.3), rng.uniform(-0.3, 0.3), rng.uniform(0, 3))
            apply(lump)
            roughen(lump, s * 0.14, 2.6 / s, seed=rng.uniform(0, 50), octaves=2)
            weathered(lump, color * rng.uniform(0.8, 1.15), seed=rng.uniform(0, 50), rough=0.85, base=0.45)
            common.shade(lump, 180)


def firepit(name, seed):
    """Where the fire was: a ring of blackened stones, charred ends of wood, grey ash."""
    rng = random.Random(seed)
    coll = collection(name)
    stones_ring(coll, 'stone', 0.62, 9, rng, size=0.26, color=STONE * 0.6)
    ash = ball(coll, 'ash', 1.0, (0, 0, -0.04), detail=3, squash=(0.52, 0.52, 0.1))
    apply(ash)
    roughen(ash, 0.02, 6.0, seed=seed)
    paint(ash, np.array([0.2, 0.19, 0.18]), rough=1.0, vary=0.35, vary_scale=9.0)
    common.shade(ash, 180)
    for i in range(5):
        angle = i / 5 * math.tau + rng.uniform(-0.3, 0.3)
        log = timber(coll, 'log', (math.cos(angle) * 0.06, math.sin(angle) * 0.06, 0.1), (math.cos(angle) * 0.62, math.sin(angle) * 0.62, 0.05), 0.035, rng, bleached=0.0)
        paint(log, np.array([0.035, 0.03, 0.028]), rough=0.95, vary=0.4, vary_scale=12.0)
    for obj in coll.objects:
        obj['collide'] = False
    return coll


def pen(name, seed):
    """A fold for the goats: a dry-stone wall in a ring, low and half fallen, with a way in."""
    rng = random.Random(seed)
    coll = collection(name)
    stones_ring(coll, 'stone', 4.2, 46, rng, size=0.5, courses=2, gap=(rng.uniform(0, 6), 0.75))
    return coll


# --- oasis ----------------------------------------------------------------------------

def palm(name, height, lean, seed):
    """A date palm: a trunk rough with the stumps of old fronds, a crown of long feathered
    leaves that arch out and droop, dry ones hanging under it, and bunches of dates."""
    rng = random.Random(seed)
    coll = collection(name)
    # Trunk: never straight; wider at the foot; ringed by the boots of cut fronds.
    sides, step = 14, 0.11
    bend = rng.uniform(0, math.tau)
    spine = lambda t: Vector((math.cos(bend) * lean * height * t * t + 0.12 * math.sin(t * 5 + seed), math.sin(bend) * lean * height * t * t + 0.1 * math.cos(t * 4 + seed), height * t))
    bm = bmesh.new()
    rings = []
    count = int(height / step)
    for k in range(count + 1):
        t = k / count
        center = spine(t)
        girth = 0.2 + 0.13 * math.exp(-t * height / 0.9) + 0.035 * math.exp(-((1 - t) * height / 0.7) ** 2)
        boot = 0.06 * (1 - (k % 3) / 3)  # each ring of stumps flares out, then steps back in
        rings.append([bm.verts.new(center + Vector((math.cos(a), math.sin(a), 0)) * (girth + boot * (0.6 + 0.4 * math.cos(a * 7 + k * 2.4))))
                      for a in (j / sides * math.tau for j in range(sides))])
    for low, high in zip(rings, rings[1:]):
        for j in range(sides):
            bm.faces.new((low[j], low[(j + 1) % sides], high[(j + 1) % sides], high[j]))
    trunk = add(coll, name + '.trunk', bm)
    co = positions(trunk.data)
    bands = 0.72 + 0.28 * np.cos(co[:, 2] / (step * 3) * math.tau)
    color = TRUNK[None, :] * (bands * (1 + 0.12 * fbm(co, 4.0, octaves=2, seed=seed)))[:, None]
    color = mix(color, common.SAND, 0.5 * (1 - smoothstep(0.0, 0.7, co[:, 2])))
    paint(trunk, color, rough=0.9, sway=0.1 * (co[:, 2] / height) ** 2)
    common.shade(trunk, 50)

    top = spine(1.0)
    up = (spine(1.0) - spine(0.97)).normalized()
    fronds = rng.randint(20, 24)
    dead = 6
    bm = bmesh.new()
    colors, sways = [], []

    def leaf(index, total, dry):
        """One frond: a rib that arches out and down, feathered with leaflets on both sides."""
        age = index / total  # 0: the young spears in the middle, 1: the oldest, lowest
        around = index * 2.39996 + seed
        rise = math.radians(72 - 105 * age) if not dry else math.radians(-48 - 22 * rng.random())
        length = (3.0 + 1.0 * math.sin(age * math.pi)) * rng.uniform(0.9, 1.1) * (0.75 if dry else 1)
        out = Vector((math.cos(around), math.sin(around), 0))
        side = Vector((-out.y, out.x, 0))
        droop = (0.38 + 0.5 * age) * rng.uniform(0.85, 1.15) if not dry else 0.15
        steps = 9
        tone = mix(FROND, FROND_DRY, np.array(min(max(age - 0.7, 0) * 1.6 + rng.uniform(0, 0.12), 1.0) if not dry else rng.uniform(0.85, 1.0)))
        tone = tone * rng.uniform(0.85, 1.12)
        rib = []
        for s in range(steps + 1):
            u = s / steps
            # It leaves the crown at its angle, then gravity bends it over.
            p = top + up * 0.15 + (out * math.cos(rise) + Vector((0, 0, math.sin(rise)))) * (length * u) + Vector((0, 0, -droop * length * u * u))
            rib.append(p)
        pairs = 32 if not dry else 16
        for s in range(pairs):
            u = 0.14 + 0.86 * (s + 0.5) / pairs
            f = u * steps
            a, b = rib[int(f)], rib[min(int(f) + 1, steps)]
            at = a.lerp(b, f - int(f))
            along = (b - a).normalized()
            reach = (0.62 * math.sin(min(u * 1.25, 1) * math.pi * 0.62) + 0.14) * (0.7 if dry else 1)
            width = 0.058
            for sign in (-1, 1):
                across = (side * sign).cross(along).cross(along) * -1
                across.normalize()
                # Leaflets point out and forward, lifted in a shallow V, their tips hanging.
                direction = (across * 0.82 + along * 0.5 + Vector((0, 0, 0.22 - 0.5 * age - (0.4 if dry else 0)))).normalized()
                tip = at + direction * reach + Vector((0, 0, -0.12 * reach))
                quad = [at - along * width, at + along * width, tip + along * width * 0.25, tip - along * width * 0.25]
                verts = [bm.verts.new(q) for q in quad]
                bm.faces.new(verts)
                shade = rng.uniform(0.88, 1.1)
                colors.extend([tone * shade * 0.85, tone * shade * 0.85, tone * shade * 1.12, tone * shade * 1.12])
                sways.extend([0.3 + 0.55 * u] * 2 + [0.45 + 0.55 * u] * 2)
        # The rib itself: a thin three-sided bar.
        for s in range(steps):
            a, b = rib[s], rib[s + 1]
            along = (b - a).normalized()
            x = along.cross(Vector((0, 0, 1))).normalized()
            y = along.cross(x)
            ra, rb = 0.03 * (1 - s / steps) + 0.006, 0.03 * (1 - (s + 1) / steps) + 0.006
            ring_a = [bm.verts.new(a + (x * math.cos(k * 2.094) + y * math.sin(k * 2.094)) * ra) for k in range(3)]
            ring_b = [bm.verts.new(b + (x * math.cos(k * 2.094) + y * math.sin(k * 2.094)) * rb) for k in range(3)]
            for k in range(3):
                bm.faces.new((ring_a[k], ring_a[(k + 1) % 3], ring_b[(k + 1) % 3], ring_b[k]))
            colors.extend([tone * 0.9] * 6)
            sways.extend([0.25 + 0.6 * s / steps] * 3 + [0.25 + 0.6 * (s + 1) / steps] * 3)

    for index in range(fronds):
        leaf(index, fronds, dry=False)
    for index in range(dead):
        leaf(index * 3 + 1, dead * 3, dry=True)
    crown = add(coll, name + '.crown', bm)
    paint(crown, np.array(colors, dtype=np.float32), rough=0.6, sway=np.array(sways, dtype=np.float32))
    common.shade(crown, 30)
    crown['collide'] = False
    crown['occlude'] = False

    # Bunches of dates hanging under the crown.
    for i in range(rng.randint(2, 4)):
        around = rng.uniform(0, math.tau)
        hang = top + Vector((math.cos(around) * 0.42, math.sin(around) * 0.42, -0.25))
        stalk = rod(coll, 'stalk', top + Vector((0, 0, -0.05)), hang, 0.014, sides=4)
        paint(stalk, np.array([0.5, 0.36, 0.12]), rough=0.7, sway=0.25)
        bunch = ball(coll, 'dates', 0.5, hang + Vector((0, 0, -0.26)), detail=2, squash=(0.3, 0.3, 0.62))
        apply(bunch)
        roughen(bunch, 0.04, 14.0, seed=rng.uniform(0, 50), octaves=1)
        paint(bunch, np.array([0.42, 0.2, 0.06]), rough=0.55, sway=0.3, vary=0.35, vary_scale=22.0)
        common.shade(bunch, 180)
        for obj in (stalk, bunch):
            obj['collide'] = False
    return coll


def tuft(name, blades, tall, seed, reed=False):
    """A clump of grass, or of reeds with their plumes: thin bent blades from one root."""
    rng = random.Random(seed)
    coll = collection(name)
    bm = bmesh.new()
    colors, sways = [], []
    green = np.array([0.2, 0.3, 0.09]) if not reed else np.array([0.27, 0.31, 0.13])
    for _ in range(blades):
        around = rng.uniform(0, math.tau)
        away = rng.uniform(0, 0.16 if not reed else 0.3)
        root = Vector((math.cos(around) * away, math.sin(around) * away, -0.03))
        length = tall * rng.uniform(0.55, 1.0)
        lean = rng.uniform(0.05, 0.45 if not reed else 0.2)
        out = Vector((math.cos(around + rng.uniform(-1, 1)), math.sin(around + rng.uniform(-1, 1)), 0))
        side = Vector((-out.y, out.x, 0))
        width = (0.011 if not reed else 0.016) * rng.uniform(0.8, 1.3)
        tone = mix(green, FROND_DRY, np.array(rng.uniform(0, 0.55))) * rng.uniform(0.85, 1.15)
        previous = None
        steps = 3
        for s in range(steps + 1):
            u = s / steps
            p = root + Vector((0, 0, length * u)) + out * (lean * length * u * u)
            w = width * (1 - 0.85 * u)
            pair = [bm.verts.new(p - side * w), bm.verts.new(p + side * w)]
            colors.extend([tone * (0.7 + 0.45 * u)] * 2)
            sways.extend([0.7 * u * u] * 2)
            if previous:
                bm.faces.new((previous[0], previous[1], pair[1], pair[0]))
            previous = pair
        if reed and rng.random() < 0.6:
            # A plume at the tip.
            tip = root + Vector((0, 0, length)) + out * (lean * length)
            plume = [bm.verts.new(tip + Vector((0, 0, -0.02)) - side * 0.02), bm.verts.new(tip + Vector((0, 0, -0.02)) + side * 0.02),
                     bm.verts.new(tip + Vector((0, 0, 0.2)) + out * 0.05 + side * 0.006), bm.verts.new(tip + Vector((0, 0, 0.2)) + out * 0.05 - side * 0.006)]
            bm.faces.new(plume)
            colors.extend([np.array([0.5, 0.42, 0.27])] * 4)
            sways.extend([0.75] * 4)
    obj = add(coll, name, bm)
    paint(obj, np.array(colors, dtype=np.float32), rough=0.7, sway=np.array(sways, dtype=np.float32))
    common.shade(obj, 180)
    obj['collide'] = False
    return coll


# --- rock -----------------------------------------------------------------------------

def strata(obj, color, seed, layer=0.55):
    """Paints sandstone: beds of slightly different color laid one on another, darker in the
    hollows the wind has scoured, sand in every lap."""
    mesh = obj.data
    co = positions(mesh)
    normal = common.vertex_normals(mesh)
    bed = co[:, 2] / layer + 0.6 * fbm(co * np.array([0.08, 0.08, 0.5]), 1.0, octaves=2, seed=seed)
    tone = 1 + 0.16 * np.sin(bed * math.tau) + 0.08 * np.sin(bed * math.tau * 2.7 + 1) + 0.07 * fbm(co, 0.9, seed=seed + 1)
    colors = np.asarray(color, dtype=np.float32)[None, :] * tone[:, None]
    colors = mix(colors, common.SAND, np.clip(0.75 * smoothstep(0.6, 0.95, normal[:, 2]) + 0.5 * (1 - smoothstep(0.0, 0.5, co[:, 2])), 0, 0.9))
    paint(obj, colors, rough=0.88)
    common.shade(obj, 60)
    return obj


def bedded(obj, layer, depth):
    """Cuts ledges into rock: every bed weathers back a little further than the one under it."""
    def ledges(co):
        phase = (co[:, 2] / layer + 0.35 * np.sin(co[:, 0] * 0.21 + co[:, 1] * 0.17)) % 1.0
        pull = depth * (smoothstep(0.0, 0.18, phase) * (1 - smoothstep(0.72, 1.0, phase)) - 0.5)
        away = np.hypot(co[:, 0], co[:, 1])
        scale = 1 + pull / np.maximum(away, 1.0)
        return np.stack([co[:, 0] * scale, co[:, 1] * scale, co[:, 2]], axis=1)
    return move(obj, ledges)


def boulder(name, size, seed):
    rng = random.Random(seed)
    coll = collection(name)
    rock = ball(coll, name, 0.5, (0, 0, size[2] * 0.3), detail=5, squash=size)
    apply(rock)
    roughen(rock, 0.3 * min(size), 1.1 / max(size), seed=seed, octaves=4)
    bedded(rock, 0.28 * size[2], 0.05 * min(size))
    roughen(rock, 0.02 * min(size), 5.0 / max(size), seed=seed + 5, octaves=2)
    thin(rock, 0.14)
    strata(rock, SANDSTONE * rng.uniform(0.85, 1.05), seed, layer=0.28 * size[2])
    return coll


def cave(name, seed):
    """An outcrop of bedded sandstone the size of a house, with a cave worn into the side it
    faces: a mouth wide enough to walk in, a passage that narrows and ends in the dark."""
    rng = random.Random(seed)
    coll = collection(name)
    lumps = [ball(coll, 'lump', 1.0, (0, 0, 1.5), detail=4, squash=(13.0, 12.5, 8.5))]
    for _ in range(6):
        angle = rng.uniform(0, math.tau)
        away = rng.uniform(4, 9)
        s = rng.uniform(3.5, 6.5)
        lumps.append(ball(coll, 'lump', 1.0, (math.cos(angle) * away, math.sin(angle) * away, rng.uniform(0.5, 3.0)), detail=3, squash=(s * rng.uniform(0.9, 1.4), s, s * rng.uniform(0.7, 1.1))))
    rock = fuse(join(lumps, name + '.rock'), 0.3)
    roughen(rock, 1.3, 0.09, seed=seed, octaves=3)
    # The cave: a passage from the front (-Y) into the middle, wide at the mouth.
    passage = [((0.0, -14.0, 1.2), 3.3), ((0.2, -9.5, 1.3), 2.7), ((0.8, -6.0, 1.2), 2.2), ((1.8, -3.0, 1.0), 1.8), ((2.4, -0.5, 0.8), 1.3)]
    for center, radius in passage:
        hollow = ball(coll, 'cutter', radius, center, detail=3, squash=(1.15, 1.35, 0.95))
        apply(hollow)
        roughen(hollow, radius * 0.18, 0.5, seed=rng.uniform(0, 50), octaves=2)
        cut(rock, hollow)
    # Nothing of it hangs below the ground.
    cut(rock, box(coll, 'cutter', (60, 60, 24), (0, 0, -12.02)))
    fuse(rock, 0.2)
    bedded(rock, 1.3, 0.22)
    roughen(rock, 0.12, 0.8, seed=seed + 3, octaves=3)
    thin(rock, 0.16)
    strata(rock, SANDSTONE, seed, layer=0.9)
    drift(coll, 'drift', (0.5, -12.5, -0.05), (4.5, 3.0, 0.5), seed)
    return coll


MODELS = {
    'tower': lambda: tower('tower', seed=5),
    'tent_a': lambda: tent('tent_a', 11.0, 4.2, 1.0, seed=3),
    'tent_b': lambda: tent('tent_b', 8.0, 3.8, 0.55, seed=8),
    'firepit': lambda: firepit('firepit', seed=2),
    'pen': lambda: pen('pen', seed=6),
    'palm_a': lambda: palm('palm_a', 7.0, 0.1, seed=1),
    'palm_b': lambda: palm('palm_b', 9.2, 0.16, seed=2),
    'palm_c': lambda: palm('palm_c', 11.0, 0.07, seed=3),
    'grass': lambda: tuft('grass', 9, 0.6, seed=4),
    'reeds': lambda: tuft('reeds', 8, 1.9, seed=5, reed=True),
    'boulder_a': lambda: boulder('boulder_a', (2.2, 1.6, 1.3), seed=11),
    'boulder_b': lambda: boulder('boulder_b', (1.1, 0.9, 0.7), seed=12),
    'boulder_c': lambda: boulder('boulder_c', (3.6, 2.4, 2.6), seed=13),
    'cave': lambda: cave('cave', seed=21),
}
OCCLUSION = {'tower': 1.6, 'tent_a': 2.5, 'tent_b': 2.5, 'firepit': 0.5, 'pen': 0.8, 'palm_a': 1.2, 'palm_b': 1.2, 'palm_c': 1.2,
             'grass': 0, 'reeds': 0, 'boulder_a': 1.0, 'boulder_b': 0.6, 'boulder_c': 1.5, 'cave': 7.0}


def export(name):
    return common.export(MODELS[name](), name, occlusion=OCCLUSION.get(name, 2.0))
