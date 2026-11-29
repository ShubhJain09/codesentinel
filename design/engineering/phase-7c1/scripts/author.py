"""Author workspace actions on a copy of the protected armature and export an animation donor GLB."""
import argparse
import math
import sys
from pathlib import Path

import bpy
from mathutils import Euler, Matrix, Vector

args = argparse.ArgumentParser()
args.add_argument("out")
out = Path(args.parse_args(sys.argv[sys.argv.index("--") + 1:]).out).resolve()
out.mkdir(parents=True, exist_ok=True)
rig = next(obj for obj in bpy.data.objects if obj.type == "ARMATURE")
scene = bpy.context.scene
rig.animation_data.action = bpy.data.actions["Idle"]
scene.frame_set(1)
rest = {bone.name: bone.matrix_basis.copy() for bone in rig.pose.bones}
rig.animation_data.action = None
for track in list(rig.animation_data.nla_tracks):
    rig.animation_data.nla_tracks.remove(track)
for action in bpy.data.actions:
    action.use_fake_user = True
    action.name = "Original • " + action.name

def rotate(name, x=0, y=0, z=0):
    bone = rig.pose.bones[name]
    base = rest[name].to_quaternion()
    bone.rotation_mode = 'QUATERNION'
    bone.rotation_quaternion = base @ Euler(tuple(map(math.radians, (x,y,z))), 'XYZ').to_quaternion()

def aim(bone, point):
    matrix = bone.matrix.copy()
    current = bone.tail-bone.head
    turn = current.rotation_difference(Vector(point)-bone.head)
    bone.matrix = Matrix.LocRotScale(matrix.translation, turn @ matrix.to_quaternion(), matrix.to_scale())
    bpy.context.view_layer.update()

def arm(side, wrist, pole=(0, 0, -1), fingers=None):
    upper, fore, hand = (rig.pose.bones[f"{part}.{side}"] for part in ("UpperArm","Forearm","Hand"))
    start = upper.head.copy()
    wrist = Vector(wrist)
    axis = (wrist-start).normalized()
    a,b = upper.length, fore.length
    distance = min(a+b-.02, max(abs(a-b)+.03, (wrist-start).length))
    projected = (a*a-b*b+distance*distance)/(2*distance)
    bend = Vector(pole)-axis*Vector(pole).dot(axis)
    elbow = start + axis*projected + bend.normalized()*math.sqrt(max(0,a*a-projected*projected))
    aim(upper, elbow)
    aim(fore, start+axis*distance)
    if fingers:
        aim(hand, hand.head+Vector(fingers))

# Each tuple describes a pose beat. Angles are in each bone's own local axes.
# Wrist targets use armature-space coordinates. No weights or master meshes are edited.
idle = [
    (0, {}), (.45, {'breath':.6}), (1, {}),
]
tablet = {'head': (15,11,-3), 'chest': (2,-6,-2), 'left': (.61,-.74,1.84), 'fingers':(.13,-.62,-.52)}
code = {'head':(20,12,1),'chest':(4,-5,-3),'left':(.53,-.75,1.94),'fingers':(.08,-.74,-.42),
        'right':(-.35,-.70,1.78),'rfingers':(.55,-.66,-.22)}
