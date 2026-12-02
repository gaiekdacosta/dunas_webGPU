"""Shared tools for the Dunas models: every model is a Blender collection of meshes that
carry their look in point attributes (`Col` linear albedo, `rough`, `sway`), and is exported
to the game's own format in public/models (read by src/world/prefab.ts).

Blender space is Z up; the game is Y up: (x, y, z) here is (x, z, -y) there.
"""
import json
import math
import os
import random
import struct

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector, noise
from mathutils.bvhtree import BVHTree

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
MODELS = os.path.join(ROOT, 'public', 'models')
MAGIC = 0x48534D44  # 'DMSH'

# What the walker bumps into: anything between these heights (m), on a grid of this cell (m).
COLLISION_BAND = (0.35, 1.7)
COLLISION_CELL = 0.35
COLLISION_RADIUS = 0.38


# --- scene ----------------------------------------------------------------------------

def collection(name):
    """A fresh, empty collection with this name: what was in it before is deleted."""
    old = bpy.data.collections.get(name)
    if old:
        for obj in list(old.objects):
            data = obj.data
            bpy.data.objects.remove(obj, do_unlink=True)
            if data and data.users == 0:
                (bpy.data.meshes if isinstance(data, bpy.types.Mesh) else bpy.data.curves).remove(data)
        bpy.data.collections.remove(old)
    made = bpy.data.collections.new(name)
    bpy.context.scene.collection.children.link(made)
    return made


def material():
    """The one material every model uses in the viewport: it shows the painted attributes."""
    mat = bpy.data.materials.get('Dunas')
    if mat:
        return mat
    mat = bpy.data.materials.new('Dunas')
    mat.use_nodes = True
    nodes, links = mat.node_tree.nodes, mat.node_tree.links
    shader = next(n for n in nodes if n.type == 'BSDF_PRINCIPLED')
    color = nodes.new('ShaderNodeAttribute')
    color.attribute_name = 'Col'
    rough = nodes.new('ShaderNodeAttribute')
    rough.attribute_name = 'rough'
    links.new(color.outputs['Color'], shader.inputs['Base Color'])
    links.new(rough.outputs['Fac'], shader.inputs['Roughness'])
    return mat


def add(coll, name, bm=None, mesh=None, smooth=None):
    """Puts a bmesh (or a mesh) in a collection as an object. `smooth`: angle in degrees
    below which neighboring faces shade as one surface (None: all flat)."""
    if mesh is None:
        mesh = bpy.data.meshes.new(name)
        bm.to_mesh(mesh)
        bm.free()
    obj = bpy.data.objects.new(name, mesh)
    coll.objects.link(obj)
    mesh.materials.append(material())
    if smooth is not None:
        shade(obj, smooth)
    return obj


def shade(obj, angle):
    mesh = obj.data
    mesh.polygons.foreach_set('use_smooth', [True] * len(mesh.polygons))
    mesh.set_sharp_from_angle(angle=math.radians(angle))
    mesh.update()


def apply(obj):
    """Bakes the object's modifiers and transform into its mesh."""
    depsgraph = bpy.context.evaluated_depsgraph_get()
    baked = bpy.data.meshes.new_from_object(obj.evaluated_get(depsgraph), preserve_all_data_layers=True, depsgraph=depsgraph)
    baked.transform(obj.matrix_world)
    old = obj.data
    obj.modifiers.clear()
    obj.data = baked
    obj.matrix_world = Matrix.Identity(4)
    baked.name = old.name
    if old.users == 0:
        bpy.data.meshes.remove(old)
    if not baked.materials:
        baked.materials.append(material())
    return obj


def modifier(obj, kind, **settings):
    made = obj.modifiers.new(kind.title(), kind)
    for key, value in settings.items():
        setattr(made, key, value)
    return made


# --- painting -------------------------------------------------------------------------

def positions(mesh):
    out = np.empty(len(mesh.vertices) * 3, dtype=np.float32)
    mesh.vertices.foreach_get('co', out)
    return out.reshape(-1, 3)


def vertex_normals(mesh):
    out = np.empty(len(mesh.vertices) * 3, dtype=np.float32)
    mesh.vertices.foreach_get('normal', out)
    return out.reshape(-1, 3)


