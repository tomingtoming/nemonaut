"""Parts of a ship that parts in two on cables and turns, and of one that is pushed by several drives. An own design:
  winchRing          two halves and an open yoke between them. The lower half keeps three winches, the tanks and a pair of jets; the
                     upper is a plate that stays on the crew part, hung in the yoke on two trunnions, so that the crew part turns
                     half round and comes to rest between the cables.
  thrustFrameThree   a crown of struts from one stack of 2.5 m to three.
  thrustFrameFour    the same from 3.75 m to four.
Run with  blender --background --python assets-source/generate_hero_hull.py
Nodes of the ring: the lower half is the part's own; `Yoke` and `Upper` have their origin on the trunnions' axis (local X at
y = HINGE); Drum0 ... Drum2 have theirs on their axes. The places are those of src/winch-ring.ts.
"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from nemonaut_hero import *

reset_scene()
# Must agree with src/winch-ring.ts.
HINGE, REACH, CABLES = .25, 2.25, [math.radians(a) for a in (24, 156, 270)]
DRUM = .15
DRUM_Y = -.20


def out(a, r, y):
    return Vector((r * math.cos(a), y, r * math.sin(a)))


def jets(p, y, lean):
    """On either side a housing with a bell at each end: across the trunnions' axis, leaning away from the yoke."""
    for s in (0, math.pi):
        with p.at(polar(s, 1.93, y)):
            p.box((0, 0, -.03), (.44, .13, .19), 'skin', .02)
            p.box((0, 0, .068), (.26, .085, .012), 'anodBlack', .004)
            for k in (-1, 1):
                way = Vector((k, lean, 0)).normalized()
                f = along(way, Vector((k * .19, 0, .005)))
                n = 28 if p.fine else 10
                with p.tone(heat=lambda v: .55):
                    p.lathe([(0, .026), (.05, .030), (.09, .040), (.14, .052), (.185, .058), (.185, .054), (.13, .046), (.07, .022), (.06, 0)], 'niobium', n, (False, False), f)
                p.lathe([(-.01, .046), (.035, .046, .006), (.035, .028)], 'steel', n, (False, False), f)