look = {'head':(-3,13,-4),'chest':(1,5,1)}
nod = {'head':(12,0,0),'neck':(4,0,0)}
raise_hand = {'head':(-3,-7,-4),'chest':(0,-5,0),'left':(.86,-.46,2.76),'fingers':(.03,-.24,.96)}
auth_privacy = {'head':(2,-52,2),'neck':(0,-8,0),'chest':(0,-9,-2),'ears':(-3,4)}
investigator = {'head':(2,3,-2),'right':(-.92,-.45,1.85),'rfingers':(-.12,-.54,-.79)}
inspect = {'head':(12,11,3),'chest':(4,6,1),'right':(-.79,-.68,2.18),'rfingers':(-.12,-.53,-.82)}
clips = {
    'Auth Rest': (5.1, idle),
    'Auth Welcome': (1.75, [(0,{}),(.22,look),(.56,raise_hand),(.72,{**raise_hand,'head':(4,-4,-3),'fingers':(.34,-.12,.93)}),(1,{})]),
    'Auth Listen': (.75, [(0,{}),(.55,{**look,'ears':(3,-4)}),(1,{**look,'head':(-1,9,-3)})]),
    'Auth Privacy': (.82, [(0,{}),(.34,{'head':(2,-17,0),'chest':(0,-2,0)}),(1,auth_privacy)]),
    'Auth Wait': (2.1, [(0,{'head':(4,2,0)}),(.50,{'head':(3,2,0),'breath':.55}),(1,{'head':(4,2,0)})]),
    'Auth Concern': (1.27, [(0,{}),(.38,{'head':(-4,8,9),'ears':(-7,1),'chest':(0,1,4)}),(.73,{'head':(2,5,6)}),(1,{})]),
    'Auth Confirm': (1.14, [(0,look),(.36,nod),(.75,{'head':(-4,1,0)}),(1,{})]),
    'Overview Rest': (5.4, [(0,tablet),(.36,{**tablet,'breath':.75}),(.66,{**tablet,'head':(11,8,1)}),(1,tablet)]),
    'Overview Check': (1.48, [(0,tablet),(.34,{**tablet,'head':(24,16,-1),'left':(.61,-.68,2.01)}),(.72,{**tablet,'ears':(-2,2)}),(1,tablet)]),
    'Overview Present': (1.5, [(0,tablet),(.35,{**tablet,'head':(-4,2,2),'left':(.82,-.68,2.01),'right':(-.88,-.42,1.86)}),(.64,{**tablet,'head':(3,2,0)}),(1,tablet)]),
    'Overview Select': (1.1, [(0,tablet),(.35,{**tablet,'head':(-3,21,-2),'ears':(3,-3)}),(1,tablet)]),
    'Detective Rest': (5.7, [(0,investigator),(.45,{**investigator,'head':(0,7,-2),'breath':.6}),(1,investigator)]),
    'Detective Listen': (.9, [(0,{}),(.42,{'head':(1,-11,-8),'ears':(5,-4)}),(1,{'head':(0,-8,-6)})]),
    'Detective Read': (2.05, [(0,{}),(.46,{'head':(17,14,3),'chest':(7,4,2),'ears':(1,-3)}),(1,{'head':(13,11,1),'chest':(5,2,1)})]),
    'Detective Consider': (1.65, [(0,look),(.45,{'head':(-6,16,8),'left':(.50,-.66,2.45),'fingers':(-.31,-.13,.94)}),(1,{'head':(0,8,4)})]),
    'Detective Inspect': (2.3, [(0,{}),(.27,{'head':(8,5,2),'right':(-.85,-.53,1.99)}),(.56,inspect),(1,{**inspect,'head':(9,15,1),'ears':(1,-3)})]),
    'Detective Discover': (1.42, [(0,inspect),(.28,{**inspect,'head':(-8,4,-3),'chest':(-6,2,-1),'ears':(6,4)}),(.58,{'head':(0,-4,1),'right':(-1.02,-.65,2.18),'rfingers':(-.65,-.27,-.61)}),(1,{})]),
    'Detective Explain': (1.72, [(0,{}),(.35,{'head':(0,-7,0),'left':(.89,-.59,1.99),'fingers':(.7,-.64,.05)}),(.62,{'head':(5,4,3),'left':(.65,-.70,1.88)}),(1,{})]),
    'Detective Draft': (1.85, [(0,{}),(.46,{'head':(15,-10,-3),'chest':(5,-5,-2),'left':(.61,-.58,1.92)}),(1,{'head':(9,-3,0),'left':(.64,-.49,1.82)})]),
    'Detective Wait': (4.5, [(0,investigator),(.55,{**investigator,'head':(1,4,2),'breath':.55}),(1,investigator)]),
    'Detective Cancel': (1.14, [(0,inspect),(.46,{'head':(-4,-13,1),'chest':(-3,-4,1)}),(1,{})]),
    'Studio Rest': (5.5, [(0,code),(.50,{**code,'breath':.65,'head':(17,10,1)}),(1,code)]),
    'Studio Prepare': (2.18, [(0,code),(.40,{**code,'head':(22,14,3),'right':(-.28,-.84,1.90)}),(.72,{**code,'head':(8,4,1)}),(1,code)]),
    'Studio Ready': (1.12, [(0,code),(.33,{**code,'head':(6,1,2)}),(.61,{**code,'head':(14,0,1)}),(1,code)]),
    'Studio Read': (1.73, [(0,code),(.45,{**code,'head':(25,17,0),'ears':(0,-4),'right':(-.43,-.65,1.71)}),(1,{**code,'head':(20,13,1)})]),
    'Studio Inspect': (1.57, [(0,code),(.31,{**code,'head':(22,16,-3),'chest':(5,-12,-2),'right':(-.21,-.86,1.88)}),(.73,{**code,'head':(25,14,0),'right':(-.27,-.82,1.83)}),(1,code)]),
    'Studio Evidence': (1.44, [(0,code),(.33,{**code,'head':(-3,2,3),'chest':(0,-4,-2),'ears':(4,-3),'right':(-.59,-.62,1.94)}),(.68,{**code,'head':(8,-3,1)}),(1,code)]),
    'Studio Draft': (1.92, [(0,code),(.30,{**code,'right':(-.20,-.78,1.84),'head':(22,13,0)}),(.68,{**code,'right':(-.28,-.81,1.85),'head':(26,16,2)}),(1,code)]),
    'Studio Wait': (4.8, [(0,{**code,'right':(-.70,-.38,1.63)}),(.5,{**code,'right':(-.70,-.38,1.63),'breath':.52}),(1,{**code,'right':(-.70,-.38,1.63)})]),
    'Studio Test': (1.4, [(0,code),(.31,{**code,'head':(24,15,0),'right':(-.15,-.82,1.87)}),(.62,{**code,'right':(-.33,-.72,1.79)}),(1,code)]),
    'Studio Verify': (1.8, [(0,code),(.41,{**code,'head':(24,18,4),'right':(-.24,-.71,1.92)}),(.76,{**code,'head':(18,12,-2)}),(1,code)]),
    'Studio Result Pass': (1.37, [(0,code),(.29,{**code,'head':(-3,1,-1)}),(.55,{**code,'head':(12,0,0)}),(1,code)]),
    'Studio Result Fail': (1.46, [(0,code),(.38,{**code,'head':(16,5,9),'ears':(-5,-2),'right':(-.80,-.43,1.68)}),(.71,{**code,'head':(7,3,-5)}),(1,code)]),
    'Detective Result Pass': (1.28, [(0,{}),(.31,{'head':(-5,0,-2)}),(.52,nod),(1,{})]),
    'Detective Result Fail': (1.38, [(0,{}),(.49,{'head':(4,9,10),'ears':(-5,2),'chest':(-2,0,-3)}),(1,{})]),
}