def set_float(mesh, name, values):
    attr = mesh.attributes.get(name) or mesh.attributes.new(name, 'FLOAT', 'POINT')
    attr.data.foreach_set('value', np.asarray(values, dtype=np.float32))


def get_float(mesh, name, default=0.0):
    out = np.full(len(mesh.vertices), default, dtype=np.float32)
    attr = mesh.attributes.get(name)
    if attr and attr.domain == 'POINT':
        attr.data.foreach_get('value', out)
    return out


def set_color(mesh, colors):
    """Linear albedo per vertex, as an (n, 3) array."""
    attr = mesh.color_attributes.get('Col') or mesh.color_attributes.new('Col', 'FLOAT_COLOR', 'POINT')
    rgba = np.ones((len(mesh.vertices), 4), dtype=np.float32)
    rgba[:, :3] = np.clip(colors, 0, 1)
    attr.data.foreach_set('color', rgba.ravel())
    mesh.color_attributes.active_color = attr
    mesh.color_attributes.render_color_index = list(mesh.color_attributes).index(attr)


def get_color(mesh):
    out = np.full((len(mesh.vertices), 4), 0.5, dtype=np.float32)
    attr = mesh.color_attributes.get('Col')
    if attr and attr.domain == 'POINT':
        flat = out.ravel()
        attr.data.foreach_get('color', flat)
        out = flat.reshape(-1, 4)
    return out[:, :3]


def fbm(points, scale, octaves=4, seed=0.0):
    """Smooth noise in about -1..1 at each point of an (n, 3) array."""
    offset = Vector((seed * 17.3, seed * -9.1, seed * 5.7))
    out = np.empty(len(points), dtype=np.float32)
    for i, p in enumerate(points):
        out[i] = noise.fractal(Vector(p) * scale + offset, 1.0, 2.0, octaves, noise_basis='PERLIN_ORIGINAL')
    return out


def paint(obj, color, rough=0.9, sway=0.0, vary=0.0, vary_scale=3.0, seed=0.0):
    """One material over a whole object: a color (or an (n, 3) array), its roughness and
    how freely the wind moves it, with a mottling of `vary` (share of the color)."""
    mesh = obj.data
    count = len(mesh.vertices)
    colors = np.tile(np.asarray(color, dtype=np.float32), (count, 1)) if np.ndim(color) == 1 else np.asarray(color, dtype=np.float32)
    if vary:
        colors = colors * (1 + vary * fbm(positions(mesh), vary_scale, seed=seed))[:, None]
    set_color(mesh, colors)
    set_float(mesh, 'rough', np.full(count, rough) if np.ndim(rough) == 0 else rough)
    set_float(mesh, 'sway', np.full(count, sway) if np.ndim(sway) == 0 else sway)
    return obj


def smoothstep(e0, e1, x):
    t = np.clip((np.asarray(x, dtype=np.float32) - e0) / (e1 - e0), 0, 1)
    return t * t * (3 - 2 * t)


def mix(a, b, t):
    t = np.asarray(t, dtype=np.float32)
    return np.asarray(a, dtype=np.float32) * (1 - t[..., None]) + np.asarray(b, dtype=np.float32) * t[..., None]


# --- export ---------------------------------------------------------------------------

def _gather(coll):
    """Every mesh of a collection as triangles with split normals, in Blender world space."""
    depsgraph = bpy.context.evaluated_depsgraph_get()
    parts = []
    for obj in list(coll.all_objects):  # a copy: adding and removing meshes below would invalidate the live list
        if obj.type != 'MESH':
            continue
        mesh = bpy.data.meshes.new_from_object(obj.evaluated_get(depsgraph), preserve_all_data_layers=True, depsgraph=depsgraph)
        mesh.transform(obj.matrix_world)
        mesh.calc_loop_triangles()
        tris = np.empty(len(mesh.loop_triangles) * 3, dtype=np.int32)
        mesh.loop_triangles.foreach_get('loops', tris)
        loop_vertex = np.empty(len(mesh.loops), dtype=np.int32)
        mesh.loops.foreach_get('vertex_index', loop_vertex)
        normals = np.empty(len(mesh.loops) * 3, dtype=np.float32)
        mesh.corner_normals.foreach_get('vector', normals)
        normals = normals.reshape(-1, 3)[tris]
        vertex = loop_vertex[tris]
        parts.append({
            'position': positions(mesh)[vertex],
            'normal': normals,
            'color': get_color(mesh)[vertex],
            'rough': get_float(mesh, 'rough', 0.9)[vertex],
            'sway': get_float(mesh, 'sway', 0.0)[vertex],
            'collide': np.full(len(vertex), bool(obj.get('collide', True))),
            'occlude': np.full(len(vertex), bool(obj.get('occlude', True))),
            'shaded': np.full(len(vertex), bool(obj.get('shaded', True))),
        })
        bpy.data.meshes.remove(mesh)
    return {key: np.concatenate([part[key] for part in parts]) for key in parts[0]}


