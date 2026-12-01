"""Recovery parachute: the packed canister (a catalogue part, 0.8 x 0.4 x 0.8 m) and the deployed 24-gore
canopy the game shows above it (parachute-open.glb: apex 12 m above the pack, 14 m across, unscaled).
Run with  blender --background --python assets-source/generate_parachute.py
"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from nemonaut_kit import *

reset_scene()
white = material('Woven ivory fabric', (.83, .84, .77))
orange = material('Rescue orange', (.95, .19, .025))
metal = material('Brushed aluminium', (.38, .44, .48), .7)
dark = material('Pack graphite', (.06, .08, .10), .4)

p = Part('parachute', (.8, .4, .8))
n = 32
# The base is the 0.625 m stack flange (it sits on the capsule's top ring); a cone widens to the canister.
p.flange(-.2, .3125, metal, .025, -1, n, .2985, 12, dark)
p.lathe([(-.1625, .2985), (-.11, .375, .01), (.03, .375), (.03, .385, .004), (.075, .385, .004), (.075, .372)], dark, n, (False, False))
p.lathe([(.075, .372), (.08, .4, .004), (.115, .4, .004), (.12, .372)], orange, n, (False, False))
# Soft cover: a quilted dome held down by six straps that meet at the release fitting.
dome = [(.12, .372), (.15, .345), (.175, .28), (.186, .19), (.19, .1)]
p.lathe(dome, white, n, (False, False))
p.lathe([(.19, .1), (.2, .092), (.2, .04), (.19, .03), (.19, 0)], metal, 16, (False, False))
for a in angles(6):
    c, s = math.cos(a), math.sin(a)
    points = [(r * c, y, r * s) for y, r in dome]
    normals = [Vector((c * .5, 1, s * .5)).normalized() if i > 1 else Vector((c, .5, s)).normalized() for i in range(len(dome))]
    p.strip(points, .05, .006, orange, normals, taper=False)
    p.box((0, .1, 0), (.07, .05, .014), metal, .004, at=polar(a, .385, 0))
p.export()

canopy = Part('parachute-open', (14, 12, 14))
gores, rings_, across = 24, 10, 4
radius = 7
lines = []
for gore in range(gores):
    rows = []
    for j in range(rings_ + 1):
        t = .05 + (math.pi / 2 - .05) * j / rings_
        row = []
        for k in range(across + 1):
            u = k / across
            a = TAU * (gore + u) / gores
            # Each gore billows out between its lines, most at the skirt, and the hem is scalloped.
            billow = 1 + .045 * math.sin(math.pi * u) * math.sin(t) ** 2
            r = radius * math.sin(t) * billow
            y = 9 + 3 * math.cos(t) + (.22 * math.sin(math.pi * u) if j == rings_ else 0)
            row.append((r * math.cos(a), y, r * math.sin(a)))
        rows.append(row)
    canopy.loft(rows, orange if gore % 4 < 2 else white, closed=False)
    a = TAU * gore / gores
    canopy.tube((.22 * math.cos(a), .2, .22 * math.sin(a)), (radius * math.cos(a), 9, radius * math.sin(a)), .018, white, 4,
                cap=(False, False))
canopy.torus(radius * math.sin(.05) + .02, .03, 9 + 3 * math.cos(.05), white, 24, 4)
canopy.export(fit=False)
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(ROOT, 'assets-source', 'recovery-parachute.blend'))
print('Recovery pack and 24-gore canopy exported')
