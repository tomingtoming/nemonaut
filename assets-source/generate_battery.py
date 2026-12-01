"""BP-1000 radial battery: finned case on two mounting shoes, sealed lid with terminals and a handle.
Run with  blender --background --python assets-source/generate_battery.py
Game coordinates: 0.8 x 0.3 x 0.5 m, +Y is the lid.
"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from nemonaut_kit import *

reset_scene()
ivory = material('Ceramic white insulation', (.79, .82, .77), .25)
dark = material('Graphite case and gasket', (.035, .05, .055), .3)
steel = material('Brushed mounting hardware', (.35, .42, .45), .8, .25)
yellow = material('Electrical safety ochre', (.95, .52, .045), .15)
red = material('Positive terminal insulator', (.55, .045, .025), .1)

p = Part('battery', (.8, .3, .5))
p.box((0, -.025, 0), (.72, .19, .44), dark, .02)
p.box((0, .095, 0), (.735, .05, .455), ivory, .014)
for x in (-.34, .34):
    p.box((x, -.1325, 0), (.12, .035, .5), steel, .008)
    for z in (-.218, .218):
        p.cyl((x, -.111, z), .016, .012, dark, 6, flat=True)
for i in range(8):
    x = (i - 3.5) * .068
    for z in (-.224, .224):
        p.box((x, -.03, z), (.022, .13, .02), steel, .005)
for x in (-.31, .31):
    for z in (-.185, .185):
        p.cyl((x, .123, z), .012, .008, steel, 6, flat=True)
for x, insulator in ((-.25, red), (.25, dark)):
    p.lathe([(.118, .034), (.134, .034, .004), (.14, .022), (.14, .014)], insulator, 12, (False, False), at=move(x, 0, -.12))
    p.lathe([(.14, .014), (.15, .014, .003), (.15, 0)], steel, 8, (False, False), at=move(x, 0, -.12))
lid = Flat((0, .12, 0), (1, 0, 0), (0, 0, -1))
p.pad(lid, 0, -.06, .3, .13, yellow, lift=.004, corner=.012, chamfer=.002)
p.pipe([(-.12, .118, .14), (-.12, .14, .14), (.12, .14, .14), (.12, .118, .14)], .009, steel, 6, bend=.018, cap=(False, False))
p.export()
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(ROOT, 'assets-source', 'battery.blend'))