def _occlusion(position, normal, occluders, distance, strength):
    """Share of the sky each corner sees, from rays over its hemisphere."""
    tree = BVHTree.FromPolygons([Vector(p) for p in position[occluders.ravel()]], [(i, i + 1, i + 2) for i in range(0, occluders.size, 3)]) if occluders.size else None
    if tree is None:
        return np.ones(len(position), dtype=np.float32)
    rng = random.Random(7)
    rays = []
    while len(rays) < 14:
        v = Vector((rng.uniform(-1, 1), rng.uniform(-1, 1), rng.uniform(0.15, 1)))
        if 0.01 < v.length <= 1:
            rays.append(v.normalized())
    light = np.ones(len(position), dtype=np.float32)
    cache = {}
    for i in range(len(position)):
        key = (round(float(position[i, 0]), 3), round(float(position[i, 1]), 3), round(float(position[i, 2]), 3),
               round(float(normal[i, 0]), 1), round(float(normal[i, 1]), 1), round(float(normal[i, 2]), 1))
        if key not in cache:
            n = Vector(normal[i])
            tangent = n.orthogonal().normalized()
            bitangent = n.cross(tangent)
            origin = Vector(position[i]) + n * (distance * 0.01)
            hits = 0.0
            for ray in rays:
                direction = tangent * ray.x + bitangent * ray.y + n * ray.z
                hit = tree.ray_cast(origin, direction, distance)
                if hit[0] is not None:
                    hits += 1 - hit[3] / distance
            cache[key] = 1 - strength * hits / len(rays)
        light[i] = cache[key]
    return light


def _obstacles(position, collide):
    """Circles (x, y, radius) in Blender space covering what stands in the walker's way."""
    cells = set()
    lo, hi = COLLISION_BAND
    tris = position.reshape(-1, 3, 3)[collide.reshape(-1, 3)[:, 0]]
    for a, b, c in tris:
        if max(a[2], b[2], c[2]) < lo or min(a[2], b[2], c[2]) > hi:
            continue
        steps = max(int(max(np.linalg.norm(b - a), np.linalg.norm(c - a), np.linalg.norm(c - b)) / (COLLISION_CELL * 0.45)), 1)
        for i in range(steps + 1):
            for j in range(steps + 1 - i):
                p = a + (b - a) * (i / steps) + (c - a) * (j / steps)
                if lo <= p[2] <= hi:
                    cells.add((math.floor(p[0] / COLLISION_CELL), math.floor(p[1] / COLLISION_CELL)))
    # Cells walled in on all four sides can never be reached: only the rim is kept.
    rim = [cell for cell in cells if not all((cell[0] + dx, cell[1] + dy) in cells for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)))]
    return [[round((x + 0.5) * COLLISION_CELL, 3), round((y + 0.5) * COLLISION_CELL, 3), COLLISION_RADIUS] for x, y in sorted(rim)]