def winch_ring(ident='winchRing', level=0):
    p = Hero(ident, (4.68, 1.0, 4.68), None, level)
    R, n = 1.875, 104 if p.fine else 40
    p.origins['Yoke'] = p.origins['Upper'] = (0, HINGE, 0)
    # ---- Lower half: a flange, a waist with the tanks, a landing ring, a deck.
    p.lathe([(-.5, 0), (-.5, R - .003)], 'interior', n, (False, False))
    p.lathe([(-.5, R - .003), (-.497, R), (-.435, R), (-.43, R - .005), (-.43, 1.43)], 'skin', n, (False, False))
    p.lathe([(-.43, 1.43), (-.06, 1.43)], 'trim', n, (False, False))
    p.lathe([(-.06, 1.43), (-.06, R - .02), (-.055, R - .012), (-.008, R - .012), (0, R - .02), (0, 1.70)], 'aluminium', n, (False, False))
    p.lathe([(0, 1.70), (-.06, 1.68), (-.06, 0)], 'titanium', n, (False, False))
    p.bolts(1.78, 0, 48, 'steel', .009)
    # The hatch in the deck, and round it what guides the halves home and holds them.
    k = 44 if p.fine else 16
    p.lathe([(-.06, .62), (-.02, .60, .006), (-.02, .50), (-.045, .48), (-.045, 0)], 'gloss', k, (False, False))
    p.lathe([(-.02, .575), (-.012, .575), (-.012, .535), (-.02, .535)], 'rubber', k, (False, False))
    p.box((0, -.037, 0), (.42, .02, .05), 'yellow', .006)
    for a in angles(3, math.pi / 2):
        with p.at(polar(a, 1.18, -.06)):
            p.lathe([(0, .13), (.05, .11, .006), (.05, .085), (.01, .05), (.01, 0)], 'anodBlack', 24 if p.fine else 8, (False, False))
    for a in angles(12, math.pi / 12):
        with p.at(polar(a, 1.50, -.06)):
            p.box((0, .02, 0), (.13, .05, .10), 'steel', .006)
            if p.fine:
                p.box((0, .046, .0), (.05, .016, .06), 'brass', .003)
    # Tanks for the jets: thirteen balls between the winches.
    a0, a1, a2 = CABLES
    places = [a0 + (a1 - a0) * i / 6 for i in range(1, 6)] + [a1 + (a2 - a1) * i / 5 for i in range(1, 5)] + [a2 + (a0 + math.tau - a2) * i / 5 for i in range(1, 5)]
    for a in places:
        with p.at(polar(a, 1.635, -.245)):
            p.sphere((0, 0, 0), (.186, .182, .186), 'foilSilver', 28 if p.fine else 10, 14 if p.fine else 6)
            if p.fine:
                p.lathe([(-.012, .185), (-.012, .1885), (.012, .1885), (.012, .185)], 'steel', 28, (False, False))
    # The winches: a drum on two cheeks, a motor, and the eye the cable leaves by.
    for i, a in enumerate(CABLES):
        node = 'Drum%d' % i
        c = polar(a, REACH - DRUM, DRUM_Y)
        p.origins[node] = tuple(c.to_translation())
        lay = turn('Z', -math.pi / 2)
        with p.at(c):
            for s in (-1, 1):
                outline = [(-.60, -.22), (.05, -.20), (.13, -.08), (.13, .10), (.05, .17), (-.60, .13)]
                p.prism(outline, .022, 'cast', move(s * .235, 0, 0) @ turn('Y', -math.pi / 2))
                p.cyl((s * .254, 0, 0), .06, .03, 'steel', 20 if p.fine else 8, .005, 'X')
            p.cyl((.345, 0, 0), .115, .17, 'anodBlack', 28 if p.fine else 10, .012, 'X')
            p.cyl((.44, 0, 0), .07, .03, 'aluminium', 20 if p.fine else 8, .005, 'X')
            p.box((0, .158, DRUM - .02), (.47, .022, .11), 'cast', .004)
            p.lathe([(-.03, .034), (-.03, .046, .004), (.012, .046, .008), (.012, .024, .006), (-.03, .020)], 'ptfe', 20 if p.fine else 8, (False, False), move(0, .176, DRUM))
            with p.node(node):
                r = DRUM - .008
                for s in (-1, 1):
                    q = [(s * .215, 0), (s * .215, .185), (s * .20, .185), (s * .20, r)]
                    p.lathe(q[::-1] if s > 0 else q, 'aluminium', 32 if p.fine else 12, (False, False), lay)
                    if p.fine:
                        for b in angles(5):
                            p.cyl((.13 * math.cos(b), s * .216, .13 * math.sin(b)), .022, .004, 'void', 10, 0, 'Y', at=lay)
                turns = 22 if p.fine else 0
                prof = [(-.20, r)]
                for j in range(turns):
                    y = -.20 + .4 * j / turns
                    prof += [(y + .003, r - .003), (y + .0091, r + .008), (y + .0152, r - .003)]
                p.lathe(prof + [(.20, r)], 'liner', 32 if p.fine else 12, (False, False), lay)
    jets(p, -.36, -.35)
    # ---- The yoke: an open hoop of box section, a boss at each cable and a bearing at each trunnion.
    with p.node('Yoke'):
        lo, hi = CABLES[1] - math.tau - .055, CABLES[0] + .055
        k = 60 if p.fine else 22
        w, h, c = .058, .075, .02
        section = [(-w, -h + c), (-w + c, -h), (w - c, -h), (w, -h + c), (w, h - c), (w - c, h), (-w + c, h), (-w, h - c)]
        rings = []
        for i in range(k + 1):
            a = lo + (hi - lo) * i / k
            rings.append([out(a, REACH + x, HINGE + y) for x, y in section])
        p.loft(rings, 'yellow', (True, True))
        for i, a in enumerate(CABLES):
            with p.at(polar(a, REACH, HINGE)):
                p.box((0, 0, 0), (.24, .18, .15), 'cast', .014)
                p.lathe([(-.215, .017), (-.21, .030, .004), (-.12, .046, .01), (-.09, .046), (-.085, .06), (-.08, .06)], 'steel', 20 if p.fine else 8, (False, False))
                p.bolts(.06, .09, 4, 'steel', .012)
        for s in (0, math.pi):
            with p.at(polar(s, REACH, HINGE)):
                p.cyl((0, 0, .0), .13, .145, 'cast', 36 if p.fine else 12, .012, 'Z')
                p.cyl((0, 0, .078), .085, .02, 'steel', 28 if p.fine else 10, .004, 'Z')
                if p.fine:
                    for b in angles(8):
                        p.bolt(move(.107 * math.cos(b), .107 * math.sin(b), .0725) @ turn('X', math.pi / 2), .009)
    # ---- Upper half: the plate that stays on the crew part, a hatch, the hooks, two trunnions with their motors.
    with p.node('Upper'):
        p.lathe([(.5, R - .003), (.5, 0)], 'interior', n, (False, False))
        p.lathe([(.355, 1.80), (.36, R - .005), (.365, R), (.497, R), (.5, R - .003)], 'skin', n, (False, False))
        p.lathe([(.06, 1.79), (.06, 1.80), (.355, 1.80)], 'trim', n, (False, False))
        p.lathe([(.022, 0), (.022, 1.70), (.012, 1.71), (.012, R - .03), (.018, R - .02), (.055, R - .02), (.06, 1.79)], 'aluminium', n, (False, False))
        if p.fine:
            for a in angles(24, math.pi / 24):
                if min(abs(math.sin(a)), 1) < .26:
                    continue
                with p.at(polar(a, 1.806, .205)):
                    p.box((0, 0, 0), (.05, .29, .03), 'aluminium', .004)
        p.lathe([(.022, 0), (.022, .48), (.004, .50), (.004, .60, .006), (.022, .62)][::1], 'gloss', k if p.fine else 16, (False, False))
        for a in angles(3, math.pi / 2):
            with p.at(polar(a, 1.18, .02)):
                p.lathe([(-.07, 0), (-.07, .03, .01), (.0, .078)], 'chrome', 24 if p.fine else 8, (False, False))
        for a in angles(12, math.pi / 12):
            with p.at(polar(a, 1.50, .022)):
                p.box((0, -.012, 0), (.09, .03, .06), 'steel', .005)
        for s in (0, math.pi):
            with p.at(polar(s, 1.80, HINGE)):
                p.box((0, 0, .06), (.40, .19, .20), 'gloss', .02)
                p.cyl((0, 0, .21), .105, .12, 'anodBlack', 32 if p.fine else 12, .01, 'Z')
                p.cyl((0, 0, .36), .06, .24, 'chrome', 28 if p.fine else 10, .003, 'Z')
                if p.fine:
                    for x in (-.17, .17):
                        for y in (-.07, .07):
                            p.bolt(move(x, y, .16) @ turn('X', math.pi / 2), .011)
                    p.box((0, .06, .1615), (.16, .03, .003), 'yellow', 0)
        jets(p, .40, .35)
    return p