actions = []
for name,(length, beats) in clips.items():
    action = bpy.data.actions.new(name)
    action.use_fake_user = True
    rig.animation_data.action = action
    for fraction, p in beats:
        for bone in rig.pose.bones:
            bone.matrix_basis = rest[bone.name].copy()
        rotate('Head',*p.get('head',(0,0,0)))
        rotate('Chest',*p.get('chest',(0,0,0)))
        rotate('Neck',*p.get('neck',(0,0,0)))
        breath=p.get('breath',0)
        rotate('Spine',breath,0,.35*breath)
        rotate('Tail.02',0,1.9*breath,0)
        rotate('Tail.03',.6*breath)
        ear_r,ear_l=p.get('ears',(0,0))
        rotate('Ear.R', ear_r, 0, 0)
        rotate('Ear.L', ear_l, 0, 0)
        bpy.context.view_layer.update()
        if 'left' in p:
            arm('L',p['left'],pole=(1,0,-.65),fingers=p.get('fingers'))
        if 'right' in p:
            arm('R',p['right'],pole=(-1,0,-.65),fingers=p.get('rfingers'))
        frame = 1+round(length*scene.render.fps*fraction)
        for bone in rig.pose.bones:
            bone.rotation_mode = 'QUATERNION'
            bone.keyframe_insert("rotation_quaternion", frame=frame, group=bone.name)
    actions.append(action)

