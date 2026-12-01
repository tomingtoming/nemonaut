"""Transport aircraft family: 3x-7x copies of the base aircraft parts (transport-parts-spec.json says
which), plus two parts of their own: the constant-chord inner wing and the engine pylon.
Run AFTER generate_parts.py with
  blender --background --python assets-source/generate_transport_aircraft.py
"""
import os, sys, json
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from nemonaut_kit import *
from nemonaut_family import *

reset_scene()
with open(os.path.join(ROOT, 'assets-source', 'transport-parts-spec.json')) as f:
    spec = json.load(f)
for ident, item in spec.items():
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
        scaled_copy(ident, item['source'], item['scale'])
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(ROOT, 'assets-source', 'transport-aircraft.blend'))
print('COMPLETE transport aircraft: %d' % len(spec))
