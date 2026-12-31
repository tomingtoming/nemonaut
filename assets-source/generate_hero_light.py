"""The drive that pushes with light, the tank for the glowing grains it burns, and a generator that lives on a pinch of them. An own design:
  lightDrive     nineteen small wheels behind one flat face. A grain settles on the rim of a wheel, is carried past a lamp, lets go
                 of its light out of the back, and what is left is wiped off before the wheel comes round again.
  kompeitoTank   grains lie a layer deep on racks; ten narrow windows show how high they stand.
  kompeitoGenerator  a pinch of grains in a thick pot. Six small windows; between them, in turn, the flanges at which its coolant
                 leaves and comes back, and the boxes from which the current is taken. src/light-parts.ts lights the windows.
Run with  blender --background --python assets-source/generate_hero_light.py
Nodes: Wheel0 ... Wheel18 turn about their own Y; Grains (tank) has its origin at the foot of the windows and is drawn as high as
the tank is full. The places of the wheels are those of src/light-beam.ts.
"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from nemonaut_hero import *

reset_scene()
# Must agree with WHEEL_PITCH and WHEEL_RIM in src/light-beam.ts.
PITCH, RIM = .475, .2
PLACES = sorted(((PITCH * (q + r / 2), PITCH * r * math.sqrt(3) / 2) for q in range(-2, 3) for r in range(-2, 3) if abs(q + r) <= 2),
                key=lambda c: round(math.hypot(*c), 3))


def out(a, r, y):
    return Vector((r * math.cos(a), y, r * math.sin(a)))


def wedge(p, r0, r1, a0, a1, y, m, lift):
    """A flat pad on the lower side of a wheel, between two radii and two angles."""
    k = 3 if p.fine else 1
    low = [(r1 * math.cos(a0 + (a1 - a0) * i / k), y - lift, r1 * math.sin(a0 + (a1 - a0) * i / k)) for i in range(k + 1)]
    low += [(r0 * math.cos(a1 + (a0 - a1) * i / k), y - lift, r0 * math.sin(a1 + (a0 - a1) * i / k)) for i in range(k + 1)]
    n = len(low)
    if not p.fine:
        return p.add(low, [tuple(range(n))], m)
    verts = low + [(x, y, z) for x, _, z in low]
    p.add(verts, [tuple(range(n)), tuple(reversed(range(n, 2 * n)))] + [(i, n + i, n + (i + 1) % n, (i + 1) % n) for i in range(n)], m, solid=True)


def light_drive(ident='lightDrive', level=0):
    p = Hero(ident, (2.5, 1.2, 2.5), None, level)
    R, n = 1.25, 88 if p.fine else 32
    top, foot = .6, -.6
    # The skirt under the stage above: painted, a bare edge below, a closed bulkhead in it.
    p.lathe([(.40, 1.20), (.40, R - .006, .004), (.44, R - .002)], 'aluminium', n, (False, False))
    p.lathe([(.44, R - .002), (top - .06, R - .002)], 'skin', n, (False, False))
    p.lathe([(top - .06, R - .002), (top - .06, R), (top - .003, R), (top, R - .003)], 'trim', n, (False, False))
    p.lathe([(top, R - .003), (top, 0)], 'interior', n, (False, False))
    p.lathe([(.43, 0), (.43, 1.18), (.40, 1.20)], 'ceramic', n, (False, False))
    p.bolts(1.10, .43, 36, 'steel', .011, up=-1)
    # The drum with the wheels: wall with cooling ribs, deck, face.
    wall = [(foot, R - .03), (foot, R - .006, .004), (foot + .02, R), (foot + .05, R), (foot + .06, 1.215)]
    ribs = []
    for i in range(6 if p.fine else 0):
        y = foot + .085 + .035 * i
        ribs += [(y, 1.215), (y + .003, 1.243), (y + .011, 1.243), (y + .014, 1.215)]
    p.lathe(wall, 'steel', n, (False, False))
    p.lathe([(foot + .06, 1.215), *ribs, (-.30, 1.215)], 'gloss', n, (False, False))
    p.lathe([(-.30, 1.215), (-.30, R - .004, .004), (-.20, R - .004, .006), (-.18, 1.21)], 'skin', n, (False, False))
    p.lathe([(-.18, 1.21), (-.18, 0)], 'titanium', n, (False, False))
    p.bolts(1.17, -.18, 48, 'steel', .009)
    if p.fine:
        p.lathe([(-.262, R - .0045), (-.262, R - .001), (-.238, R - .001), (-.238, R - .0045)], 'accent', n, (False, False))
    # The face: a dark plate, and on it a polished collar round each wheel, all in one plane.
    plate = foot + .03
    with p.tone(heat=.35):
        p.lathe([(plate, 0), (plate, R - .03), (foot, R - .03)], 'pyrolytic', n, (False, False))
    k = 28 if p.fine else 12
    for i, (x, z) in enumerate(PLACES):
        f = move(x, 0, z)
        with p.tone(heat=.62):
            p.lathe([(plate, RIM + .024), (foot, RIM + .02, .004), (foot, RIM + .006, .003), (plate, RIM + .006)][::-1], 'copper', k, (False, False), f)
        # The wheel, its cells and what lies in them, unevenly.
        node = 'Wheel%d' % i
        p.origins[node] = (x, foot + .02, z)
        rnd = random.Random(40 + i)
        with p.node(node), p.at(f):
            y = foot + .012
            p.lathe([(y, .028), (y, RIM - .003), (y + .012, RIM)], 'steel', k, (False, False))
            for a in angles(12):
                with p.tone(soot=rnd.choice((.45, .55, .7, .85))):
                    wedge(p, .066, RIM - .012, a + .045, a + math.pi / 6 - .045, y, 'grain', .004)
        # What stands still before it: hub, the bar of the lamp and, a sixth of a turn on, the wiper.
        with p.at(f):
            p.lathe([(foot + .012, .034), (foot + .001, .032, .003), (foot + .001, 0)][::-1], 'cast', 14 if p.fine else 6, (False, False))
            p.box((.12, foot + .005, 0), (.176, .008, .022), 'chrome', .002)
            if p.fine:
                p.box((.12, foot + .002, .0), (.15, .003, .008), 'darkGlass', 0)
            with p.at(turn('Y', math.pi / 3)):
                p.box((.12, foot + .0055, 0), (.176, .008, .012), 'brass', .002)
                if p.fine:
                    p.box((.12, foot + .0065, -.009), (.168, .007, .008), 'cable', 0)
        # Its motor on the deck.
        m = move(x, -.18, z)
        if math.hypot(x, z) > .1:
            p.lathe([(0, .088), (.014, .088, .003), (.014, .066), (.10, .066, .008), (.115, .05), (.115, 0)], 'anodBlack', 20 if p.fine else 8, (False, True), m)
            if p.fine:
                for h in (.035, .055, .075):
                    p.lathe([(h, .066), (h + .002, .072), (h + .008, .072), (h + .010, .066)], 'aluminium', 20, (False, False), m)
                p.bolts(.078, .014, 6, 'steel', .005, at=m)
    # The thrust frame: a crown of struts between deck and skirt.
    for i in range(12):
        a = math.pi / 12 + math.tau * i / 12
        s = 1 if i % 2 else -1
        foot_, head = out(a + s * .19, 1.07, -.19), out(a - s * .03, 1.09, .44)
        p.pipe([foot_, head], .034 if p.fine else .036, 'titanium', 16, 0, 'weld')
    # The grains come down the middle: receiver, a ring main, six falls into the drum.
    p.lathe([(-.18, .20), (-.12, .19, .01), (.0, .30, .03), (.24, .30, .03), (.36, .17, .02), (.44, .17)], 'foilSilver', 44 if p.fine else 14, (False, False))
    for y in (.02, .12, .22):
        p.lathe([(y - .012, .299), (y - .012, .316, .004), (y + .012, .316, .004), (y + .012, .299)], 'copper', 44 if p.fine else 14, (False, False))
    p.torus(.72, .05, .12, 'gloss', 56 if p.fine else 20, 14 if p.fine else 6)
    for a in angles(6, math.pi / 6):
        p.pipe([out(a, .28, .12), out(a, .70, .12)], .036, 'gloss', 16, 0, ('flange' if p.fine else 'weld', 'weld'))
        b = a + math.pi / 6
        p.pipe([out(b, .72, .10), out(b, .72, -.19)], .032, 'steel', 14, 0, ('weld', 'flange' if p.fine else 'weld'))
    if p.fine:
        # The lamps' cables, and coolant from the ribs.
        for a in angles(6, .28):
            p.harness([out(a, .95, -.185), out(a, .95, .05), out(a + .1, .99, .24), out(a + .1, .99, .435)], .011, 'kapton', ends=('gland', 'gland'), clamps=0)
        for a in angles(3, .62):
            p.pipe([out(a, 1.13, -.185), out(a, 1.13, .02), out(a + .30, 1.13, .10), out(a + .30, 1.13, .435)], .017, 'copper', 10, None, ('gland', 'gland'))
        for a in (.1, 2.3, 4.2):
            with p.at(polar(a, .93, .37)):
                p.box((0, 0, 0), (.24, .12, .14), 'anodBlack', .006)
                p.box((0, -.005, .071), (.17, .06, .004), 'tag', .001)
    return p


def kompeito_tank(ident='kompeitoTank', level=0):
    p = Hero(ident, (2.5, 1.5, 2.5), None, level)
    R, W, H = 1.25, 1.226, .75
    n = 88 if p.fine else 40
    # Ends as the hull's: closed faces of the full diameter.
    for s in (1, -1):
        prof = [(s * .64, W), (s * .645, R - .003, .003), (s * .665, R), (s * (H - .003), R), (s * H, R - .003)]
        p.lathe(prof if s > 0 else prof[::-1], 'skin', n, (False, False))
        face = [(s * H, R - .003), (s * H, 0)]
        p.lathe(face if s > 0 else face[::-1], 'interior', n, (False, False))
        # The coils that hold the grains off the wall.
        y = s * .575
        p.lathe([(y - .03, W), (y - .028, 1.243, .004), (y + .028, 1.243, .004), (y + .03, W)], 'copper', n, (False, False))
        if p.fine:
            for a in angles(10, math.pi / 10):
                with p.at(polar(a, 1.236, y)):
                    p.box((0, 0, 0), (.07, .078, .016), 'aluminium', .003)
                    for sx in (-1, 1):
                        p.bolt(move(sx * .022, 0, .0075) @ turn('X', math.pi / 2), .006)
    p.lathe([(-.64, W), (.64, W)], 'trim', n, (False, False))
    foot, tall, wide = -.47, .94, .12
    p.origins['Grains'] = (0, foot, 0)
    for i, a in enumerate(angles(10)):
        with p.at(polar(a, 0, 0)):
            # A slot with a frame, dark behind; the grains before it; bars across, as over anything that must not come out.
            p.box((0, 0, 1.2265), (wide + .012, tall + .012, .012), 'void', 0)
            with p.node('Grains'):
                z, h = 1.2345, wide / 2
                rows = 6 if p.fine else 1
                verts = [(x, foot + tall * j / rows, z + (.002 if x == 0 else 0)) for j in range(rows + 1) for x in (-h, 0, h)]
                p.add(verts, [(3 * j + c, 3 * j + c + 1, 3 * j + c + 4, 3 * j + c + 3) for j in range(rows) for c in (0, 1)], 'grain')
            for s in (-1, 1):
                p.box((s * (h + .016), 0, 1.236), (.032, tall + .064, .022), 'aluminium', .004)
                p.box((0, s * (tall / 2 + .016), 1.236), (wide, .032, .022), 'aluminium', .004)
            for j in range(1, 6 if p.fine else 0):
                p.box((0, foot + tall * j / 6, 1.2395), (wide, .007, .005), 'steel', 0)
            if p.fine:
                for s in (-1, 1):
                    for j in range(7):
                        p.bolt(move(s * (h + .017), foot + tall * j / 6, 1.2445) @ turn('X', math.pi / 2), .0055)
        # Between two windows a radiator in slats: the light they do not keep to themselves warms them. Twice a hatch.
        with p.at(polar(a + math.pi / 10, 0, 0)):
            if i % 5 == 2:
                p.box((0, .02, 1.229), (.34, .62, .014), 'gloss', .005)
                p.box((0, .17, 1.2365), (.2, .1, .004), 'yellow', 0)
                if p.fine:
                    for sx in (-1, 1):
                        for j in range(5):
                            p.bolt(move(sx * .15, -.25 + .135 * j, 1.236) @ turn('X', math.pi / 2), .007)
                    p.box((0, -.13, 1.238), (.10, .016, .012), 'steel', .004)
                    for sx in (-.06, 0, .06):
                        p.box((sx, .17, 1.2385), (.018, .1, .002), 'anodBlack', 0)
            else:
                p.box((0, 0, 1.2275), (.36, .86, .010), 'graphite', 0)
                rows = 10 if p.fine else 4
                for j in range(rows + 1):
                    p.box((0, 0, 0), (.34, .056 if p.fine else .11, .005), 'white', 0, move(0, -.39 + .78 * j / rows, 1.236) @ turn('X', -.2 if p.fine else 0))
    if p.fine:
        for y in (.625, -.625):
            for a in angles(40):
                p.bolt(polar(a, W, y) @ turn('X', math.pi / 2), .0065)
    return p


def kompeito_generator(ident='kompeitoGenerator', level=0):
    p = Hero(ident, (1.25, .8, 1.25), None, level)
    R, W, H = .625, .535, .4
    n = 72 if p.fine else 32
    # Ends as the hull's.
    for s in (1, -1):
        prof = [(s * .285, W), (s * .30, R - .008, .006), (s * .315, R, .003), (s * (H - .003), R), (s * H, R - .003)]
        p.lathe(prof if s > 0 else prof[::-1], 'skin', n, (False, False))
        face = [(s * H, R - .003), (s * H, 0)]
        p.lathe(face if s > 0 else face[::-1], 'interior', n, (False, False))
        if p.fine:
            p.bolts(.585, s * .30, 36, 'steel', .008, up=-s)
        # The ring mains of the coolant: hot above, cool below.
        p.torus(W + .028, .026, s * .225, 'copper' if s > 0 else 'gloss', n, 12 if p.fine else 6)
    # The pot, thick, in two halves drawn together.
    p.lathe([(-.285, W), (-.17, W), (-.155, W + .012, .004), (.155, W + .012, .004), (.17, W), (.285, W)], 'titanium', n, (False, False))
    # Six windows on bosses. Must agree with PANES in src/light-parts.ts.
    wide, tall = .085, .20
    p.origins['Grains'] = (0, -tall / 2, 0)
    for a in angles(6):
        with p.at(polar(a, 0, 0)):
            p.box((0, 0, .562), (wide + .075, tall + .075, .05), 'steel', .010)
            p.box((0, 0, .5865), (wide + .012, tall + .012, .004), 'void', 0)
            with p.node('Grains'), p.tone(soot=.72):
                rows = 5 if p.fine else 1
                verts = [(x, -tall / 2 + tall * j / rows, .590 + (.0015 if x == 0 else 0)) for j in range(rows + 1) for x in (-wide / 2, 0, wide / 2)]
                p.add(verts, [(3 * j + c, 3 * j + c + 1, 3 * j + c + 4, 3 * j + c + 3) for j in range(rows) for c in (0, 1)], 'grain')
            for s in (-1, 1):
                p.box((s * (wide / 2 + .011), 0, .594), (.022, tall + .044, .018), 'aluminium', .004)
                p.box((0, s * (tall / 2 + .011), .594), (wide, .022, .018), 'aluminium', .004)
            for y in (-tall / 6, tall / 6):
                p.box((0, y, .5975), (wide, .006, .005), 'steel', 0)
            if p.fine:
                for sx in (-1, 1):
                    for sy in (-1, 0, 1):
                        p.bolt(move(sx * (wide / 2 + .0115), sy * (tall / 2), .603) @ turn('X', math.pi / 2), .0045)
    for i, a in enumerate(angles(6, math.pi / 6)):
        with p.at(polar(a, 0, 0)):
            if i % 2 == 0:
                # Out and back: a line from each main to a block with a flange that a radiator's line would be bolted to, blind as it comes.
                for sx, main, m in ((-.062, .225, 'copper'), (.062, -.225, 'gloss')):
                    p.pipe([(sx, main, W + .03), (sx, main * .18, W + .03)], .022, m, 14 if p.fine else 8, 0, ('weld', 'weld'))
                    p.box((sx, main * .18, .560), (.098, .098, .062), 'cast', .010)
                    at = move(sx, main * .18, .590) @ turn('X', math.pi / 2)
                    p.lathe([(0, 0), (0, .050, .002), (.011, .050, .002), (.011, 0)], 'steel', 24 if p.fine else 10, (False, False), at)
                    p.lathe([(.0125, .046), (.0125, .050), (.022, .048, .003), (.022, 0)], 'aluminium', 24 if p.fine else 10, (False, False), at)
                    if p.fine:
                        p.bolts(.040, .022, 6, 'steel', .006, at=at)
            else:
                # Where the current is taken off: a finned box, its cables up and down.
                p.box((0, 0, .566), (.18, .20, .06), 'anodBlack', .006)
                p.box((0, .062, .5975), (.12, .034, .003), 'yellow', 0)
                for j in range(5 if p.fine else 0):
                    p.box((0, -.078 + .022 * j, .600), (.16, .006, .014), 'anodBlack', .001)
                for sx in (-.05, 0, .05):
                    for s in (-1, 1) if p.fine else (1,):
                        p.pipe([(sx, s * .095, .572), (sx, s * .20, .590), (sx, s * .292, .580)], .009, 'cable', 8 if p.fine else 5, None, ('gland', 'gland'))
    return p


build_all({'lightDrive': light_drive, 'kompeitoTank': kompeito_tank, 'kompeitoGenerator': kompeito_generator})
