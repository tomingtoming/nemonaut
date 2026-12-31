"""Propellers that electricity turns. An own design: a flat ring motor with cooling fins, its electronics in the cone behind it,
three slender blades of carbon with painted tips.
  airscrewElectric       2 m disc
  airscrewElectricLarge  4 m disc: the same motor over a reduction gear, long broad blades that turn slowly
Run with  blender --background --python assets-source/generate_hero_electric.py
Node ScrewBlades turns about the part's Y. Aft (-Y) a flange of 0.625 m, on the belly (-Z) a saddle for a wing or a pylon.
"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from nemonaut_hero import *

reset_scene()
TAU = 2 * math.pi


def blades(p, R, hub, y, pitch, chord, thick, stripe):
    """Three blades of helical pitch (metres a turn); `chord` at the root, the widest place and the tip."""
    stations = [0, .06, .16, .3, .45, .6, .75, .86, .90, .96, 1] if p.fine else [0, .3, .65, .86, .90, 1]
    sec = aerofoil(8 if p.fine else 3, .08)
    for a0 in angles(3):
        rings = []
        for t in stations:
            r = hub + (R - .002 - hub) * t
            c = chord[0] + (chord[1] - chord[0]) * math.sin(min(1, t / .35) * math.pi / 2) if t < .35 else chord[1] + (chord[2] - chord[1]) * ((t - .35) / .65) ** 1.6
            if t == 1:
                c *= .45
            beta = math.atan2(pitch, TAU * max(r, .22 * R))
            th = c * (.62 * max(0, 1 - t / .2) ** 1.5 + .075)
            ring = []
            for u, w in sec:
                x, nrm = (.38 - u) * c, w * th + .035 * c * (1 - (2 * u - 1) ** 2) * min(1, 5 * t)
                s_ = x * math.cos(beta) - nrm * math.sin(beta)
                ring.append(Vector((r * math.cos(a0) - s_ * math.sin(a0), y + x * math.sin(beta) + nrm * math.cos(beta), r * math.sin(a0) + s_ * math.cos(a0))))
            rings.append(ring)
        k = next(i for i, t in enumerate(stations) if t >= .86)
        p.loft(rings[:k + 1], 'carbon', (True, False))
        p.loft(rings[k:k + 2], 'white', (False, False))
        p.loft(rings[k + 1:], 'accent', (False, True))


def electric(ident, level, R, chord, pitch, gear):
    p = Hero(ident, (2 * R, .8, 2 * R), None, level)
    n = p.seg(56)
    # Flange, cone with the electronics, waist.
    p.lathe([(-.4, 0), (-.4, .3095, .002), (-.372, .3125, .003), (-.36, .3095, .003), (-.355, .292)], 'aluminium', n, (False, False))
    p.lathe([(-.356, .294), (-.30, .294, .01), (-.12, .262, .05), (-.085, .262)], 'gloss', n, (False, False))
    if p.fine:
        p.bolts(.302, -.36, 18, 'steel', .007)
        p.lathe([(-.232, .2845), (-.232, .2865), (-.212, .283), (-.212, .281)], 'accent', n, (False, False))
    # The motor: a flat ring, its fins, and the lid that turns with the blades.
    top = .14
    ribs = [(-.085, .20), (-.085, .245)]
    for i in range(9 if p.fine else 3):
        y, h = (-.075 + .021 * i, .009) if p.fine else (-.07 + .065 * i, .03)
        ribs += [(y, .245), (y + .001, .286), (y + h, .286), (y + h + .001, .245)]
    p.lathe([*ribs, (top - .012, .245), (top, .235, .006), (top, .12)], 'anodBlack', n, (False, False))
    if gear:
        p.lathe([(top - .001, .17), (top + .012, .165, .004), (top + .05, .15, .012), (top + .052, .07)], 'cast', n, (False, False))
        if p.fine:
            p.bolts(.155, top + .008, 10, 'steel', .008)
    # Three thick cables from the electronics to the motor.
    for a in (math.pi / 2 - .34, math.pi / 2, math.pi / 2 + .34):
        at = lambda r, y: (r * math.cos(a), y, r * math.sin(a))
        p.pipe([at(.272, -.20), at(.306, -.15), at(.306, -.10), at(.27, -.045)], .011, 'yellow', 10 if p.fine else 5, None, ('gland', 'gland'))
    # The saddle.
    p.box((0, -.215, -.288), (.17, .25, .049), 'aluminium', .008)
    if p.fine:
        for x in (-.062, .062):
            for y in (-.31, -.215, -.12):
                p.bolt(move(x, y, -.264) @ turn('X', 0) @ turn('X', math.pi / 2), .008)
        for s in (-1, 1):
            with p.at(polar(math.pi / 2 + s * 1.3, 0, 0)):
                p.box((0, -.235, .284), (.10, .055, .006), 'tag', .001)
    y = top + (.10 if gear else .085)
    with p.node('ScrewBlades'):
        p.lathe([(top + (.053 if gear else .002), .05), (top + (.053 if gear else .002), .105, .004), (y + .05, .105, .02), (.31, .088, .04), (.375, .048, .03), (.3995, 0)], 'chrome', p.seg(40), (False, False))
        for a in angles(3):
            q = (math.cos(a), 0, math.sin(a))
            p.taper([(q[0] * .06, y, q[2] * .06), (q[0] * .17, y, q[2] * .17)], [.036, .034], 'steel', 14 if p.fine else 7)
        blades(p, R, .13, y, pitch, chord, .1, True)
        for c in ((R, y, 0), (-R, y, 0), (0, y, R), (0, y, -R)):
            p.box([v - math.copysign(.0004, v) if i != 1 and v else v for i, v in enumerate(c)], (.0008,) * 3, 'carbon', 0)
    return p


build_all({
    'airscrewElectric': lambda ident, level: electric(ident, level, 1.0, (.085, .135, .06), 1.0, False),
    'airscrewElectricLarge': lambda ident, level: electric(ident, level, 2.0, (.11, .27, .11), 1.9, True)
})
