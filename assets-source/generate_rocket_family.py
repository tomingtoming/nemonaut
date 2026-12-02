"""Original 0.625 / 1.25 / 2.5 m rocket family: tanks, adapters, separation rings, sea-level and vacuum
engines. Run with  blender --background --python assets-source/generate_rocket_family.py
The builders are shared with the 1.25 m parts of generate_parts.py (nemonaut_family.py).
NEMONAUT_ONLY=tankSmall,... limits the run; NEMONAUT_PREVIEW=1 also renders the contact sheet.
"""
import os, sys, json
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from nemonaut_kit import *
from nemonaut_family import *

reset_scene()
ONLY = set(filter(None, os.environ.get('NEMONAUT_ONLY', '').split(',')))
builders = {
    'tankSmall': lambda: build_tank('tankSmall', .625, 1),
    'tankLarge': lambda: build_tank('tankLarge', 2.5, 4),
    'adapterSmall': lambda: build_adapter('adapterSmall', .625, 1.25, .6),
    'adapterLarge': lambda: build_adapter('adapterLarge', 1.25, 2.5, 1),
    'decouplerSmall': lambda: build_decoupler('decouplerSmall', .625, .16),
    'decouplerLarge': lambda: build_decoupler('decouplerLarge', 2.5, .32),
}
for suffix, diameter, sea, vacuum in [('Small', .625, .8, 1), ('Medium', 1.25, 1.4, 1.8), ('Large', 2.5, 2.4, 3)]:
    # A short, narrow sea-level bell against a tall vacuum bell with a radiative extension; both pivot
    # about the throat at 0.15 of their height (the catalogue's gimbalPivot).
    builders['engineSea' + suffix] = lambda d=diameter, h=sea, s=suffix: build_engine('engineSea' + s, d, h, .66, False, .15 * h)
    builders['engineVac' + suffix] = lambda d=diameter, h=vacuum, s=suffix: build_engine('engineVac' + s, d, h, .94, True, .15 * h)
# Geometry ahead of their catalogue entries: the 3.75 m engines and the solid boosters.
builders['engineSeaXL'] = lambda: build_engine('engineSeaXL', 3.75, 3.6, .66, False, .54)
builders['engineVacXL'] = lambda: build_engine('engineVacXL', 3.75, 4.5, .94, True, .675)
for ident_, d_, h_ in (('srbSmall', .625, 3), ('srbMedium', 1.25, 6), ('srbLarge', 2.5, 12)):
    # Only the 2.5 m booster steers (6 degrees, as large real boosters do); the smaller ones are fixed.
    builders[ident_] = lambda i=ident_, d=d_, h=h_: build_srb(i, d, h, gimbal=(i == 'srbLarge'))
parts = {ident: build().export() for ident, build in builders.items() if not ONLY or ident in ONLY}
if not ONLY:
    with open(os.path.join(OUT, 'rocket-family-manifest.json'), 'w') as f:
        json.dump({ident: {'dimensions': list(builders[ident]().size), 'file': ident + '.glb'} for ident in parts}, f, indent=2)
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(ROOT, 'assets-source', 'rocket-family.blend'))
studio_render(os.path.join(ROOT, 'artifacts', 'rocket-family165.png'),
              [(objects, ((i % 4 - 1.5) * 4, (i // 4 - 1) * 5, 2.3), ident) for i, (ident, objects) in enumerate(parts.items())],
              ortho=21, eye=(9, -18, 19), resolution=(1500, 1100))
print('COMPLETE rocket family: %d' % len(parts))
