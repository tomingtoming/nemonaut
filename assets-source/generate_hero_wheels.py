"""Reaction wheels for the stack: a heavy rim turning in a drum with cut-outs, so that one sees it work. An own design:
  reactionWheelSmall 0.625 m, reactionWheel 1.25 m, reactionWheelLarge 2.5 m across.
Run with  blender --background --python assets-source/generate_hero_wheels.py
Node: Rotor turns about its own Y (src/reaction-wheels.ts). The size is the catalogue's; every end is closed at the full diameter.
"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from nemonaut_hero import *

reset_scene()


def panel(p, r0, r1, y0, y1, a0, a1, m, steps):
    """A piece of the drum's wall: a curved block between two radii, two heights and two angles."""
    verts = [(r * math.cos(a0 + (a1 - a0) * i / steps), y, r * math.sin(a0 + (a1 - a0) * i / steps))
             for i in range(steps + 1) for r, y in ((r1, y0), (r1, y1), (r0, y1), (r0, y0))]
    faces = [(4 * i + a, 4 * i + 4 + a, 4 * i + 4 + b, 4 * i + b) for i in range(steps) for a, b in ((0, 1), (2, 3))]
    faces += [(3, 0, 1, 2), (4 * steps, 4 * steps + 3, 4 * steps + 2, 4 * steps + 1)]
    p.add(verts, faces, m, solid=True, flat=False)


def wheel(ident, width, height, bays):
    def build(ident=ident, level=0):
        p = Hero(ident, (width, height, width), None, level)
        R, H, s = width / 2, height / 2, width / 1.25
        n = (88 if p.fine else 40) if s > 1 else (72 if p.fine else 32) if s == 1 else (56 if p.fine else 24)
        t = .016 * s                     # thickness of the wall
        y = H * .60                      # the cut-outs reach from -y to y
        c = .003
        # The two ends: painted, a dark band at the joint, a machined lip where the cut-outs begin.
        for k in (1, -1):
            def ring(points, m):
                points = [(k * a, *b) for a, *b in points]
                p.lathe(points if k > 0 else points[::-1], m, n, (False, False))
            ring([(y, R - t), (y, R - c), (y + c, R)], 'aluminium')
            ring([(y + c, R), (H - .16 * H, R)], 'skin')
            ring([(H - .16 * H, R), (H - c, R), (H, R - c)], 'trim')
            ring([(H, R - c), (H, 0)], 'interior')
            points = [(k * y, 0), (k * y, R - t)]
            p.lathe(points if k > 0 else points[::-1], 'interior', n, (False, False))
            # The bearing of the wheel, and a rib round the wall inside.
            points = [(k * y, .30 * R), (k * y * .82, .24 * R, .004), (k * y * .82, .1 * R)]
            p.lathe(points if k > 0 else points[::-1], 'cast', 32 if p.fine else 12, (False, False))
        # Posts between the cut-outs; one bay is closed and holds the wheel's electronics.
        step, post = math.tau / bays, .17
        for i in range(bays):
            a = step * i
            panel(p, R - t, R, -y, y, a - post * step, a + post * step, 'skin', 5 if p.fine else 2)
            if p.fine:
                for side in (-1, 1):
                    b = a + side * (post * step + .012)
                    panel(p, R - t, R - .002, -y, y, min(b, b - side * .012), max(b, b - side * .012), 'aluminium', 1)
                for q in (-1, 1):
                    for side in (-1, 1):
                        p.bolt(polar(a + side * post * step * .6, R - .005 * s ** .5, q * y * .72) @ turn('X', math.pi / 2), .0055 * s ** .5)
        first, last = post * step + .001, (1 - post) * step - .001
        panel(p, R - t, R - .006 * s, -y, y, first, last, 'graphite', 8 if p.fine else 3)
        with p.at(polar(step / 2, 0, 0)):
            z, w = R - .006 * s, min(.30 * R, .5 * (last - first) * R)
            with p.at(move(0, 0, z - w * w / (2 * R) if not p.fine else z - .004 * s)):
                p.box((0, 0, 0), (w, y * 1.05, .010 * s), 'anodBlack', .002)
                p.box((0, y * .28, .0055 * s), (w * .72, y * .22, .001), 'yellow', 0)
                if p.fine:
                    for j in range(4):
                        p.box((-w * .27 + w * .18 * j, -y * .22, .0055 * s), (w * .10, y * .16, .002), 'steel', .0005)
        if p.fine:
            # A wire guard before each cut-out.
            for i in range(1, bays):
                a0, a1 = step * i + post * step + .012 - .005 / R, step * (i + 1) - post * step - .012 + .005 / R
                for h in (-.34, .34):
                    p.pipe([(R * .989 * math.cos(a0 + (a1 - a0) * j / 8), h * y, R * .989 * math.sin(a0 + (a1 - a0) * j / 8)) for j in range(9)],
                           .0026 * s ** .7, 'steel', 6, 0, ('in', 'in'))
        # The wheel: a heavy rim on a spoked web, its marks dark and bright so that one sees it turn.
        p.apart.add('Rotor')
        p.dim['Rotor'] = .85
        r1, r0, half = R - t - .035 * s, .74 * R, y * .70
        with p.node('Rotor'):
            e = .006 * s
            groove = [(-half * .34, r1), (-half * .30, r1 - e), (half * .30, r1 - e), (half * .34, r1)] if p.fine else []
            p.lathe([(-half, r1 - e), (-half + e, r1), *groove, (half - e, r1), (half, r1 - e)], 'steel', n, (False, False))
            p.lathe([(half, r1 - e), (half, r0)], 'forged', n, (False, False))
            p.lathe([(-half, r0), (-half, r1 - e)], 'forged', n, (False, False))
            p.lathe([(half, r0), (-half, r0)], 'cast', n, (False, False))
            web = half * .18
            p.lathe([(web, r0), (web, 0)], 'titanium', n, (False, False))
            p.lathe([(-web, 0), (-web, r0)], 'titanium', n, (False, False))
            marks = 4 * (3 if s > 1 else 2)
            for i in range(marks):
                a, bright = math.tau * i / marks, i % 4 == 0
                reach = (.30 if bright else .16) * math.tau / marks
                panel(p, r1 - .02 * s, r1 + .0012 * s, -half * .80, half * .80, a - reach, a + reach, 'yellow' if bright else 'graphite', 3 if p.fine else 1)
            if p.fine:
                # Weights by which it was balanced.
                for i, a in enumerate((.4, 1.9, 2.3, 4.4, 5.6)):
                    p.bolt(polar(a, (r0 + r1) / 2, half), .012 * s)
        return p
    return build


build_all({'reactionWheelSmall': wheel('reactionWheelSmall', .625, .2, 5),
           'reactionWheel': wheel('reactionWheel', 1.25, .3, 6),
           'reactionWheelLarge': wheel('reactionWheelLarge', 2.5, .5, 8)})
