"""The everyday parts between the big ones, one kit with the rest.
Run with  blender --background --python assets-source/generate_hero_basics.py
  decouplerSmall, decoupler, decouplerLarge, decouplerXL, decouplerXXL   separation rings, 0.625 to 6 m
  radialDecoupler   release fitting between a stage and its booster
  probe, battery, parachute, radiator, radiatorLarge
  truss, girder, boom1, boom2, boom4, deckPanel
"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from nemonaut_hero import *

reset_scene()
V = Vector


def frame_between(origin, y_dir, z_hint):
    y = V(y_dir).normalized()
    z = V(z_hint)
    z = z - y * z.dot(y)
    z = z.normalized() if z.length > 1e-6 else y.orthogonal().normalized()
    x = y.cross(z)
    return Matrix.Translation(origin) @ Matrix((tuple(x), tuple(y), tuple(z))).transposed().to_4x4()


def tube(p, pts, r, m, n=10, bend=0.0, bears=False):
    """Tube whose ends the caller has put inside something; one that `bears` the part is there in the light level too."""
    if bears and not p.fine:
        r = max(r, .0087 * min(p.size[0], 2.5))
    return p.pipe(pts, r, m, n, bend, 'outlet')


def round_at(a, r, y=0.0):
    return V((r * math.cos(a), y, r * math.sin(a)))


# ---------------------------------------------------------------- separation rings
def separation(ident, level, D, H):
    """Stays with the stage below up to the dark gap; above it the ring that leaves. Bolt catchers inside, housings of the
    separation nuts and their firing line outside, an umbilical plate that parts with it, pusher springs."""
    p = Hero(ident, (D, H, D), None, level)
    R, y0, y1 = D / 2, -H / 2, H / 2
    k = math.sqrt(D / 1.25)
    n = (72 if D < 2 else 104 if D < 5 else 128) if p.fine else 36
    c = .003
    gap = y0 + .56 * H
    wall = min(.03, .025 * D) * 1.3
    # The band between the two joint faces lies back, so that all it carries stays inside the circle.
    S = R - .020
    p.lathe([(y0, R - c), (y0 + c, R), (y0 + .10 * H, R), (y0 + .10 * H + .008, S), (gap - .010 * k, S)], 'cowl', n, (True, False))
    p.lathe([(gap - .010 * k, S), (gap - .010 * k, S - .012), (gap + .002 * k, S - .012), (gap + .002 * k, S)], 'void', n, (False, False))
    p.lathe([(gap + .002 * k, S), (y1 - .12 * H - .008, S), (y1 - .12 * H, R)], 'graphite', n, (False, False))
    p.lathe([(y1 - .12 * H, R), (y1 - c, R), (y1, R - c), (y1, R - wall), (y1 - .02 * k, R - wall - .004)], 'titanium', n, (False, False))
    # Inside: the wall in primer, a floor so that nothing shows through, the stiffening ring.
    p.lathe([(y1 - .02 * k, R - wall - .004), (y0 + .30 * H, R - wall - .004), (y0 + .30 * H, R * .80), (y0 + .36 * H, R * .79), (y0 + .36 * H, R * .74), (y0 + .24 * H, R * .72), (y0 + .24 * H, 0)], 'primer', n, (False, True))
    if not p.fine:
        return p
    count = max(4, 2 * round(1.6 * D ** .8 + .6))
    ring_ = min(72, max(16, round(D * 30)))
    p.bolts(R - .0046, y0 + .055 * H, ring_, 'steel', .0052, radial=True)
    p.bolts(R - .0046, y1 - .07 * H, ring_, 'steel', .0052, radial=True, phase=.02)
    hw, hh = .036 * k, .30 * H
    for a in angles(count, math.pi / count):
        # Housing of a separation nut astride the gap, its lid, the plug of the firing line.
        f = polar(a, S, gap) @ move(0, 0, .006)
        p.box((0, 0, 0), (2 * hw, hh, .018), 'cast', .004, f)
        p.box((0, 0, .010), (1.5 * hw, hh * .72, .004), 'anodBlack', .0015, f)
        for sx in (-1, 1):
            for sy in (-1, 1):
                p.bolt(f @ move(sx * hw * .8, sy * hh * .42, .009) @ turn('X', math.pi / 2), .004)
        # Inside: the catcher and a pusher spring beside it.
        g = polar(a, R - wall - .03 * k, y0 + .30 * H)
        p.lathe([(0, .024 * k), (.02 * k, .024 * k), (.03 * k, .016 * k), (.20 * H, .016 * k), (.20 * H, 0)], 'aluminium', 16, (False, True), g)
        g = polar(a + math.pi / count, R - wall - .035 * k, y0 + .30 * H)
        for i in range(4):
            p.torus(.016 * k, .0038 * k, .012 * k + i * .125 * H, 'steel', 10, 4, g)
        p.lathe([(.0, .010 * k), (.44 * H, .010 * k), (.44 * H, 0)], 'cadmium', 10, (False, True), g)
    # Firing line round the ring, clamped; hatched marks at the gap.
    line_y = gap - .21 * H
    p.lathe([(line_y - .005, S - .001), (line_y - .003, S + .006), (line_y + .003, S + .006), (line_y + .005, S - .001)], 'cable', n, (False, False))
    for a in angles(count * 2, .1):
        p.box((0, line_y, S + .003), (.012, .016, .006), 'steel', .001, turn('Y', a))
    # Umbilical plate.
    f = polar(.0, S, gap) @ move(0, 0, .004)
    for s in (-1, 1):
        p.box((0, s * .17 * H, 0), (.13 * k, .28 * H, .016), 'aluminium', .004, f)
        for x in (-.038, 0, .038):
            p.lathe([(0, .013 * k), (.004, .013 * k), (.004, .008 * k), (.007, .008 * k), (.007, 0)], 'anodBlack', 14, (False, True), f @ move(x * k, s * .17 * H, .008) @ turn('X', math.pi / 2))
    return p


def radial(ident='radialDecoupler', level=0):
    """Thrust fitting on the hull (-X) with a ball socket, two pneumatic pushers, and the shoe the booster is bolted to (+X)."""
    p = Hero(ident, (.3, .8, .5), None, level)
    X = turn('Z', -math.pi / 2)  # Y of the frame along +X
    # Shoes on either side.
    p.box((-.14, 0, 0), (.02, .8, .5), 'cowl', .008)
    p.box((.14, 0, 0), (.02, .8, .5), 'cowl', .008)
    for sz in (-1, 1):
        # Webs of the hull bracket, narrowing to the joint.
        p.prism([(-.36, -.132), (.36, -.132), (.12, .0), (-.12, .0)], .018, 'gloss', move(0, 0, sz * .15) @ Matrix(((0, 1, 0, 0), (1, 0, 0, 0), (0, 0, 1, 0), (0, 0, 0, 1))))
        p.prism([(-.30, .132), (.30, .132), (.10, .02), (-.10, .02)], .018, 'titanium', move(0, 0, sz * .115) @ Matrix(((0, 1, 0, 0), (1, 0, 0, 0), (0, 0, 1, 0), (0, 0, 0, 1))))
    p.cyl((-.005, 0, 0), .045, .36, 'steel', p.seg(32), .005, 'Z')
    p.box((0, 0, 0), (.09, .16, .20), 'forged', .015)
    for s in (-1, 1):
        # Pusher: cylinder on the hull, rod to the shoe.
        f = move(-.132, s * .30, 0) @ X
        p.lathe([(0, .055), (.015, .055, .004), (.02, .042), (.15, .042, .003), (.155, .034), (.17, .034, .002), (.17, .02)], 'gloss', p.seg(32), (False, False), f)
        p.lathe([(.16, .02), (.245, .02)], 'chrome', p.seg(20), (False, False), f)
        p.lathe([(.24, .034), (.268, .04)], 'steel', p.seg(24), (True, False), f)
        if p.fine:
            p.bolts(.048, .015, 6, 'steel', .006, at=f)
            tube(p, [f @ V((0, .12, .040)), f @ V((0, .12, .07)), V((-.128, s * .16, .09))], .006, 'steel', 8, .02)
            for x in (-.131, .131):
                for z in (-.20, .20):
                    for y in (.12, .24, .355):
                        p.bolt(move(x * .992, s * y, z) @ turn('Z', math.pi / 2 if x > 0 else -math.pi / 2), .0085)
    if p.fine:
        p.box((-.118, 0, .19), (.03, .16, .07), 'anodBlack', .005)
        p.box((-.10, 0, .19), (.006, .12, .05), 'tag', .001)
        p.harness([(-.104, .05, .21), (-.06, .06, .215), (-.02, .05, .20), (-.012, .04, .184)], .006, bend=.02, ends=('in', 'in'), clamps=0)
    return p


# ---------------------------------------------------------------- probe, battery, parachute
def probe(ident='probe', level=0):
    """Unmanned core: two bulkheads of the 1.25 m circle, between them eight equipment bays round a foil-wrapped middle: boxes
    with their lids, louvres over the radiators, a cable tray, star trackers looking out."""
    p = Hero(ident, (1.25, .4, 1.25), None, level)
    R, n = .625, 72 if p.fine else 36
    for s in (-1, 1):
        f = Matrix.Identity(4) if s > 0 else turn('X', math.pi)
        p.lathe([(.145, .54), (.145, R - .006), (.150, R), (.197, R), (.2, R - .003), (.2, .575), (.192, .565), (.186, .30), (.192, .28), (.192, .10), (.186, .09), (.186, 0)], 'cowl' if s > 0 else 'graphite', n, (False, True), f)
        if p.fine:
            p.bolts(.60, .1955, 36, 'steel', .0055, at=f)
            for a in angles(8, math.pi / 8):
                p.box((0, .189, .43), (.022, .009, .24), 'aluminium', .002, f @ turn('Y', a))
            p.bolts(.19, .192, 12, 'steel', .005, at=f)
    p.lathe([(-.146, .50), (.146, .50)], 'foilGold', n, (False, False))
    for i, a in enumerate(angles(8)):
        f = turn('Y', a)
        w = .36
        kind = i % 4
        # Posts between the bays.
        p.box((0, 0, .575), (.028, .292, .06), 'aluminium', .004, f @ turn('Y', math.pi / 8))
        if kind == 0:
            # Louvres over a radiator, some of them open, in a frame.
            p.box((0, 0, .540), (w, .25, .08), 'graphite', .008, f)
            for s_ in (-1, 1):
                p.box((s_ * (w / 2 - .012), 0, .589), (.024, .25, .022), 'aluminium', .003, f)
                p.box((0, s_ * .1145, .589), (w - .04, .021, .022), 'aluminium', .003, f)
            count = 8 if p.fine else 3
            for j in range(count):
                y = -.09 + (j + .5) * .18 / count
                p.box((0, y, .588), (w - .05, .185 / count, .0025), 'white', 0, f @ move(0, y, .588) @ turn('X', -.62 if j in (3, 4, 5) else -.22) @ move(0, -y, -.588))
        elif kind == 1:
            # A computer in a milled case on its flange, connectors along the foot; beside it a unit in foil.
            p.box((-.072, .012, .536), (.196, .205, .085), 'anodBlack', .006, f)
            p.box((-.072, .012, .500), (.214, .223, .018), 'aluminium', .002, f)
            p.box((.108, -.004, .530), (.118, .185, .075), 'foilGold', .014, f)
            if p.fine:
                for j in range(9):
                    p.box((-.072 + (j - 4) * .0195, .036, .583), (.0055, .135, .012), 'anodBlack', .001, f)
                p.box((-.072, -.060, .580), (.17, .028, .004), 'liner', .001, f)
                for x, long in ((-.135, .05), (-.075, .035), (-.03, .025)):
                    p.box((x + long / 2, -.060, .5822), (long, .0045, .001), 'graphite', 0, f)
                for sx in (-1, 1):
                    for y in (-.088, .112):
                        p.bolt(f @ move(-.072 + sx * .100, y, .509) @ turn('X', math.pi / 2), .0045)
                    p.box((.108, sx * .058 - .004, .530), (.121, .012, .078), 'ptfe', .004, f)
                for x in (-.135, -.093, -.051, -.009, .108):
                    # Connector, its backshell and the pigtail down to the loom.
                    y = -.0905 if x < .05 else -.0965
                    p.box((x, y - .004, .545), (.030, .014, .020), 'steel', .003, f)
                    p.pipe([f @ V((x, y - .008, .545)), f @ V((x, y - .022, .552)), f @ V((x + .012, -.125, .588))], .0055, 'cable', 7, .012, ('in', 'in'))
        elif kind == 2:
            p.box((0, 0, .535), (w, .23, .07), 'ceramic', .012, f)
            for x in (-.09, .09):
                g = f @ move(x, .01, .545) @ turn('X', math.pi / 2 - .12)
                p.lathe([(0, .052), (.05, .048, .003), (.064, .058, .002), (.064, .05), (.03, .035), (.03, 0)], 'anodBlack', p.seg(28), (False, True), g)
                p.lathe([(.034, .032), (.044, .018), (.046, 0)], 'darkGlass', p.seg(20), (False, True), g)
        else:
            # Access panel under a quarter-turn latch each side, a grounding strap.
            p.box((0, 0, .54), (w, .25, .085), 'aluminium', .008, f)
            p.box((0, 0, .584), (w * .86, .205, .006), 'gloss', .002, f)
            if p.fine:
                for sx in (-1, 1):
                    for y in (-.088, 0, .088):
                        g = f @ move(sx * w * .39, y, .587) @ turn('X', math.pi / 2)
                        p.lathe([(0, .0085), (.002, .0085, .0006), (.002, .006), (.0035, .006), (.0035, 0)], 'steel', 14, (False, True), g)
                        p.box((0, .0036, 0), (.010, .0012, .002), 'void', 0, g)
                p.box((-.045, .052, .5882), (.13, .030, .0012), 'liner', 0, f)
                for y, long in ((.060, .10), (.052, .07), (.044, .085)):
                    p.box((-.105 + long / 2, y, .5892), (long, .0035, .0006), 'graphite', 0, f)
                p.box((.09, -.035, .5882), (.05, .05, .0012), 'yellow', 0, f)
                p.box((.09, -.035, .5892), (.038, .006, .0006), 'graphite', 0, f @ move(.09, -.035, 0) @ turn('Z', .785) @ move(-.09, .035, 0))
    if p.fine:
        # The loom runs all the way round past the posts: a main bundle and a thinner one, laced and clamped.
        p.torus(.606, .0115, -.127, 'cable', 96, 10)
        p.torus(.609, .0060, -.1105, 'ptfe', 96, 7)
        for a in angles(48, .02):
            q = V((math.sin(a) * .606, -.127, math.cos(a) * .606))
            p.lathe([(-.0022, .0112), (-.0022, .0130), (.0022, .0130), (.0022, .0112)], 'liner', 10, (False, False), along((math.cos(a), 0, -math.sin(a)), q))
        for a in angles(8, math.pi / 8):
            p.box((0, -.119, .608), (.020, .040, .030), 'aluminium', .004, turn('Y', a))
            p.bolt(turn('Y', a) @ move(0, -.119, .6235) @ turn('X', math.pi / 2), .0045)
    return p


def battery(ident='battery', level=0):
    """Battery box: finned case on a rail frame, a strapped lid with its two big terminals under boots, breaker, gauge."""
    p = Hero(ident, (.8, .3, .5), None, level)
    y0 = -.15
    for z in (-1, 1):
        p.box((0, y0 + .011, z * .215), (.8, .022, .07), 'aluminium', .004)
        if p.fine:
            for x in (-.36, .36):
                p.bolt(move(x, y0 + .022, z * .215), .011)
    p.box((0, y0 + .115, 0), (.68, .19, .40), 'graphite', .012)
    for s in (-1, 1):
        for i in range(15 if p.fine else 5):
            p.box((-.30 + i * (.6 / (14 if p.fine else 4)), y0 + .11, s * .208), (.012, .15, .022), 'graphite', 0)
    p.box((0, y0 + .222, 0), (.70, .030, .42), 'cowl', .008)
    p.box((0, y0 + .239, 0), (.62, .006, .34), 'white', .002)
    # Clamping bars across it with their captive bolts, a handrail along one side.
    for x in (-.235, .235):
        p.box((x, y0 + .243, 0), (.045, .016, .43), 'aluminium', .004)
        for s in (-1, 1):
            p.box((x, y0 + .13, s * .222), (.045, .225, .016), 'aluminium', .004)
            p.lathe([(0, .017), (.004, .017, .001), (.004, .012), (.016, .012, .001), (.016, 0)], 'steel', p.seg(18), (False, True), move(x, y0 + .250, s * .155))
            if p.fine:
                p.lathe([(0, .0215), (.0015, .0215), (.0015, .016)], 'yellow', 24, (False, False), move(x, y0 + .2512, s * .155))
    p.pipe([(-.15, y0 + .238, .125), (-.15, y0 + .3 - (.0085 if p.fine else .011), .125), (.15, y0 + .3 - (.0085 if p.fine else .011), .125), (.15, y0 + .238, .125)], .0085 if p.fine else .011, 'yellow', 10, .022, ('in', 'in'))
    # Power connectors: locking rings, backshells, cables led down the case to the hull.
    for s in (-1, 1):
        f = move(s * .085, y0 + .241, -.055)
        p.lathe([(0, .034), (.006, .034, .002), (.006, .026), (.020, .026, .002), (.022, .021), (.022, 0)], 'anodBlack', p.seg(24), (False, True), f)
        if p.fine:
            for a in angles(12):
                p.box((0, 0, 0), (.006, .010, .004), 'steel', .001, f @ polar(a, .026, .013))
            tube(p, [(s * .085, y0 + .255, -.055), (s * .085, y0 + .282, -.075), (s * .090, y0 + .262, -.215), (s * .095, y0 + .19, -.236), (s * .095, y0 + .02, -.236)], .0125, 'cable', 10, .035)
            for y in (.17, .07):
                p.box((s * .095, y0 + y, -.232), (.045, .016, .034), 'aluminium', .003)
    if p.fine:
        # Data plate, lifting points and the relief valve.
        p.box((0, y0 + .2425, .045), (.17, .0015, .055), 'liner', 0)
        for i, long in enumerate((.12, .09, .14, .07)):
            p.box((-.075 + long / 2, y0 + .2435, .026 + i * .0125), (long, .0008, .004), 'graphite', 0)
        p.lathe([(0, .016), (.008, .016, .002), (.012, .010), (.020, .010, .002), (.020, 0)], 'steel', 16, (False, True), move(.17, y0 + .242, -.02))
        for x in (-.29, .29):
            for z in (-.15, 0, .15):
                p.bolt(move(x, y0 + .242, z), .006)
    return p


def parachute(ident='parachute', level=0):
    """Mortar can on its foot, over it the fabric pack under a lid of six petals held by a laced ring; risers down the side to
    their links, a pilot chute's cap, red pins to pull before flight."""
    p = Hero(ident, (.8, .4, .8), None, level)
    y0, n = -.2, p.seg(88) if p.fine else 32
    p.lathe([(y0, .397), (y0 + .003, .4), (y0 + .018, .4), (y0 + .021, .397), (y0 + .022, .352), (y0 + .20, .352), (y0 + .205, .368), (y0 + .225, .368, .003), (y0 + .23, .352)], 'graphite', n, (True, False))
    dome = [(y0 + .23, .352), (y0 + .262, .350), (y0 + .30, .333), (y0 + .335, .295), (y0 + .362, .235), (y0 + .377, .16), (y0 + .381, .10)]
    p.lathe(dome, 'cowl', n, (False, False))
    p.lathe([(y0 + .381, .10), (y0 + .386, .10, .002), (y0 + .388, .085), (y0 + .397, .07), (y0 + .4, .045), (y0 + .4, 0)], 'accent', p.seg(40), (False, True))
    if not p.fine:
        for a in angles(6):
            pts = [round_at(a, r + .003, y) for y, r in dome[::2]]
            p.strip(pts, .03, .003, 'strap', [round_at(a, 1, .6).normalized()] * len(pts), taper=False)
        return p
    s = Rev(dome)
    for a in angles(6):
        # Straps over the lid, a buckle, the riser below with its link on the foot.
        run, nrm = [], []
        for y, _ in [(q[0], 0) for q in dome[:-1]] + [(dome[-1][0] - .0005, 0)]:
            q, nn, _, _ = surface_frame(s, a, min(max(y, dome[0][0] + .002), dome[-1][0] - .002))
            run.append(q + nn * .0005)
            nrm.append(tuple(nn))
        p.strip(run, .034, .0035, 'strap', nrm, taper=False)
        f = turn('Y', math.pi / 2 - a)
        p.box((0, y0 + .215, .372), (.05, .034, .012), 'steel', .003, f)
        p.box((0, y0 + .115, .356), (.034, .17, .008), 'strap', .002, f)
        p.box((0, y0 + .036, .366), (.048, .032, .030), 'forged', .005, f)
        p.cyl((0, y0 + .036, .376), .008, .066, 'steel', 12, .001, 'X', f)
        # Petal gaps between the straps.
        b = a + math.pi / 6
        for r_ in (0,):
            line = [surface_frame(s, b, y)[:2] for y in (y0 + .234, y0 + .262, y0 + .30, y0 + .335, y0 + .362, y0 + .377)]
            for (q0, n0), (q1, n1) in zip(line, line[1:]):
                p.strip([q0 + n0 * .0002, q1 + n1 * .0002], .006, .0006, 'void', [tuple(n0), tuple(n1)], taper=False)
        g = turn('Y', math.pi / 2 - b)
        p.box((0, y0 + .245, .354), (.016, .03, .016), 'aluminium', .002, g)
        p.box((0, y0 + .11, .353), (.12, .11, .004), 'aluminium', .002, g)
        for sx in (-1, 1):
            for sy in (-1, 1):
                p.bolt(g @ move(sx * .05, y0 + .11 + sy * .045, .355) @ turn('X', math.pi / 2), .0045)
    p.bolts(.379, y0 + .021, 24, 'steel', .0065)
    f = turn('Y', math.pi / 2 - math.pi / 6)
    p.box((0, y0 + .125, .358), (.05, .03, .006), 'tag', .001, f)
    return p


