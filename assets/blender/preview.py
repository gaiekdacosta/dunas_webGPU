"""Quick preview renders of the models, to check them without opening Blender."""
import bpy, math, mathutils

def look(path, names, direction=(1, -1, 0.6), size=(900, 700), fill=1.15, engine='BLENDER_WORKBENCH', sun=(0.6, -0.5, 0.8)):
    scene = bpy.context.scene
    objects = [bpy.data.objects[n] for n in names]
    hidden = {o.name: o.hide_render for o in bpy.data.objects}
    for o in bpy.data.objects:
        o.hide_render = o not in objects and o.type == 'MESH'
    points = [o.matrix_world @ mathutils.Vector(c) for o in objects for c in o.bound_box]
    lo = mathutils.Vector([min(p[i] for p in points) for i in range(3)])
    hi = mathutils.Vector([max(p[i] for p in points) for i in range(3)])
    center = (lo + hi) / 2
    radius = (hi - lo).length / 2
    cam = bpy.data.objects.get('LookCam')
    if cam is None:
        cam = bpy.data.objects.new('LookCam', bpy.data.cameras.new('LookCam'))
        scene.collection.objects.link(cam)
    cam.data.lens = 50
    cam.data.clip_start = radius * 0.01
    cam.data.clip_end = radius * 100
    d = mathutils.Vector(direction).normalized()
    distance = radius * fill / math.tan(cam.data.angle_y / 2 if size[1] < size[0] else cam.data.angle_x / 2)
    cam.location = center + d * distance
    cam.rotation_euler = (-d).to_track_quat('-Z', 'Y').to_euler()
    scene.camera = cam
    scene.render.engine = engine
    scene.render.resolution_x, scene.render.resolution_y = size
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = 'PNG'
    scene.render.filepath = path
    if engine == 'BLENDER_WORKBENCH':
        shading = scene.display.shading
        shading.light = 'STUDIO'
        shading.color_type = 'VERTEX' if all('Col' in o.data.color_attributes for o in objects) else 'MATERIAL'
        shading.show_cavity = True
        shading.show_shadows = True
        scene.display.light_direction = mathutils.Vector((sun[0], sun[1], sun[2])).normalized()
    bpy.ops.render.render(write_still=True)
    for o in bpy.data.objects:
        o.hide_render = hidden.get(o.name, False)
    return path
