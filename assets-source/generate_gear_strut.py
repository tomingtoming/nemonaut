"""Landing-gear strut the game draws between a wheel and the body it hangs from (gear-strut.glb).
Run with  blender --background --python assets-source/generate_gear_strut.py
Convention (src/part-visuals.ts): the model is one unit long (Y from -0.5, the wheel's axle, to +0.5, the
top) and modelled in units of the strut's WIDTH (0.12 m x the wheel's scale). The game scales the whole
model by (width, length, width) and then gives the nodes StrutTop and StrutFork the Y scale width/length,
so both ends keep their proportions (their origins are the two ends) and only StrutTube stretches.
The fork's arms lie along X, the wheel's axle; a wheel of the base size is 2.8 widths wide and 5.8 across.
"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from nemonaut_kit import *

reset_scene()
M = family_materials()
white, dark, silver = M['white'], M['dark'], M['silver']
p = Part('gear-strut', (4.3, 1, 1.2), 'StrutTube', origins={'StrutTop': (0, .5, 0), 'StrutFork': (0, -.5, 0)})
# Oleo: painted cylinder over the upper half, gland nut, polished piston below.
p.lathe([(-.02, .36), (.5, .36)], white, 16, (False, False))
p.lathe([(-.05, .2), (-.05, .4), (-.02, .4), (-.02, .36)], dark, 16, (False, False))
p.lathe([(-.5, .22), (-.05, .22)], silver, 12, (False, False))
# Top fitting (heights in widths below the top): mounting plate, trunnion, collar.
T_ = 'StrutTop'
p.box((0, .5 - .08, 0), (1.5, .16, 1.2), dark, .04, node=T_)
p.cyl((0, .5 - .45, 0), .3, 1.7, silver, 12, .05, 'X', node=T_)
p.lathe([(.5 - 1.3, .36), (.5 - 1.2, .46, .03), (.5 - .16, .46)], white, 16, (False, False), node=T_)
# Fork (heights in widths above the axle): crown over the tyre, two arms, axle with caps, torque link.
F = 'StrutFork'
p.box((0, -.5 + 3.5, 0), (4.1, .55, .9), white, .12, node=F)
for x in (-1.82, 1.82):
    p.box((x, -.5 + 1.72, 0), (.34, 3.5, .7), white, .1, node=F)
    p.cyl((x * 1.1, -.5, 0), .3, .22, dark, 10, .04, 'X', node=F)
p.cyl((0, -.5, 0), .2, 4.1, silver, 10, 0, 'X', node=F)
p.lathe([(-.5 + 3.75, .3), (-.5 + 4.6, .3)], dark, 12, (False, False), node=F)
for z, y in ((.55, 4.2), (.9, 5.1)):
    p.tube((0, -.5 + 3.7, .4), (0, -.5 + 4.45, .85), .09, silver, 6, node=F)
    p.tube((0, -.5 + 4.45, .85), (0, -.5 + 5.2, .4), .09, silver, 6, node=F)
p.export(fit=False)
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(ROOT, 'assets-source', 'gear-strut.blend'))