# ---------------------------------------------------------------- radiators
def radiator(ident, level, W, H, T, folds):
    """Radiator panels standing on -Y: white face sheets over the flow tubes, headers top and bottom, a rotary joint for the
    coolant at the root; with `folds` > 1 hinged in between."""
    p = Hero(ident, (W, H, T), None, level)
    y0 = -H / 2
    p.soften[ident] = .3  # a clean white face, not the shade between its tubes
    foot = .10 if folds == 1 else .16
    r = T * .5
    f = move(0, y0, 0)
    p.lathe([(0, r * .98), (foot * .25, r * .98, .002), (foot * .3, r * .72), (foot, r * .72)], 'anodBlack', p.seg(24), (True, False), f)
    for s in (-1, 1):
        tube(p, [(0, y0 + foot * .8, 0), (s * W * .30, y0 + foot + .03, 0)], r * .42, 'gloss', 12, 0, True)
        tube(p, [(s * r * .5, y0 + foot * .2, r * .4), (s * W * .12, y0 + foot * .85, r * .4), (s * W * .16, y0 + foot + .02, 0)], min(.009, r * .3), 'steel', 8, .03)
    span = (H - foot) / folds
    gap = 0 if folds == 1 else .03
    for i in range(folds):
        a, b = y0 + foot + span * i + (gap / 2 if i else 0), y0 + foot + span * (i + 1) - (gap / 2 if i < folds - 1 else 0)
        cy, h = (a + b) / 2, b - a
        p.box((0, cy, 0), (W - .012, h - .03, T * .30), 'white', .002)
        p.box((0, a + .018, 0), (W, .036, T * .84), 'trim', .004)
        p.box((0, b - .014, 0), (W, .028, T * .84), 'trim', .004)
        for s in (-1, 1):
            p.box((s * (W / 2 - .007), cy, 0), (.014, h, T * (1 if i == 0 else .9)), 'trim', .002)
        tubes = (13 if W > 1 else 7) if p.fine else 5
        for j in range(tubes):
            x = -W / 2 + W * (j + .5) / tubes
            for s in (-1, 1):
                p.box((x, cy, s * T * .17), (.022, h - .05, T * .10), 'white', .0015)
                if p.fine:
                    p.box((x + W / tubes / 2, cy, s * T * .153), (.003, h - .06, .001), 'seam', 0) if j < tubes - 1 else None
        if i:
            for x in (-.42, -.14, .14, .42):
                q = move(x * W, a - gap / 2, 0)
                p.cyl((0, 0, 0), T * .30, .09, 'cadmium', p.seg(20), .002, 'X', q)
                p.box((0, 0, 0), (.05, gap + .04, T * .36), 'steel', .002, q)
            for x in (-.28, .28):
                tube(p, [(x * W, a - gap - .02, 0), (x * W + .03, a - gap / 2, T * .34), (x * W, a + .02, 0)], T * .12, 'braid', 8, .02)
    return p


