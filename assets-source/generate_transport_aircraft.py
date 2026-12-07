"""Transport aircraft family: 3x-7x copies of the base aircraft parts (transport-parts-spec.json says
which), plus two parts of their own: the constant-chord inner wing and the engine pylon.
Run AFTER generate_parts.py with
  blender --background --python assets-source/generate_transport_aircraft.py
"""
import os, sys, json, math
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from nemonaut_kit import *
from nemonaut_family import *

reset_scene()
with open(os.path.join(ROOT, 'assets-source', 'transport-parts-spec.json')) as f:
    spec = json.load(f)
for ident, item in spec.items():
    if 'generator' in item:
        continue  # Modelled by its own generator (generate_turbofans.py).
    if ident == 'transportWingRoot':
        # Full-chord inner wing: the same section at both ends, so that sections mate without a step.
        wing_like(ident, item['size'], [(-7, 5.6, 11.2, .84), (-3.5, 5.6, 11.2, .84), (0, 5.6, 11.2, .84), (3.5, 5.6, 11.2, .84),
                                        (7, 5.6, 11.2, .84)], 12, round_tip=False).export()
    elif ident == 'enginePylon':
        # Structural block between wing and nacelle: chamfered, an access door on each side.
        p = Part(ident, item['size'])
        p.box((0, 0, 0), (1.476, 1.5, 1.476), white, .12)
        for a in angles(4):
            p.pad(Flat(polar(a, .738, 0).translation, polar(a).col[0].xyz, (0, 1, 0)), 0, 0, .8, .9, dark, lift=.012, corner=.08)
        p.export()
    else:
        scaled_copy(ident, item['source'], item['scale'], axial=item.get('axialScale'))
# Streamlined engine pylon (catalog part pylonFaired, 0.5 x 4.8 x 1.3 m): a symmetric section 10 % thick with
# a rounded nose (+Y) and a sharp tail, standing between the wing (top, +Z) and the nacelle (bottom, -Z).
p = Part('pylonFaired', (.5, 4.8, 1.3))
def section(z, n=14):
    upper = []
    for i in range(n + 1):
        u = (1 - math.cos(math.pi * i / n)) / 2
        t = 5 * .10426 * (.2969 * math.sqrt(u) - .126 * u - .3516 * u ** 2 + .2843 * u ** 3 - .1036 * u ** 4)
        upper.append((t * 4.8, 2.4 - 4.8 * u, z))
    lower = [(-x, y, z) for x, y, z in reversed(upper[1:-1])]
    return upper + lower
p.loft([section(-.65), section(.65)], white)
# An access panel on each side and a dark seam where the pylon meets the wing.
for side in (-1, 1):
    p.box((side * .2, -.3, 0), (.02, 1.4, .7), dark, .004)
p.box((0, .2, .62), (.3, 3.0, .06), dark, .004)
pylon = p.export()
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(ROOT, 'assets-source', 'transport-aircraft.blend'))
print('COMPLETE transport aircraft: %d' % len(spec))