rig.animation_data.action=None
for bone in rig.pose.bones:
    bone.matrix_basis=rest[bone.name].copy()
bpy.context.view_layer.update()

def material(name, colour, roughness, metal=0):
    item = bpy.data.materials.new(name)
    item.use_nodes=True
    shader=item.node_tree.nodes.get('Principled BSDF')
    shader.inputs['Base Color'].default_value=(*colour,1)
    shader.inputs['Roughness'].default_value=roughness
    shader.inputs['Metallic'].default_value=metal
    return item

shell=material("Workspace • graphite enclosure",(.037,.044,.052),.39,.22)
glass=material("Workspace • slate display",(.061,.084,.103),.28,.20)
rim=material("Workspace • silver edge",(.22,.25,.28),.39,.62)
ink=material("Workspace • muted display marks",(.36,.43,.47),.55)
center=Vector((1.30,-.14,1.54))
bpy.ops.object.empty_add(type='PLAIN_AXES',location=center)
device=bpy.context.object
device.name='Workspace Tablet'
device.parent=rig
device.parent_type='BONE'
device.parent_bone='Hand.L'
device.matrix_world=Matrix.Translation(center)
parts=[]
def slab(name, xyz, dims, mat, bevel):
    bpy.ops.mesh.primitive_cube_add(size=1,location=center+Vector(xyz))
    ob=bpy.context.object
    ob.name='Workspace Tablet '+name
    ob.dimensions=dims
    bpy.ops.object.transform_apply(location=False,rotation=False,scale=True)
    modifier=ob.modifiers.new('Corner radius','BEVEL')
    modifier.width=bevel
    modifier.segments=3
    bpy.ops.object.modifier_apply(modifier=modifier.name)
    ob.data.materials.append(mat)
    matrix=ob.matrix_world.copy()
    ob.parent=device
    ob.matrix_world=matrix
    parts.append(ob)

slab('Shell',(0,0,0),(.45,.059,.62),shell,.033)
slab('Edge',(0,-.027,0),(.438,.018,.608),rim,.026)
slab('Screen',(0,-.039,0),(.397,.015,.550),glass,.021)
for i,width in enumerate([.247,.15,.21,.11]):
    slab(f'Mark {i+1}',((width-.247)*.5,-.049,.1-i*.055),(width,.002,.011),ink,.001)

# Tilt the glass toward the character while preserving the wrist-mounted grip.
device.matrix_world=Matrix.Translation(center) @ Matrix.Rotation(math.radians(-22),4,'X')

# The original file is never written. Keep original actions for reference in the derived source.
rig.animation_data.action=actions[0]
scene.frame_set(1)
bpy.context.preferences.filepaths.save_version=0
bpy.ops.wm.save_as_mainfile(filepath=str(out/'workspace-detective.blend'),copy=True,compress=True)
# Exclude old actions from the donor export. Full variants retain the protected base animation data.
for action in list(bpy.data.actions):
    if action not in actions:
        bpy.data.actions.remove(action)
bpy.ops.object.select_all(action='DESELECT')
for ob in [rig,device,*parts]:
    ob.select_set(True)
bpy.context.view_layer.objects.active=rig
bpy.ops.export_scene.gltf(filepath=str(out/'workspace-donor.glb'),export_format='GLB',use_selection=True,
                          export_animation_mode='ACTIONS',export_anim_single_armature=True,
                          export_optimize_animation_size=True,export_anim_slide_to_zero=True)