# ---------------------------------------------------------------- frames
def lattice(ident, level, bays):
    """Welded frame of 1 m bays: four longerons, machined nodes at the corners, rungs, crossed ties with a plate where they
    meet, on which parts can stand."""
    p = Hero(ident, (1, bays, 1), None, level)
    a, r = .4775, .0225
    y0 = -bays / 2
    for sx in (-1, 1):
        for sz in (-1, 1):
            p.lathe([(y0 + .03, r), (-y0 - .03, r)], 'gloss', p.seg(20), (False, False), move(sx * a, 0, sz * a))
            for i in range(bays + 1):
                y = y0 + i
                y = min(max(y, y0 + .0325), -y0 - .0325)
                p.box((sx * (a - .0025), y, sz * (a - .0025)), (.05, .065, .05), 'aluminium', .008)
                if p.fine and bays == 1:
                    for f in (turn('Y', math.pi / 2 if sx > 0 else -math.pi / 2),):
                        for d in (-.018, .018):
                            p.bolt(move(sx * .495, y + d, sz * a) @ turn('Z', -sx * math.pi / 2), .006)
    level_ = lambda i: min(max(y0 + i, y0 + .0325), -y0 - .0325)
    for i in range(bays + 1):
        y = level_(i)
        for s in (-1, 1):
            tube(p, [(-a, y, s * a), (a, y, s * a)], r * .86, 'gloss', 16)
            tube(p, [(s * a, y, -a), (s * a, y, a)], r * .86, 'gloss', 16)
    for q in range(4):
        f = turn('Y', q * math.pi / 2)
        for i in range(bays):
            lo, hi = level_(i) + .02, level_(i + 1) - .02
            m = (lo + hi) / 2
            for s in (-1, 1):
                u, v = f @ V((s * (a - .02), lo, a)), f @ V((-s * (a - .02), hi, a))
                # (Thicker and painted in the light level: a hair of bright steel would be a row of dots there.)
                p.pipe([u, v], .0095 if p.fine else .0165, 'steel' if p.fine else 'gloss', 10 if bays == 1 else 8, 0, 'outlet')
                if p.fine:
                    for t in (.14,):
                        p.lathe([(-.03, .011), (-.026, .0155), (.026, .0155), (.03, .011)], 'cadmium', 10, (True, True), along(v - u, u.lerp(v, t)))
            p.lathe([(-.014, .07), (-.014, .078, .002), (.0175, .078, .003), (.0185, .06), (.0185, .02), (.013, .018), (.013, 0)], 'aluminium', p.seg(36), (True, True), f @ move(0, m, a) @ turn('X', math.pi / 2))
            if p.fine:
                p.bolts(.066, .0178, 6, 'steel', .006, at=f @ move(0, m, a) @ turn('X', math.pi / 2))
    for s in (-1, 1):
        # Ends: crossed members with their plate.
        y = s * (bays / 2 - .0325)
        for t in (-1, 1):
            tube(p, [(-a, y, -t * a), (a, y, t * a)], r * .7, 'gloss', 14)
        f = move(0, y, 0) @ (Matrix.Identity(4) if s > 0 else turn('X', math.pi))
        p.lathe([(-.02, .09), (-.02, .11, .003), (.0245, .11, .004), (.0268, .10), (.0268, .06), (.0325, .055), (.0325, .03), (.02, .028), (.02, 0)], 'aluminium', p.seg(48), (True, True), f)
        if p.fine:
            p.bolts(.088, .0268, 8, 'steel', .0075, at=f)
    return p


