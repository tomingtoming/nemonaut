"""Large modular vehicle family: 3x and 4x copies of the base aircraft and marine parts
(large-parts-spec.json says which). Run AFTER generate_parts.py with
  blender --background --python assets-source/generate_large_vehicles.py
"""
import os, sys, json
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from nemonaut_kit import *

reset_scene()
with open(os.path.join(ROOT, 'assets-source', 'large-parts-spec.json')) as f:
    spec = json.load(f)
for ident, item in spec.items():
    if 'generator' in item:
        continue  # Modelled by its own generator (generate_turbofans.py).
    # The screw keeps its historical node name; the game finds the rotor by the blades' material.
    scaled_copy(ident, item['source'], item['scale'], 'GimbalNozzle' if ident == 'propellerLarge' else None,
                item.get('axialScale'))
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(ROOT, 'assets-source', 'large-vehicles.blend'))
print('COMPLETE large vehicles: %d' % len(spec))