def export(coll, name=None, occlusion=2.0, occlusion_strength=0.85, collide=True, extra=None):
    """Writes a collection to public/models/<name>.mesh. `occlusion`: how far a surface
    looks for what shades it, in meters (0: none). Returns a summary for the log."""
    name = name or coll.name
    data = _gather(coll)
    position, normal = data['position'], data['normal']
    length = np.linalg.norm(normal, axis=1, keepdims=True)
    normal = normal / np.where(length > 1e-8, length, 1)
    count = len(position)
    light = np.ones(count, dtype=np.float32)
    if occlusion > 0:
        occluders = np.arange(count).reshape(-1, 3)[data['occlude'].reshape(-1, 3)[:, 0]]
        light = _occlusion(position, normal, occluders, occlusion, occlusion_strength)
        light[~data['shaded']] = 1  # parts that move in the game are not shaded by where they were modeled

    # Corners that look the same become one vertex.
    packed = np.zeros(count, dtype=[('p', '<f4', 3), ('n', 'i1', 3), ('sway', 'u1'), ('c', 'u1', 4), ('light', 'u1'), ('pad', 'u1', 3)])
    packed['p'] = np.stack([position[:, 0], position[:, 2], -position[:, 1]], axis=1)
    packed['n'] = np.round(np.stack([normal[:, 0], normal[:, 2], -normal[:, 1]], axis=1) * 127)
    packed['sway'] = np.round(np.clip(data['sway'], 0, 1) * 255)
    packed['c'][:, :3] = np.round(np.clip(data['color'], 0, 1) * 255)
    packed['c'][:, 3] = np.round(np.clip(data['rough'], 0, 1) * 255)
    packed['light'] = np.round(np.clip(light, 0, 1) * 255)
    raw = np.frombuffer(packed.tobytes(), dtype=np.dtype((np.void, packed.dtype.itemsize)))
    _, first, indices = np.unique(raw, return_index=True, return_inverse=True)
    vertices = packed[first]

    index_bytes = 2 if len(vertices) <= 65535 else 4
    header = {'vertices': int(len(vertices)), 'indices': int(len(indices)), 'indexBytes': index_bytes, 'obstacles': []}
    if collide:
        # Blender (x, y) is the game's (x, -z).
        header['obstacles'] = [[x, -y, r] for x, y, r in _obstacles(position, data['collide'])]
    header.update(extra or {})
    text = json.dumps(header, separators=(',', ':')).encode()
    text += b' ' * (-len(text) % 4)
    os.makedirs(MODELS, exist_ok=True)
    path = os.path.join(MODELS, name + '.mesh')
    with open(path, 'wb') as out:
        out.write(struct.pack('<II', MAGIC, len(text)))
        out.write(text)
        out.write(vertices.tobytes())
        out.write(indices.astype('<u2' if index_bytes == 2 else '<u4').tobytes())
    lo, hi = position.min(axis=0), position.max(axis=0)
    return f"{name}: {len(vertices)} vertices, {len(indices) // 3} triangles, {len(header['obstacles'])} obstacles, {os.path.getsize(path) // 1024} KB, size {np.round(hi - lo, 2).tolist()}"


# --- modeling -------------------------------------------------------------------------

SAND = np.array([0.64, 0.45, 0.27])  # the dunes: dust that settles on everything


def box(coll, name, size, location=(0, 0, 0), rotation=(0, 0, 0)):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=size, verts=bm.verts)
    obj = add(coll, name, bm)
    obj.location = location
    obj.rotation_euler = rotation
    return obj


def rod(coll, name, a, b, radius, radius_end=None, sides=10):
    """A round bar from `a` to `b`."""
    a, b = Vector(a), Vector(b)
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, segments=sides, radius1=radius, radius2=radius if radius_end is None else radius_end, depth=(b - a).length)
    obj = add(coll, name, bm)
    obj.rotation_euler = (b - a).to_track_quat('Z', 'Y').to_euler()
    obj.location = (a + b) / 2
    return obj


def ball(coll, name, radius, location=(0, 0, 0), detail=3, squash=(1, 1, 1)):
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=detail, radius=radius)
    bmesh.ops.scale(bm, vec=squash, verts=bm.verts)
    obj = add(coll, name, bm)
    obj.location = location
    return obj


def lathe(coll, name, profile, segments=24):
    """Turns a profile of (radius, height) points around the vertical axis."""
    bm = bmesh.new()
    rows = [[bm.verts.new((r * math.cos(a), r * math.sin(a), z)) for a in (i / segments * math.tau for i in range(segments))] for r, z in profile]
    for low, high in zip(rows, rows[1:]):
        for j in range(segments):
            bm.faces.new((low[j], low[(j + 1) % segments], high[(j + 1) % segments], high[j]))
    return add(coll, name, bm)


def join(objects, name):
    """Merges objects into the first one, as one mesh in world space. Painted attributes are not kept."""
    bm = bmesh.new()
    for obj in objects:
        apply(obj)
        bm.from_mesh(obj.data)
    first = objects[0]
    bm.to_mesh(first.data)
    bm.free()
    for obj in objects[1:]:
        data = obj.data
        bpy.data.objects.remove(obj, do_unlink=True)
        bpy.data.meshes.remove(data)
    first.name = name
    return first