def boom(ident, level, L):
    """Tube strut with a flanged foot at either end, sleeve and weld, a clamped line along it."""
    p = Hero(ident, (.12, L, .12), None, level)
    h, n = L / 2, p.seg(36)
    p.lathe([(-h + .05, .036), (h - .05, .036)], 'gloss', n, (False, False))
    for s in (-1, 1):
        f = Matrix.Identity(4) if s > 0 else turn('X', math.pi)
        p.lathe([(h - .13, .036), (h - .128, .042, .001), (h - .05, .042), (h - .035, .046), (h - .018, .058), (h - .015, .06), (h - .006, .06), (h - .004, .058), (h - .004, .042), (h, .040), (h, .02), (h - .006, .018), (h - .006, 0)], 'aluminium', n, (False, True), f)
        if p.fine:
            for a in angles(4, math.pi / 4):
                p.bolt(f @ polar(a, .05, h - .0040), .005)
                p.bolt(f @ polar(a, .0416, h - .09) @ turn('X', math.pi / 2), .005)
    if p.fine:
        tube(p, [(.040, -h + .12, .012), (.040, h - .12, .012)], .005, 'cable', 7)
        for i in range(max(2, round(L / .4))):
            y = -h + .2 + (L - .4) * i / max(1, round(L / .4) - 1)
            p.lathe([(y - .007, .0355), (y - .007, .0385), (y + .007, .0385), (y + .007, .0355)], 'steel', 20, (False, False))
            p.box((.043, y, .012), (.014, .014, .018), 'steel', .002)
    return p