def thrust_frame(count, top, ident, level):
    """A plate under one stack, a crown of struts, a ring for each of the stacks below, a tie between each two."""
    gap = .03
    rc = (1.25 + gap / 2) / math.sin(math.pi / count)
    H, T, r = .6, top / 2, 1.25
    first = math.pi / 2 if count == 3 else math.pi / 4
    p = Hero(ident, (5, 1.2, 5), None, level)
    n = 88 if p.fine else 32
    p.lathe([(H - .12, 0), (H - .12, T - .06), (H - .115, T - .004), (H - .11, T), (H - .003, T), (H, T - .003)], 'skin', n, (False, False))
    p.lathe([(H, T - .003), (H, 0)], 'interior', n, (False, False))
    p.bolts(T - .10, H - .12, 36, 'steel', .012, up=-1)
    feet = [out(a, rc, 0) for a in angles(count, first)]
    for c in feet:
        with p.at(move(*c)):
            p.lathe([(-H, 0), (-H, r - .003), (-H + .003, r), (-H + .10, r), (-H + .105, r - .004), (-H + .11, r - .06), (-H + .11, 0)], 'skin', n, (False, False))
            p.bolts(r - .10, -H + .11, 28, 'steel', .012)
            if p.fine:
                p.lathe([(-H + .11, .52), (-H + .15, .50, .006), (-H + .15, .30, .01), (-H + .11, .28)], 'aluminium', 40, (False, False))
    # Struts: from the plate's rim to each ring, in pairs that make triangles.
    hub = min(T - .14, 1.02)
    for i, (a, c) in enumerate(zip(angles(count, first), feet)):
        for s in (-1, 1):
            head = out(a + s * math.pi / count * .82, T - .16, H - .11)
            for t in (.55, 1.9):
                b = a + s * t
                foot = c + out(b, 1.04, -H + .10)
                p.pipe([foot, head], .052 if p.fine else .056, 'titanium', 18, 0, 'weld')
        # The one that carries most: straight down from the rim to the ring's inner side.
        p.pipe([c + out(a + math.pi, .74, -H + .10), out(a, max(.30, rc - 1.30), H - .11)], .085, 'accent', 22, 0, 'flange' if p.fine else 'weld')
        p.pipe([c + out(a, .55, -H + .10), out(a, min(T - .17, rc + .2), H - .11)], .07, 'titanium', 20, 0, 'weld')
    # Feed: a manifold in the middle, a line to each.
    p.lathe([(H - .12, .20), (H - .20, .20, .02), (H - .30, .26, .04), (H - .52, .26, .06), (H - .60, .10, .02), (H - .60, 0)][::-1], 'foilSilver', 36 if p.fine else 12, (False, False))
    for a, c in zip(angles(count, first + .0), feet):
        p.pipe([out(a + .5, .20, H - .42), out(a + .32, .62, H - .55), c + out(a + 1.35, .40, -H + .30), c + out(a + 1.35, .40, -H + .14)], .035, 'copper', 14, .12, ('weld', 'gland'))
    if p.fine:
        for a, c in zip(angles(count, first), feet):
            p.harness([out(a - .42, T - .24, H - .125), out(a - .42, T - .24, H - .28), c + out(a - 1.45, .80, -H + .32), c + out(a - 1.45, .80, -H + .115)], .014, 'kapton', ends=('gland', 'gland'), clamps=0)
    return p


build_all({
    'winchRing': winch_ring,
    'thrustFrameThree': lambda i, l: thrust_frame(3, 2.5, i, l),
    'thrustFrameFour': lambda i, l: thrust_frame(4, 3.75, i, l)})
