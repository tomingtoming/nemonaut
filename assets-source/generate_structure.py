"""Gap-filling structural parts: nose and tail cones, the 3.75 m and 6 m adapters and separation rings,
booms, a long girder and a deck panel. Run with  blender --background --python assets-source/generate_structure.py
All on the family builders (nemonaut_family.py); stack parts end in THE interface of their diameter.
"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from nemonaut_kit import *
from nemonaut_family import *

reset_scene()
ONLY = set(filter(None, os.environ.get('NEMONAUT_ONLY', '').split(',')))


def boom(ident, length):
    """Thin strut: a tube between two square end pads (0.12 m), tapered sockets."""
    p = Part(ident, (.12, length, .12))
    for sign in (1, -1):
        p.box((0, sign * (length / 2 - .012), 0), (.12, .024, .12), silver, .006)
        # Ball joint behind the pad: the strut looks attached at any angle to a skin.
        p.sphere((0, sign * (length / 2 - .06), 0), (.06, .06, .06), silver, 12, 6)
        p.lathe([(0, .04), (.03, .04, .006), (.09, .032)], dark, 12, (False, False),
                at=move(0, sign * (length / 2 - .024), 0) @ turn('X', 0 if sign < 0 else math.pi))
    p.lathe([(-length / 2 + .1, .03), (length / 2 - .1, .03)], white, 12, (False, False))
    return p


def girder(ident, length, bays):
    """Square lattice girder of 1 m bays: node blocks, longerons, battens, one zigzag diagonal per face."""
    p = Part(ident, (1, length, 1))
    e, node = .455, .09
    ys = [-length / 2 + .045 + (length - .09) * i / bays for i in range(bays + 1)]
    for y in ys:
        for a in (-e, e):
            for b in (-e, e):
                p.box((a, y, b), (node, node, node), silver, .014)
            p.tube((-e, y, a), (e, y, a), .026, dark, 8, cap=(False, False))
            p.tube((a, y, -e), (a, y, e), .026, dark, 8, cap=(False, False))
    for a in (-e, e):
        for b in (-e, e):
            p.tube((a, ys[0], b), (a, ys[-1], b), .03, silver, 8, cap=(False, False))
    for k, (y0, y1) in enumerate(zip(ys, ys[1:])):
        for i, (a, b) in enumerate([((-e, -e), (e, -e)), ((e, -e), (e, e)), ((e, e), (-e, e)), ((-e, e), (-e, -e))]):
            lo, hi = (y0, y1) if (i + k) % 2 == 0 else (y1, y0)
            p.tube((a[0], lo, a[1]), (b[0], hi, b[1]), .02, silver, 6, cap=(False, False))
            mid = ((a[0] + b[0]) / 2, (y0 + y1) / 2, (a[1] + b[1]) / 2)
            p.box(mid, (.3 if a[1] == b[1] else .03, .3, .03 if a[1] == b[1] else .3), dark, .008)
    for y in (ys[0], ys[-1]):
        # Closed node plate at each end: equipment and round skins have a face to meet.
        p.box((0, y, 0), (.84, .03, .84), dark, .01)
    return p


def panel(ident):
    """Deck panel 2 x 2 x 0.1 m: a skin on an edge frame with stiffeners underneath (local -Y)."""
    p = Part(ident, (2, .1, 2))
    p.box((0, .03, 0), (2, .04, 2), white, .008)
    for a in (-.97, .97):
        p.box((a, -.01, 0), (.06, .08, 2), silver, .008)
        p.box((0, -.01, a), (1.88, .08, .06), silver, .008)
    for a in (-.5, 0, .5):
        p.box((a, -.015, 0), (.04, .07, 1.88), dark, .006)
        p.box((0, -.015, a), (1.88, .07, .04), dark, .006)
    return p


builders = {
    'noseSmall': lambda: build_nose('noseSmall', .625, .5),
    'noseLarge': lambda: build_nose('noseLarge', 2.5, 2),
    'tailCone': lambda: build_nose('tailCone', 1.25, 1.5, tail=True),
    'adapterXL': lambda: build_adapter('adapterXL', 2.5, 3.75, 1.25),
    'adapterXXL': lambda: build_adapter('adapterXXL', 3.75, 6, 2),
    'adapterNacelle': lambda: build_adapter('adapterNacelle', 1.875, 3.75, 1.5),
    'decouplerXL': lambda: build_decoupler('decouplerXL', 3.75, .4),
    'decouplerXXL': lambda: build_decoupler('decouplerXXL', 6, .5),
    'boom1': lambda: boom('boom1', 1),
    'boom2': lambda: boom('boom2', 2),
    'boom4': lambda: boom('boom4', 4),
    'girder': lambda: girder('girder', 4, 4),
    'deckPanel': lambda: panel('deckPanel'),
}
parts = {ident: build().export() for ident, build in builders.items() if not ONLY or ident in ONLY}
if not ONLY:
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(ROOT, 'assets-source', 'structure.blend'))
print('COMPLETE structure: %d' % len(parts))
