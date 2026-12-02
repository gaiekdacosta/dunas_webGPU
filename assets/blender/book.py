"""The book the survivor finds by their luggage: a hardbound pocket notebook in dark
leather, held shut by an elastic band, like the pilots' logbooks of the forties and fifties.

It lies closed and flat with the middle of its back cover at the origin, its spine along -x.
Worn: the leather is rubbed lighter on the corners and edges, the page block is yellowed,
and dust from the crash sits on what faces up.

    blender --background --factory-startup --python assets/blender/book.py
"""
import os
import sys

import bpy
import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import common  # noqa: E402
from common import apply, collection, fbm, mix, modifier, positions, smoothstep, vertex_normals  # noqa: E402

# Sizes in meters: a pocket notebook.
WIDTH, HEIGHT = 0.15, 0.21
BOARD = 0.003
BLOCK = 0.016
OVERHANG = 0.003
SPINE_BULGE = 0.002

# Linear colors.
LEATHER = np.array([0.075, 0.038, 0.02])
LEATHER_RUBBED = np.array([0.2, 0.12, 0.065])
PAPER = np.array([0.66, 0.58, 0.42])
PAPER_EDGE = np.array([0.42, 0.33, 0.2])
ELASTIC = np.array([0.025, 0.022, 0.02])


def slab(coll, name, size, location, bevel, segments=2, cuts=2):
    """A box with rounded edges, cut fine enough to carry painted wear."""
    obj = common.box(coll, name, size, location=location)
    modifier(obj, 'BEVEL', width=bevel, segments=segments, limit_method='NONE')
    modifier(obj, 'SUBSURF', subdivision_type='SIMPLE', levels=cuts)
    return apply(obj)


def leather(obj, seed):
    """Dark leather rubbed light where hands held it, with dust on top."""
    co = positions(obj.data)
    normal = vertex_normals(obj.data)
    # Rubbed: near the outer edges and corners of the cover.
    edge_x = smoothstep(WIDTH / 2 - 0.012, WIDTH / 2 + OVERHANG, np.abs(co[:, 0]))
    edge_y = smoothstep(HEIGHT / 2 - 0.012, HEIGHT / 2 + OVERHANG, np.abs(co[:, 1]))
    rubbed = np.clip(np.maximum(edge_x, edge_y) * (0.6 + 0.4 * fbm(co, 90.0, octaves=2, seed=seed)) + 0.15 * fbm(co, 40.0, octaves=3, seed=seed + 1), 0, 1)
    color = mix(LEATHER * (1 + 0.12 * fbm(co, 160.0, octaves=2, seed=seed + 2))[:, None], LEATHER_RUBBED, rubbed)
    dust = np.clip(0.35 * smoothstep(0.6, 0.95, normal[:, 2]) * (0.5 + fbm(co, 25.0, octaves=3, seed=seed + 3)), 0, 0.45)
    color = mix(color, common.SAND, dust)
    common.paint(obj, color, rough=np.clip(0.55 - 0.15 * rubbed + 0.3 * dust, 0.35, 0.9))
    common.shade(obj, 40)


def pages(obj, seed):
    """Yellowed paper, darker on its outer edges where fingers and dust reach it."""
    co = positions(obj.data)
    grime = np.clip(0.5 + 0.5 * fbm(co, 70.0, octaves=3, seed=seed), 0, 1)
    color = mix(PAPER, PAPER_EDGE, 0.55 * grime)
    # Lines of the pages, seen on the edges of the block.
    color = color * (1 - 0.08 * (np.sin(co[:, 2] * 2600.0) > 0.6))[:, None]
    common.paint(obj, color, rough=0.95)
    common.shade(obj, 30)


def book(name, seed):
    coll = collection(name)
    # The page block, flush with the spine and short of the cover on the other three sides.
    block = slab(coll, 'pages', (WIDTH - OVERHANG, HEIGHT - 2 * OVERHANG, BLOCK), (-OVERHANG / 2, 0, BOARD + BLOCK / 2), 0.0015, cuts=1)
    pages(block, seed)
    # The boards of the cover and the rounded spine that joins them.
    back = slab(coll, 'cover.back', (WIDTH, HEIGHT, BOARD), (0, 0, BOARD / 2), 0.0012)
    front = slab(coll, 'cover.front', (WIDTH, HEIGHT, BOARD), (0, 0, BOARD * 1.5 + BLOCK), 0.0012)
    spine = slab(coll, 'cover.spine', (2 * BOARD + SPINE_BULGE, HEIGHT, BLOCK + 2 * BOARD), (-WIDTH / 2 + BOARD / 2 - SPINE_BULGE / 2, 0, BOARD + BLOCK / 2), BOARD + SPINE_BULGE / 2 - 0.0002, segments=4, cuts=1)
    for part, offset in ((back, 0), (front, 5), (spine, 9)):
        common.roughen(part, 0.0004, 60.0, seed=seed + offset, octaves=2)
        leather(part, seed + offset)
    # The elastic: around the book, near the edge that opens. The run under it is never seen.
    band_x = WIDTH / 2 - 0.022
    top = BOARD * 2 + BLOCK
    strap = slab(coll, 'band.top', (0.007, HEIGHT + 0.002, 0.0012), (band_x, 0, top + 0.0006), 0.0004, segments=2, cuts=1)
    ends = [slab(coll, 'band.end', (0.007, 0.0012, top + 0.001), (band_x, side * (HEIGHT / 2 + 0.0006), top / 2), 0.0004, segments=2, cuts=1) for side in (-1, 1)]
    for part in (strap, *ends):
        common.paint(part, ELASTIC, rough=0.7)
        common.shade(part, 40)
    for obj in coll.objects:
        obj['collide'] = False
    return coll


MODELS = {
    'book': lambda: book('book', 81.0),
}


def export(name):
    return common.export(MODELS[name](), name, occlusion=0.05, occlusion_strength=0.6, collide=False)


if __name__ == '__main__':
    print(export('book'))
    import preview  # noqa: E402

    out = os.path.join(os.environ.get('BOOK_PREVIEW', '/tmp'), 'book.png')
    preview.look(out, [o.name for o in bpy.data.collections['book'].objects], direction=(0.9, -1.2, 1.1))
    print('preview', out)
