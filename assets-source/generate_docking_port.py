"""DP-12 docking port: flanged housing, capture ring with a face seal and three latches, hatch with a
hand wheel. Run with  blender --background --python assets-source/generate_docking_port.py
Game +Y is the mating face (flat, at +0.121 m); the rear flange is the 1.25 m stack joint.
"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from nemonaut_kit import *

reset_scene()
white = material('Thermal ivory', (.8, .82, .77), .15)
metal = material('Machined capture ring', (.4, .46, .5), .85, .25)
dark = material('Pressure seal rubber', (.025, .035, .04), .1, .7)
orange = material('Dock alignment markings', (.95, .23, .025), .25)

p = Part('dockingPort', (1.25, .242, 1.25))
n, top = 48, .121
p.flange(-.121, .625, metal, .035, -1, n, .585, 16, dark)
p.lathe([(-.07, .585), (.02, .585, .02), (.05, .54)], white, n, (False, False))
p.lathe([(.05, .54), (.05, .505)], dark, n, (False, False))
# Capture ring: its flat top is the mating plane, with the face seal let into it.
p.lathe([(.04, .505), (top - .008, .505), (top, .497), (top, .478)], metal, n, (False, False))
p.lathe([(top, .478), (top, .446)], dark, n, (False, False))
p.lathe([(top, .446), (top, .425), (top - .008, .417), (.06, .417)], metal, n, (False, False))
# Tunnel: recessed dark throat, the hatch with a rim, a hub and a three-spoke hand wheel.
p.lathe([(.06, .417), (.06, .36)], dark, n, (False, False))
p.lathe([(.06, .36), (.085, .35, .006), (.085, .3), (.075, .29), (.075, .08), (.095, .07, .005), (.095, 0)], metal, n, (False, False))
p.torus(.17, .011, .104, metal, 24, 6)
for a in angles(3, math.pi / 6):
    p.tube((.06 * math.cos(a), .098, .06 * math.sin(a)), (.17 * math.cos(a), .104, .17 * math.sin(a)), .008, metal, 6)
for a in angles(3, math.pi / 2):
    # Latch housings on the deck between ring and rim, an alignment mark outside each.
    p.box((0, .068, 0), (.13, .05, .07), metal, .01, at=polar(a, .545, 0))
    p.box((0, .034, 0), (.08, .012, .03), orange, .003, at=polar(a, .575, 0) @ turn('X', math.radians(-33)))
for a in angles(12, math.pi / 12):
    p.box((0, .047, 0), (.012, .02, .05), metal, 0, at=polar(a, .55, 0) @ turn('X', math.radians(-33)))
p.export()
# The 0.625 m port is the same port at half scale: it fits the capsule's top flange.
scaled_copy('dockingPortSmall', 'dockingPort', .5)
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(ROOT, 'assets-source', 'docking-port.blend'))
