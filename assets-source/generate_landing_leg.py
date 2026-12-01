"""LL-16 fixed landing leg: oleo strut with a gas reservoir, torque links and a swivelling foot pad.
Run with  blender --background --python assets-source/generate_landing_leg.py
Game coordinates: +Y up, mount flange on top, 0.65 x 1.6 x 0.65 m.
"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from nemonaut_kit import *

reset_scene()
ivory = material('LL thermal ivory', (.80, .82, .77), .2)
metal = material('LL polished piston', (.42, .48, .53), .85, .22)
dark = material('LL pad tread', (.045, .055, .06), .25, .7)
orange = material('LL travel marks', (.95, .24, .035), .2)

p = Part('landingLeg', (.65, 1.6, .65))
# Mount: flange with its bolt circle, a gusseted socket.
p.flange(.8, .19, metal, .04, 1, 24, .13, 6, metal)
p.lathe([(.66, .118), (.7, .15, .012), (.745, .15)], ivory, 24, (False, False))
for a in angles(4, math.pi / 4):
    p.prism([(0, 0), (.058, .1), (0, .1)], .016, metal, at=polar(a, .112, .645) @ turn('Y', -math.pi / 2))
# Housing: sleeve with two clamp bands and the gland nut; gas reservoir strapped to its side.
p.lathe([(.07, .1), (.07, .124, .008), (.12, .124, .008), (.12, .112), (.3, .112), (.3, .12, .004), (.34, .12, .004), (.34, .112),
         (.52, .112), (.52, .12, .004), (.56, .12, .004), (.56, .112), (.66, .112)], ivory, 24, (False, False))
p.lathe([(.05, .064), (.05, .1, .006), (.07, .1)], dark, 24, (False, False))
p.lathe([(.2, 0), (.2, .042, .012), (.6, .042, .012), (.6, 0)], ivory, 12, at=move(0, 0, -.158))
for y in (.32, .54):
    p.box((0, y, -.15), (.11, .03, .1), metal, .008)
p.pipe([(0, .6, -.158), (0, .64, -.158), (0, .68, -.1)], .012, metal, 6, bend=.02, cap=(False, False))
# Piston with its travel marks.
p.lathe([(-.6, .06), (.05, .06)], metal, 16, (False, False))
for y in (-.08, -.16, -.24):
    p.lathe([(y - .011, .061), (y + .011, .061)], orange, 16, (False, False))
# Torque links on the front: two forked arms meeting at a knee.
for sign, y_lug in ((1, .1), (-1, -.5)):
    knee = Vector((0, -.2, .27))
    lug = Vector((0, y_lug, .105))
    for x in (-.035, .035):
        p.tube(lug + Vector((x, 0, 0)), knee + Vector((x * .5, 0, 0)), .014, metal, 6)
    p.cyl(tuple(lug), .02, .1, dark, 8, .004, 'X')
p.cyl((0, -.2, .27), .022, .06, dark, 8, .004, 'X')
p.lathe([(-.53, .061), (-.53, .085, .006), (-.47, .085, .006), (-.47, .061)], ivory, 16, (False, False))
# Foot: ball joint, dished pad with ribs, tread.
p.sphere((0, -.615, 0), (.095, .075, .095), ivory, 16, 6)
p.lathe([(-.72, .31), (-.705, .31, .006), (-.655, .11, .01), (-.635, .085)], metal, 32, (False, False), flip=False)
p.lathe([(-.8, .3), (-.785, .325, .006), (-.735, .325, .006), (-.72, .31)], dark, 32, (True, False))
for a in angles(8, math.pi / 8):
    p.prism([(0, 0), (.19, 0), (0, .05)], .012, metal, at=polar(a, .1, -.712) @ turn('Y', -math.pi / 2))
p.bolts(.27, -.711, 8, orange, .012)
# Mounting bracket on -Z (the side that faces the body): a saddle plate on two rails that straddle a
# curved skin, carried by two arms from the housing, and a long stay down to the foot collar.
p.box((0, .42, -.305), (.3, .56, .022), metal, .008)
for x in (-.125, .125):
    p.box((x, .42, -.318), (.03, .56, .014), dark, .004)
    for y in (.6, .24):
        p.tube((x * .6, y, -.09), (x * .8, y + .02, -.3), .02, ivory, 6)
    p.tube((x * .5, -.5, -.07), (x * .8, .18, -.3), .016, metal, 6)
p.export()
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(ROOT, 'assets-source', 'landing-leg.blend'))