def deck_panel(ident='deckPanel', level=0):
    """2 m square plate: edge frame, non-slip deck on top, ribs below, sunk lashing points, joint screws along the edge."""
    p = Hero(ident, (2, .1, 2), None, level)
    p.box((0, .0325, 0), (1.94, .023, 1.94), 'deckGrey', 0)
    for s in (-1, 1):
        p.box((s * .985, 0, 0), (.03, .1, 2), 'cowl', .004)
        p.box((0, 0, s * .985), (1.94, .1, .03), 'cowl', .004)
        p.box((s * .955, .0425, 0), (.03, .004, 1.88), 'aluminium', 0)
        p.box((0, .0425, s * .955), (1.94, .004, .03), 'aluminium', 0)
        for t in (-.33, .33):
            p.box((t, -.012, 0), (.03, .07, 1.94), 'interior', 0)
        p.box((0, -.012, s * .33), (1.94, .07, .03), 'interior', 0)
        if p.fine:
            for i in range(12):
                d = -.935 + 1.87 * i / 11
                p.bolt(move(s * .955, .0438, d), .008)
                p.bolt(move(d, .0438, s * .955), .008)
            for t in (-1, 1):
                f = move(s * .62, .0445, t * .62)
                p.lathe([(-.004, .062), (.0012, .062), (.0012, .046), (-.012, .034), (-.012, 0)], 'steel', 28, (False, True), f)
                p.box((0, -.003, 0), (.012, .008, .085), 'galvanised', .002, f)
    if p.fine:
        for t in (-.5, .5):
            p.box((0, .0444, t), (1.86, .0008, .004), 'void', 0)
        p.box((0, .0444, 0), (.004, .0008, 1.86), 'void', 0)
    return p


BUILDERS = {
    'decouplerSmall': lambda i, l: separation(i, l, .625, .16), 'decoupler': lambda i, l: separation(i, l, 1.25, .22),
    'decouplerLarge': lambda i, l: separation(i, l, 2.5, .32), 'decouplerXL': lambda i, l: separation(i, l, 3.75, .4),
    'decouplerXXL': lambda i, l: separation(i, l, 6, .5), 'radialDecoupler': radial,
    'probe': probe, 'battery': battery, 'parachute': parachute,
    'radiator': lambda i, l: radiator(i, l, 2, 1, .06, 1), 'radiatorLarge': lambda i, l: radiator(i, l, 2, 6, .08, 3),
    'truss': lambda i, l: lattice(i, l, 1), 'girder': lambda i, l: lattice(i, l, 4),
    'boom1': lambda i, l: boom(i, l, 1), 'boom2': lambda i, l: boom(i, l, 2), 'boom4': lambda i, l: boom(i, l, 4),
    'deckPanel': deck_panel,
}
build_all(BUILDERS)
