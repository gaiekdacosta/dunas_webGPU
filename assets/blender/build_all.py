"""Builds every model of the game, writes them to public/models and saves the scene as
dunas.blend next to this file, with the models laid out side by side.

    blender --background --python assets/blender/build_all.py
"""
import os
import sys

import bpy

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

import arm  # noqa: E402
import book  # noqa: E402
import compass  # noqa: E402
import desert  # noqa: E402
import mountains  # noqa: E402
import relics  # noqa: E402
import village  # noqa: E402
import wildlife  # noqa: E402
import wreck  # noqa: E402

for leftover in ('Cube',):
    if leftover in bpy.data.objects:
        bpy.data.objects.remove(bpy.data.objects[leftover], do_unlink=True)

print(arm.export())
print(book.export('book'))
print(compass.export())
for name in relics.MODELS:
    print(relics.export(name))
for name in village.MODELS:
    print(village.export(name))
for name in desert.MODELS:
    print(desert.export(name))
for name in wildlife.MODELS:
    print(wildlife.export(name))
for name in mountains.MODELS:
    print(mountains.export(name))
for name in wreck.MODELS:
    print(wreck.export(name))

# Exported at the origin; in the file they stand in rows, so each can be looked at.
names = ['arm', *village.MODELS, *desert.MODELS, *wildlife.MODELS, *mountains.MODELS, *wreck.MODELS]
for index, name in enumerate(names):
    for obj in bpy.data.collections[name].objects:
        if name in mountains.MODELS:
            obj.scale = (0.002, 0.002, 0.002)  # kilometers wide: shown as a model on the table, exported at full size
        obj.location.x += (index % 6) * 32
        obj.location.y += (index // 6) * 34
# What is held or picked up is small: it lies by the arm, at its real size.
for index, name in enumerate(['compass', *relics.MODELS, 'book']):
    for obj in bpy.data.collections[name].objects:
        obj.location.x += max(index - 1, 0) * 0.5
        obj.location.y -= 0.5 if index == 0 else 1.0
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(HERE, 'dunas.blend'), compress=True)
print('saved', os.path.join(HERE, 'dunas.blend'))
