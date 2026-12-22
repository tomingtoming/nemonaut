"""Marine structure: bow and stern sections on the hull interface (nemonaut_family.HULL_MIDSHIP), ballast
keel, deckhouse, 2.5 m pressure hull, sail and the small float. Run AFTER generate_parts.py with
  blender --background --python assets-source/generate_marine.py
Axes as the pontoon: +Y the bow, +Z the deck.
"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from nemonaut_kit import *
from nemonaut_family import *

reset_scene()
W, KEEL, CHINE, DECK = HULL_MIDSHIP


def hull_end(ident, bow):
    """6 m hull end: the midship section at the joint face (-Y for the bow, +Y for the stern)."""
    p = Part(ident, (4, 6, 3.2))
    rings = []
    stations = [(0, 1, 1, 1, 1), (.25, 1, 1, 1, 1), (.5, .93, .98, .9, 1), (.7, .76, .9, .62, .99), (.86, .5, .7, .2, .97),
                (.95, .24, .4, -.25, .95), (1, .02, 0, -.6, .93)] if bow else [
        (0, 1, 1, 1, 1), (.3, 1, 1, 1, 1), (.6, .97, .8, .9, 1), (.85, .9, .5, .6, 1), (1, .84, .3, .35, 1)]
    for t, w, keel, chine, deck in stations:
        y = (-3 + 6 * t) * (1 if bow else -1)
        rings.append(hull_ring(y, W * w, KEEL * keel, CHINE * chine, DECK * deck))
    if not bow:
        rings.reverse()
    p.loft(fair(rings, .4), white, mats=lambda j, i: white)
    sign = 1 if bow else -1
    p.box((0, -sign * .6, DECK + .07), (2.6, 4.2, .14), dark, .03)
    p.box((0, -sign * .6, DECK + .15), (2.2, 3.6, .02), silver, .008)
    for x in (-1.5, 1.5):
        p.box((x, sign * .4, DECK + .06), (.12, .5, .12), silver, .02)
    p.box((0, -sign * 2.9, 0), (3.6, .12, .3), orange, .02)
    if not bow:
        p.box((0, -2.92, -.5), (.12, .1, 1.6), dark, .02)
    return p


def keel():
    p = Part('keel', (.5, 8, 1.2))
    section = aerofoil(8, .1)
    rings = [[(z * w, 4 - c * 8 * l - off, zz) for c, z in section] for zz, w, l, off in ((.6, .22, 1, 0), (-.2, .2, .9, .4), (-.3, .2, .88, .48))]
    p.loft(rings, dark)
    p.sphere((0, 0, -.38), (.25, 3.4, .22), silver, 12, 8, at=turn('X', 0))
    return p


def deckhouse():
    """Bridge: a stepped superstructure with a band of windows forward, roof rails, a mast and a funnel."""
    p = Part('deckhouse', (4, 4, 3))
    p.box((0, 0, -.9), (4, 4, 1.2), white, .08)
    p.box((0, .3, .25), (3.4, 3, 1.1), white, .08)
    p.box((0, .3, .86), (3.7, 3.3, .12), dark, .04)
    for x in (-1.2, -.4, .4, 1.2):
        p.box((x, 1.81, .32), (.66, .04, .5), blue, .02)
    for sx in (-1, 1):
        for y in (-.5, .4, 1.3):
            p.box((sx * 1.71, y, .32), (.04, .66, .5), blue, .02)
        p.box((sx * 1.2, -1.4, .2), (.5, .5, 1), dark, .1)
    p.lathe([(0, .3), (.75, .26, .03), (.78, .2)], orange, 16, (True, True), at=move(0, -1.2, .72) @ turn('X', math.pi / 2))
    p.tube((0, .8, .9), (0, .8, 1.5), .05, silver, 8)
    p.box((0, .8, 1.3), (1.2, .06, .06), silver, .01)
    p.sphere((0, 1.2, 1.05), (.22, .22, .16), white, 12, 6)
    for x in (-1.9, 1.9):
        p.tube((x, -1.9, -.3), (x, 1.9, -.3), .03, silver, 6)
        for y in (-1.9, 0, 1.9):
            p.tube((x, y, -.3), (x, y, -.02), .025, silver, 6)
    return p


def pressure_hull():
    """2.5 m pressure-hull cylinder on the stack interface: dark skin, external frames, flood grilles."""
    p = Part('pressureHull', (2.5, 4, 2.5))
    n, rs, d = 64, skin_radius(2.5), detail(2.5)
    neck = stack_flanges(p, 2.5, 4)
    y0, y1 = -2 + neck, 2 - neck
    profile = [(y0, rs)]
    for y in (-1.35, -.45, .45, 1.35):
        profile += [(y - .05, rs), (y - .035, rs + .04, .01), (y + .035, rs + .04, .01), (y + .05, rs)]
    profile += [(y1, rs)]
    p.lathe(profile, dark, n, (False, False))
    for y in (-.9, .9):
        p.lathe([(y - .08, rs + .002), (y - .07, rs + .012), (y + .07, rs + .012), (y + .08, rs + .002)], orange, n, (False, False))
    hull = Rev([(-3, rs), (3, rs)])
    for side in (-1, 1):
        for y in (-.9, 0, .9):
            p.grille(hull, -math.pi / 2 + side * .5, y, .5, .3, silver, silver, 5, lift=.02)
    p.pad(hull, math.pi / 2, 0, .7, .7, silver, lift=.03, corner=.34, k=5)
    return p


def sail():
    """Conning tower: a streamlined fin (+Z up, +Y forward) with a bridge coaming, masts and planes' roots."""
    p = Part('sail', (.8, 2.5, 2))
    section = aerofoil(9, .06)
    rings = [[(z * w * 2, 1.25 - c * 2.5 * l - off, zz) for c, z in section]
             for zz, w, l, off in ((-1, .4, 1, 0), (.2, .38, .96, .05), (.62, .36, .9, .12), (.7, .3, .84, .2))]
    p.loft(rings, dark)
    p.box((0, .35, .71), (.3, .7, .03), silver, .01)
    for y, h, r in ((.1, .3, .03), (-.15, .26, .045), (-.45, .2, .025)):
        p.tube((0, y, .7), (0, y, .7 + h), r, silver, 8)
    return p


def hull_mid():
    """Parallel midship block: the hull interface at both ends, 6 m long."""
    p = Part('hullMid', (4, 6, 3.2))
    p.loft([hull_ring(y, W, KEEL, CHINE, DECK) for y in (-3, -1, 1, 3)], white)
    p.box((0, 0, DECK + .07), (2.6, 5.4, .14), dark, .03)
    p.box((0, 0, DECK + .15), (2.2, 4.8, .02), silver, .008)
    for y in (-2.9, 2.9):
        p.box((0, y, 0), (3.6, .12, .3), orange, .02)
    return p


parts = {}
for build in (hull_mid, lambda: hull_end('hullBow', True), lambda: hull_end('hullStern', False), keel, deckhouse, pressure_hull, sail):
    q = build()
    parts[q.ident] = q.export()
scaled_copy('floatSmall', 'pontoon', .5)
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(ROOT, 'assets-source', 'marine.blend'))
print('COMPLETE marine: %d' % (len(parts) + 1))
