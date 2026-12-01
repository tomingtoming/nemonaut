"""Engine shroud: the interstage the game draws round an engine that stands on a decoupler or adapter.
Unit diameter and unit height, open at both ends; scaled to each engine at runtime (so the heights below
stretch 0.8x-3x and are kept flat). Run with  blender --background --python assets-source/generate_engine_shroud.py
Family language: skin at 0.955 R, flush with the tanks' skin; a thin flange at each end just proud of the
nominal radius (tests want the sleeve marginally wider than the engine); stringers between ring frames.
A vacuum bell (0.94 R at rest) clears the 0.947 R inside; a gimballed one would not: the game locks the
gimbal while the shroud is on.
"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from nemonaut_kit import *

reset_scene()
white = material('Ivory shroud panels', (.81, .82, .76), .15, .48)
metal = material('Shroud flange aluminium', (.42, .48, .49), .7, .48)
dark = material('Panel joints', (.13, .17, .18), 0, .48)

p = Part('engine-shroud', (1.003, 1, 1.003))
n, skin, inner, rim = 64, .4775, .4735, .5015
p.lathe([(-.5, inner), (-.5, skin), (.5, skin), (.5, inner), (-.5, inner)], white, n)
for sign in (1, -1):
    y = sign * .5
    p.lathe([(y, inner), (y, rim - .002), (y - sign * .002, rim), (y - sign * .011, rim), (y - sign * .013, skin),
             (y - sign * .013, inner), (y, inner)], metal, n)
for y in (-.2, .2):
    p.lathe([(y - .007, skin), (y - .005, .491), (y + .005, .491), (y + .007, skin)], metal, n, (False, False))
for a in angles(32, math.pi / 32):
    c, s = math.cos(a), math.sin(a)
    for y0, y1 in ((-.485, -.21), (-.19, .19), (.21, .485)):
        p.strip([(skin * c, y0, skin * s), (skin * c, y1, skin * s)], .011, .011, white, [(c, 0, s)] * 2, taper=False)
for a in angles(4):
    c, s = math.cos(a), math.sin(a)
    p.strip([(skin * c, -.487, skin * s), (skin * c, .487, skin * s)], .006, .013, dark, [(c, 0, s)] * 2, taper=False)
p.export(fit=False)
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(ROOT, 'assets-source', 'engine-shroud.blend'))