def cut(obj, cutter):
    """Carves the cutter out of the object, and discards the cutter."""
    modifier(obj, 'BOOLEAN', operation='DIFFERENCE', object=cutter, solver='EXACT')
    apply(obj)
    data = cutter.data
    bpy.data.objects.remove(cutter, do_unlink=True)
    bpy.data.meshes.remove(data)
    return obj


def fuse(obj, voxel):
    """Rebuilds the object as one skin over everything it is made of, in cells of `voxel` meters."""
    modifier(obj, 'REMESH', mode='VOXEL', voxel_size=voxel, adaptivity=0.0)
    return apply(obj)


def roughen(obj, strength, scale, seed=0.0, octaves=3):
    """Pushes the surface in and out along its normals: weathering."""
    mesh = obj.data
    co = positions(mesh)
    co += vertex_normals(mesh) * (strength * fbm(co, scale, octaves=octaves, seed=seed))[:, None]
    mesh.vertices.foreach_set('co', co.ravel())
    mesh.update()
    return obj


def thin(obj, ratio):
    """Keeps this share of the triangles, dropping them where the surface is flattest."""
    modifier(obj, 'DECIMATE', ratio=ratio)
    return apply(obj)


def move(obj, fn):
    """Moves every vertex: `fn` takes and returns an (n, 3) array."""
    mesh = obj.data
    mesh.vertices.foreach_set('co', np.asarray(fn(positions(mesh)), dtype=np.float32).ravel())
    mesh.update()
    return obj


def weathered(obj, color, seed=0.0, rough=0.92, dust=0.5, base=0.6, stain=0.14, sway=0.0):
    """Paints something that has stood in the desert for years: mottled, streaked where rain
    ran down it, with sand piled at its foot and dust on everything that faces up."""
    mesh = obj.data
    co = positions(mesh)
    normal = vertex_normals(mesh)
    tone = 1 + 0.1 * fbm(co, 0.55, seed=seed) + 0.07 * fbm(co, 3.5, seed=seed + 1)
    streaks = np.clip(fbm(co * np.array([2.6, 2.6, 0.12]), 1.0, octaves=2, seed=seed + 2), 0, 1)
    colors = np.asarray(color, dtype=np.float32)[None, :] * (tone * (1 - stain * streaks * 2))[:, None]
    foot = 1 - smoothstep(0.0, 0.55, co[:, 2] + 0.18 * fbm(co, 1.4, octaves=2, seed=seed + 3))
    top = smoothstep(0.55, 0.95, normal[:, 2])
    colors = mix(colors, SAND, np.clip(base * foot + dust * top, 0, 0.9))
    return paint(obj, colors, rough=rough, sway=sway)


def masonry(coll, name, blocks, color, seed=0.0, bevel=0.03, tone=0.14, wear=0.012, segments=2):
    """Many cut stones as one object: `blocks` are (size, matrix) pairs. Each stone gets its
    own shade, worn edges and a slightly uneven face."""
    rng = random.Random(seed)
    bm = bmesh.new()
    shades = []
    for size, matrix in blocks:
        made = bmesh.ops.create_cube(bm, size=1.0)['verts']
        bmesh.ops.scale(bm, vec=size, verts=made)
        bmesh.ops.transform(bm, matrix=matrix, verts=made)
        shades += [1 + tone * rng.uniform(-1, 1)] * 8
    obj = add(coll, name, bm)
    set_float(obj.data, 'shade', shades)
    modifier(obj, 'BEVEL', width=bevel, segments=segments, limit_method='ANGLE')
    apply(obj)
    roughen(obj, wear, 4.0, seed=seed, octaves=2)
    mesh = obj.data
    co = positions(mesh)
    normal = vertex_normals(mesh)
    colors = np.asarray(color, dtype=np.float32)[None, :] * (get_float(mesh, 'shade', 1.0) * (1 + 0.06 * fbm(co, 5.0, octaves=2, seed=seed)))[:, None]
    foot = 1 - smoothstep(0.0, 0.5, co[:, 2])
    colors = mix(colors, SAND, np.clip(0.5 * foot + 0.45 * smoothstep(0.6, 0.95, normal[:, 2]), 0, 0.85))
    paint(obj, colors, rough=0.85)
    shade(obj, 40)
    return obj
