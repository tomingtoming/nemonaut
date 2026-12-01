"""Six-axis cold-gas thruster block: one bell on each face of a compact reservoir.
Run with  blender --background --python assets-source/generate_rcs.py
The game draws each plume at the centre of a face of the 0.48 m box: every bell must open exactly there.
"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from nemonaut_kit import *

reset_scene()
ivory = material('Ceramic thermal housing', (.79, .81, .75), .15, .4)
steel = material('Titanium nozzle rims', (.32, .38, .43), .85, .27)
dark = material('Recessed graphite chambers', (.018, .025, .032), .3, .6)
orange = material('Propellant service markings', (.93, .24, .035), .25, .38)

p = Part('rcs', (.48, .48, .48))
p.box((0, 0, 0), (.3, .3, .3), ivory, .035)
p.box((0, 0, 0), (.304, .05, .304), orange, .034)
for axis in ((1, 0, 0), (0, 1, 0), (0, 0, 1)):
    for sign in (1, -1):
        frame = along(Vector(axis) * sign)
        # Standoff plate on four bolts, valve body, bell with wall thickness, dark chamber inside.
        p.box((0, .153, 0), (.19, .012, .19), steel, .005, at=frame)
        for a in angles(4, math.pi / 4):
            p.cyl((.105 * math.cos(a), .162, .105 * math.sin(a)), .011, .008, dark, 6, at=frame, flat=True)
        p.lathe([(.158, .05), (.172, .05, .004), (.176, .034), (.19, .034), (.215, .058), (.24, .08), (.24, .072),
                 (.214, .05), (.19, .026)], steel, 16, (False, False), at=frame)
        p.lathe([(.19, .026), (.184, .016), (.184, 0)], dark, 16, (False, False), at=frame, flip=True)
# Mounting frame on -Y: four legs to a foot frame in the box face, around that side's bell. The block is
# attached by this face, so the foot (not the nozzle rim) meets the skin.
for x in (-.105, .105):
    for z in (-.105, .105):
        p.box((x, -.19, z), (.034, .1, .034), steel, .006)
    p.box((x, -.231, 0), (.034, .018, .244), steel, .005)
    p.box((0, -.231, x), (.176, .018, .034), steel, .005)
p.export()
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(ROOT, 'assets-source', 'rcs-block.blend'))
