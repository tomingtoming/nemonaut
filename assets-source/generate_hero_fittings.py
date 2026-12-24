"""Fittings. Run with  blender --background --python assets-source/generate_hero_fittings.py
  rcs; dockingPort, dockingPortSmall; solar, solarLarge, solarArray; dishSmall, dishLarge, dishPost
  armFolded, powerUnit; navLightRed, navLightGreen, navLightWhite, strobe, searchlight
  ladder, whipAntenna, bladeAntenna, satDome, cameraMast, bollard
Most stand on -Y; what stands on a curved skin has its plate in the node `Saddle` (src/saddles.ts).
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


def saddle(p, y0, w, h, corner, m='graphite', t=.006, bolts=True, inner=None):
    """Bed plate on the plane Y = y0, w along X and h along Z, its edge thinned out; screws round it."""
    base = rounded_rect(w, h, corner, 5 if p.fine else 2)
    pts = []
    for a, b in zip(base, base[1:] + base[:1]):
        k = max(1, math.ceil(math.dist(a, b) / (.05 if p.fine else .3)))
        pts += [(a[0] + (b[0] - a[0]) * i / k, a[1] + (b[1] - a[1]) * i / k) for i in range(k)]
    n = len(pts)
    row = lambda s, y: [V((x * s, y0 + y, z * s)) for x, z in pts]
    e = 1 - 2 * t / min(w, h)
    rows = [row(1, -.02), row(1, t * .3), row(e, t), row(.7, t), row(.35, t)]
    with p.node('Saddle'):
        for a, b in zip(rows, rows[1:]):
            p.add(a + b, [(i, n + i, n + (i + 1) % n, (i + 1) % n) for i in range(n)], m)
        p.add(rows[-1], [tuple(reversed(range(n)))], m)
        if bolts and p.fine:
            for x, z in rounded_rect(w * .84, h * .84, corner * .7, 1):
                p.bolt(move(x, y0 + t, z), min(.008, w * .03))


# ---------------------------------------------------------------- thrusters
def rcs(ident='rcs', level=0):
    """Thruster block on a saddle: a machined valve body with a bell on each face, feed lines, heater wraps, blast plate."""
    S = .24
    p = Hero(ident, (.48, .48, .48), None, level)
    saddle(p, -S, .40, .40, .07, 'cowl', .007)
    n = p.seg(36)
    p.lathe([(-S, .125), (-S + .02, .115, .006), (-.13, .085), (-.10, .085)], 'cowl', n, (False, False))
    p.box((0, -.01, 0), (.17, .20, .17), 'aluminium', .018)
    for a in range(4):
        f = turn('Y', a * math.pi / 2) @ turn('Z', -math.pi / 2)  # Y of the frame outwards along X
        bell = [(.075, .042), (.095, .042, .003), (.10, .024), (.112, .019), (.13, .027), (.165, .043), (.205, .054), (S, .060)]
        with p.tone(heat=lambda v: min(.62, .2 + .5 * max(abs(v.x), abs(v.z)) / S)):
            p.lathe(bell, 'niobium', n, (False, False), f)
            p.lathe([(S, .060), (S - .003, .056), (.205, .050), (.165, .039), (.13, .022), (.115, .012), (.115, 0)], 'niobium', n, (False, True), f)
        if p.fine:
            p.bolts(.035, .095, 6, 'steel', .0055, at=f)
            # Valve beside each bell, its line back to the body.
            g = f @ move(0, .105, .062)
            p.lathe([(-.03, .012), (-.03, .017, .002), (.028, .017, .002), (.03, .010), (.04, .008), (.04, 0)], 'anodBlack', 12, (True, True), g)
            tube(p, [f @ V((0, .108, .046)), f @ V((0, .116, .015))], .005, 'steel', 6)
    f = Matrix.Identity(4)
    with p.tone(heat=lambda v: min(.62, .2 + .5 * max(0, v.y) / S)):
        p.lathe([(.085, .042), (.10, .042, .003), (.105, .024), (.115, .019), (.13, .027), (.165, .043), (.205, .054), (S, .060)], 'niobium', n, (False, False))
        p.lathe([(S, .060), (S - .003, .056), (.205, .050), (.165, .039), (.13, .022), (.115, .012), (.115, 0)], 'niobium', n, (False, True))
    if p.fine:
        for a in angles(4, math.pi / 4):
            q = round_at(a, .108, -.10)
            tube(p, [V((q.x, -S + .005, q.z)), q, round_at(a, .085, -.06)], .006, 'braid', 7, .03)
        p.box((.0, -.155, .096), (.09, .05, .012), 'anodBlack', .003)
        p.harness([(.03, -.15, .1), (.05, -.12, .115), (.06, -.05, .1), (.06, -.02, .082)], .0045, bend=.02, ends=('in', 'in'), clamps=0)
    return p


# ---------------------------------------------------------------- docking
def docking(ident, level, D, H, lug):
    """Androgynous port: a flush foot, collar, soft-capture ring with three guide petals on six struts, twin seals with hooks
    round the tunnel, a hatch with its window and handle. The mating plane is the top of the box."""
    p = Hero(ident, (D, H, D), None, level)
    R, y0, y1 = D / 2, -H / 2, H / 2
    k = D / 1.25
    n = (80 if k > .7 else 64) if p.fine else 32
    c = .003
    p.lathe([(y0, R - c), (y0 + c, R), (y0 + .30 * H, R), (y0 + .33 * H, R - .012 * k)], 'cowl', n, (True, False))
    rs, rt = .76 * R, .57 * R  # hard-dock ring's outer edge, tunnel
    # Collar up to the hard-dock ring: a machined flange with two seals and the hooks' windows.
    ym = y0 + .62 * H
    p.lathe([(y0 + .33 * H, R - .012 * k), (y0 + .36 * H, rs + .05 * R), (ym - .02 * H, rs + .02 * R)], 'graphite', n, (False, False))
    p.lathe([(ym - .02 * H, rs + .02 * R), (ym, rs), (ym, rt + .02 * R), (ym - .04 * H, rt), (y0 + .12 * H, rt)], 'aluminium', n, (False, False))
    for r, w in ((.665 * R, .010 * R), (.705 * R, .010 * R)) if p.fine else ((.685 * R, .030 * R),):
        p.lathe([(ym - .001, r - w), (ym + .012 * H, r - w * .6), (ym + .012 * H, r + w * .6), (ym - .001, r + w)][::-1], 'rubber', n, (False, False))
    hooks = 12
    if p.fine:
        for a in angles(hooks, .13):
            f = polar(a, .615 * R, ym)
            p.box((0, .001, 0), (.05 * R, .004, .03 * R), 'void', 0, f)
            p.box((0, .012 * H, 0), (.028 * R, .05 * H, .014 * R), 'steel', .002, f)
        p.bolts(rs - .012 * R, ym, 24, 'steel', max(.004, .008 * k), phase=.05)
    # Hatch at the tunnel's end.
    yh = y0 + .14 * H
    p.lathe([(yh, rt), (yh, rt * .93), (yh + .05 * H, rt * .90, .003), (yh + .05 * H, rt * .4), (yh + .09 * H, rt * .36), (yh + .09 * H, rt * .26), (yh + .06 * H, rt * .24), (yh + .06 * H, 0)], 'white', p.seg(56), (False, True))
    p.lathe([(yh + .062 * H, rt * .24), (yh + .062 * H, 0)], 'darkGlass', p.seg(32), (False, True))
    if p.fine:
        for a in angles(8):
            f = polar(a, rt * .66, yh + .05 * H)
            p.box((0, .006, 0), (.018 * k, .02 * H, rt * .42), 'white', .002, f)
        p.torus(rt * .55, .012 * k, yh + .16 * H, 'yellow', p.seg(48), 8)
        for a in angles(4, .4):
            tube(p, [round_at(a, rt * .55, yh + .16 * H), round_at(a, rt * .55, yh + .04 * H)], .009 * k, 'steel', 8)
    # Soft-capture ring: its three petals lean inwards and reach the mating plane.
    yr = y1 - .20 * H
    r0, r1 = .60 * R, .735 * R
    p.lathe([(yr - .05 * H, r1 - .02 * R), (yr - .03 * H, r1), (yr + .03 * H, r1), (yr + .05 * H, r1 - .02 * R), (yr + .05 * H, r0 + .03 * R), (yr + .03 * H, r0 + .015 * R), (yr - .05 * H, r0 + .02 * R), (yr - .05 * H, r1 - .02 * R)], 'steel', n)
    for a in angles(3, math.pi / 2):
        rows = []
        span = math.radians(29)
        for j in range(6 if p.fine else 3):
            t = j / (5 if p.fine else 2)
            y = yr + .03 * H + (y1 - yr - .03 * H) * t
            wide = span * (1 - .42 * t ** 1.6)
            r = r1 - .03 * R - .13 * R * t ** 1.3
            rows.append([(round_at(a + wide * u, r, y), round_at(a + wide * u, r - .022 * R, y)) for u in [-1 + 2 * i / (10 if p.fine else 4) for i in range(11 if p.fine else 5)]])
        rings = [[o for o, _ in row] + [i for _, i in row[::-1]] for row in rows]
        p.loft(rings, 'steel')
        if p.fine:
            # Capture latch in the petal's window.
            f = polar(a, r1 - .075 * R, yr + .45 * (y1 - yr))
            p.box((0, 0, .012 * k), (.12 * R, .28 * (y1 - yr) + .01, .014 * k), 'anodBlack', .003, f)
            p.box((0, .002, .022 * k), (.05 * R, .16 * (y1 - yr) + .006, .012 * k), 'cadmium', .002, f)
    for i, a in enumerate(angles(6, math.pi / 6)):
        b = a + math.radians(17) * (1 if i % 2 else -1)
        lo, hi = round_at(a, .70 * R, ym - .01 * H), round_at(b, .665 * R, yr - .03 * H)
        tube(p, [lo, lo.lerp(hi, .55)], .016 * k, 'anodBlack', 12)
        tube(p, [lo.lerp(hi, .5), hi], .009 * k, 'chrome', 10)
    if p.fine:
        # Alignment target and two lamps on the foot, umbilical plugs, reflectors.
        for a in angles(3, -math.pi / 6):
            f = polar(a, .885 * R, y0 + .345 * H)
            p.box((0, .008, 0), (.16 * R, .02 * H + .008, .07 * R), 'anodBlack', .003, f)
            for x in (-.04, .04):
                p.lathe([(0, .02 * R), (.02 * k + .006, .02 * R, .001), (.02 * k + .006, .012 * R), (.012, 0)], 'brass', 14, (False, True), f @ move(x * R, .01, 0))
        for a in (math.pi / 2 + .0, -math.pi / 2):
            f = polar(a, .90 * R, y0 + .34 * H)
            p.lathe([(0, .035 * R), (.012, .035 * R, .002), (.012, .026 * R), (.008, 0)], 'white', 20, (False, True), f)
            p.box((0, .0095, 0), (.05 * R, .002, .008 * R), 'graphite', 0, f)
            p.box((0, .0095, 0), (.008 * R, .002, .05 * R), 'graphite', 0, f)
    return p


# ---------------------------------------------------------------- solar wings
def solar(ident, level, L, W, T, panels, cell):
    """Wing along X from its root at -L/2 that folds (src/solar-wings.ts): node `SolarYoke` turns on a hinge along Y at the root,
    the panels `SolarPanel0`... each on a hinge at the last one's edge, alternately on its front and its back. Panels in slim
    frames, cells in strings with their bus bars, ribs and the harness behind. The measures (pivot, span, yoke, step) are
    those of solar-wings.ts."""
    p = Hero(ident, (L, W, T), None, level)
    x0 = -L / 2
    span = L / (panels + .5)
    yoke = .5 * span
    r = min(T * .42, .05)
    step = .55 * T
    n = p.seg(28)
    # Root: a bracket on the hull with the hinge's drum and its motor.
    p.lathe([(-.11 * W, r * .62), (.11 * W, r * .62)], 'anodBlack', n, (True, True), move(x0 + r, 0, 0))
    for s in (-1, 1):
        p.lathe([(-.022 * W, r), (.022 * W, r)], 'aluminium', n, (True, True), move(x0 + r, s * .10 * W, 0))
        p.box((x0 + r * .5, s * .10 * W, 0), (r, .036 * W, r * 1.8), 'aluminium', .003)
    p.origins['SolarYoke'] = (x0 + r, 0, 0)
    with p.node('SolarYoke'):
        p.lathe([(-.075 * W, r * .84), (.075 * W, r * .84)], 'anodBlack', n, (True, True), move(x0 + r, 0, 0))
        for s in (-1, 1):
            tube(p, [V((x0 + r, s * W * .06, 0)), V((x0 + yoke - .004, s * W * .42, 0))], r * .42, 'white', 12, 0, True)
        p.box((x0 + yoke - .008, 0, 0), (.016, W * .90, T * .30), 'white', 0)
        if p.fine:
            tube(p, [(x0 + r * 1.6, 0, -r * .5), (x0 + yoke * .7, W * .13, -r * .5), (x0 + yoke - .02, W * .16, -T * .16)], min(.006, T * .07), 'kapton', 7, .03)
    gap = min(.02, span * .02)
    t = T * .30
    for i in range(panels):
        hinge = x0 + yoke + span * i
        a, b = hinge + gap / 2, hinge + span - (0 if i == panels - 1 else gap / 2)
        cx, w = (a + b) / 2, b - a
        z = (.5 if i % 2 == 0 else -.5) * step
        name = 'SolarPanel%d' % i
        p.origins[name] = (hinge, 0, z)
        with p.node(name):
            # Honeycomb plate: cells in front, a dark back; a frame's edge round it.
            p.box((cx, 0, 0), (w, W, t), 'carbon', 0)
            e = min(.02, W * .02)
            p.add([V((a + e, -W / 2 + e, t / 2 + .0006)), V((b - e, -W / 2 + e, t / 2 + .0006)), V((b - e, W / 2 - e, t / 2 + .0006)), V((a + e, W / 2 - e, t / 2 + .0006))], [(0, 1, 2, 3)], 'cells')
            for s in (-1, 1):
                p.box((cx, s * (W / 2 - e / 2), 0), (w, e, T * .5), 'aluminium', 0)
                p.box((cx + s * (w / 2 - e / 2), 0, 0), (e, W, T * .5), 'aluminium', 0)
            # Ribs behind, inside the frame's depth: folded, the next panel lies on them.
            ribs = max(2, round(w / .5)) if p.fine else 1
            for j in range(ribs):
                p.box((a + w * (j + .5) / ribs, 0, -T * .20), (.012, W * .94, T * .10), 'aluminium', 0)
            for s in (-1, 1):
                p.box((cx, s * W * .27, -T * .20), (w * .98, .014, T * .10), 'aluminium', 0)
                # Its half of the hinge.
                q = move(hinge, s * W * .27, z)
                p.cyl((0, 0, 0), min(.012, T * .16), .07 * min(1, W), 'steel', 12, .001, 'Y', at=q)
                if p.fine:
                    p.box((.018, 0, 0), (.036, .05 * min(1, W), T * .06), 'cadmium', 0, q)
            if p.fine:
                p.box((a + .05, W * .40, -T * .18), (.05, .09, T * .12), 'anodBlack', 0)
                p.box((cx, W * .16, -T * .20), (w * .96, .012, T * .08), 'kapton', 0)
    # The size: the box in Z.
    p.box((x0 + r, 0, 0), (.02, .02, T), 'aluminium', 0)
    return p


def solar_deck(ident='solarDeck', level=0):
    """Panel that lies on a deck: two frames of cells on six short feet, hinge between them, connector and loom at one end.
    Stands on -Z."""
    L, W, T = 1.8, 1.0, .12
    p = Hero(ident, (L, W, T), None, level)
    top, zb = T / 2, -T / 2
    p.box((0, 0, top - .0165), (L - .004, W - .004, .017), 'carbon', 0)
    e = .024
    for s in (-1, 1):
        cx, w = s * (L / 4 + .004), L / 2 - .008
        x0, x1 = cx - w / 2 + e, cx + w / 2 - e
        p.add([V((x0, -W / 2 + e, top - .0072)), V((x1, -W / 2 + e, top - .0072)), V((x1, W / 2 - e, top - .0072)), V((x0, W / 2 - e, top - .0072))], [(0, 1, 2, 3)], 'cells')
        for t in (-1, 1):
            p.box((cx, t * (W / 2 - e / 2), top - .02), (w, e, .04), 'aluminium', .003 if p.fine else 0)
            p.box((cx + t * (w / 2 - e / 2), 0, top - .02), (e, W, .04), 'aluminium', .003 if p.fine else 0)
        if p.fine:
            for x in (x0 - e * .5, x1 + e * .5):
                for y in (-.4, -.13, .13, .4):
                    p.bolt(move(x, y * W, top) @ turn('X', math.pi / 2) @ move(0, -.004, 0), .005)
    p.box((0, 0, top - .02), (L, .02, .03), 'aluminium', 0)
    for x in (-.70, 0, .70):
        for s in (-1, 1):
            q = move(x, s * .36, 0) @ turn('X', math.pi / 2)  # Y up the foot
            p.lathe([(zb, .045), (zb + .008, .045, .002), (zb + .010, .02), (top - .03, .016)], 'gloss', p.seg(24), (True, False), q)
            if p.fine:
                p.bolts(.034, zb + .008, 4, 'steel', .0048, at=q)
    for y in (-.36, .36):
        p.box((0, y, top - .034), (L * .96, .03, .014), 'aluminium', 0)
    if p.fine:
        p.box((-.82, .1, top - .05), (.07, .12, .035), 'anodBlack', .004)
        p.harness([(-.80, .06, top - .055), (-.74, 0, zb + .03), (-.70, -.04, zb + .016), (-.62, -.06, zb + .010)], .008, bend=.03, ends=('in', 'outlet'), clamps=0)
    return p


# ---------------------------------------------------------------- dishes
def dish(ident, level, D, H, post=0.0):
    """Reflector looking up (+Y) on a two-axis mount: base with the azimuth drive, fork, elevation motor, ribbed back, feed on
    three legs."""
    p = Hero(ident, (D, H, D), None, level)
    y0, R = -H / 2, D / 2
    n = p.seg(72) if p.fine else 28
    f = .6 * D  # a shallow reflector; its sub-reflector stands before the focus
    depth = R * R / (4 * f)
    v = y0 + post + .19 * D  # vertex
    rim = v + depth
    prof = [(v + (R * t) ** 2 / (4 * f), R * t) for t in ((0, .12, .25, .4, .55, .7, .85, .97) if p.fine else (0, .4, .75, .97))]
    p.lathe(prof[::-1] + [(prof[0][0], 0)], 'white', n, (False, True), flip=False)
    # Rolled rim, back shell, ribs.
    p.lathe([(rim - .012 * D, R * .97), (rim - .008 * D, R), (rim + .004 * D, R), (rim + .004 * D, R * .985), (rim - .004 * D, R * .968)], 'aluminium', n, (False, False))
    back = [(y - .012 * D, r) for y, r in prof]
    p.lathe([(back[0][0], 0)] + back[1:] + [(rim - .012 * D, R * .97)], 'white', n, (True, False))
    if p.fine:
        for a in angles(12 if D > 1 else 8):
            pts = [round_at(a, r, y - .014 * D) for y, r in prof[2:]]
            p.strip(pts, .012 * D, .03 * D, 'white', [(0, -1, 0)] * len(pts), taper=True)
        p.lathe([(back[3][0] - .035 * D, R * .38), (back[3][0] - .035 * D, R * .42), (back[3][0] + .0, R * .42)][::-1], 'aluminium', p.seg(48), (False, False))
    # Feed: horn at the focus on three legs, a sub-reflector above.
    top = H / 2
    yf = top - .035 * D
    p.lathe([(v + .0, .055 * D), (v + .10 * D, .045 * D), (v + .13 * D, .03 * D), (v + .16 * D, .038 * D), (v + .16 * D, 0)], 'aluminium', p.seg(28), (False, True))
    p.lathe([(top - .055 * D, 0), (top - .045 * D, .05 * D), (top - .03 * D, .075 * D), (top - .02 * D, .075 * D, .002), (top, .03 * D), (top, 0)], 'white', p.seg(36), (True, True))
    for a in angles(3, math.pi / 2):
        tube(p, [round_at(a, R * .74, v + (R * .74) ** 2 / (4 * f) - .004 * D), round_at(a, .06 * D, top - .03 * D)], .008 * D, 'white', 10, 0, True)
    # Mount: fork with trunnions behind the vertex.
    ye = v - .05 * D
    p.lathe([(ye - .03 * D, 0), (ye - .03 * D, .075 * D), (v + .004, .09 * D)], 'trim', p.seg(28), (True, False))
    p.cyl((0, ye - .012 * D, 0), .035 * D, .30 * D, 'steel', p.seg(24), .003, 'X')
    yb = y0 + (post or 0)
    for s in (-1, 1):
        lo, hi = yb + .06 * D, ye - .012 * D
        p.prism([(-.075 * D, lo), (.075 * D, lo), (.045 * D, hi), (.02 * D, hi + .045 * D), (-.02 * D, hi + .045 * D), (-.045 * D, hi)], .022 * D, 'trim', move(s * .125 * D, 0, 0) @ turn('Y', math.pi / 2))
    p.lathe([(-.06 * D, .04 * D), (-.055 * D, .055 * D, .003), (.02 * D, .055 * D, .003), (.03 * D, .04 * D)], 'anodBlack', p.seg(24), (True, True), move(.185 * D, ye - .012 * D, 0) @ turn('Z', -math.pi / 2))
    p.lathe([(yb, .17 * D), (yb + .012 * D, .17 * D, .003), (yb + .018 * D, .14 * D), (yb + .06 * D, .135 * D, .004), (yb + .07 * D, .12 * D), (yb + .07 * D, 0)], 'trim', p.seg(48), (not post, True))
    if post:
        p.lathe([(y0, .19 * D), (y0 + .01, .19 * D, .003), (y0 + .012, .09 * D), (y0 + .06, .06 * D), (yb + .004, .06 * D)], 'cowl', p.seg(32), (True, False))
    if p.fine:
        p.bolts(.155 * D, yb + .012 * D, 12, 'steel', max(.004, .007 * D))
        p.harness([(.06 * D, yb + .066 * D, .08 * D), (.07 * D, yb + .11 * D, .11 * D), (.04 * D, ye - .06 * D, .1 * D), (.02 * D, ye - .01 * D, .068 * D)], .006 * max(.7, D), bend=.05 * D, ends=('in', 'in'), clamps=0)
    return p


# ---------------------------------------------------------------- rover's things
def arm_folded(ident='armFolded', level=0):
    """Sampling arm stowed along a deck's edge: 0.9 m along X; shoulder, two links side by side, turret with drill and scoop."""
    p = Hero(ident, (.95, .3, .3), None, level)
    y0 = -.15
    p.box((0, y0 + .006, 0), (.95, .012, .3), 'cowl', .003)
    p.box((-.38, y0 + .012, 0), (.17, .024, .27), 'cowl', .004)
    n = p.seg(28)

    def joint(c, r, w, axis='Z'):
        p.cyl(c, r, w, 'anodBlack', n, .006, axis)
        p.cyl(c, r * .55, w + .014, 'aluminium', p.seg(20), .003, axis)
    p.lathe([(0, .075), (.09, .07, .006), (.10, .055)], 'white', n, (False, True), move(-.38, y0 + .024, -.03))
    # The shoulder's housing reaches up round the root of the upper arm.
    joint((-.38, .01, -.002), .055, .186)
    a, b, c = V((-.38, .01, .055)), V((.36, .02, .055)), V((-.12, .08, -.03))
    tube(p, [a, b], .03, 'white', 18)
    joint((.36, .02, .02), .05, .17)
    a2, b2 = V((.36, .025, -.045)), c + V((0, 0, -.015))
    tube(p, [a2, b2], .026, 'white', 18)
    # Each link is flanged to the housings it runs between.
    for u, w, r, d in ((a, b, .03, .050), (b, a, .03, .046), (a2, b2, .026, .046), (b2, a2, .026, .038)):
        t_ = (w - u).normalized()
        f_ = along(t_, u + t_ * d)
        p.lathe([(-.012, r * .9), (-.012, r + .010, .002), (.006, r + .010, .002), (.008, r + .004), (.030, r + .003, .001), (.032, r * .98)], 'aluminium', p.seg(26), (False, False), f_)
        if p.fine:
            p.bolts(r + .0065, .006, 8, 'steel', .0032, at=f_)
    joint(tuple(c + V((0, 0, -.015))), .042, .11)
    t = c + V((-.10, -.0, -.02))
    p.lathe([(-.05, .07), (.05, .07, .006), (.06, .05), (.06, 0)], 'graphite', n, (True, True), move(*t) @ turn('Z', math.pi / 2))
    p.lathe([(0, .022), (.11, .022), (.12, .008), (.16, .006), (.17, 0)], 'steel', 16, (True, True), move(t.x - .03, t.y - .055, t.z) @ turn('X', math.pi) @ turn('Z', .0) @ move(0, -.07, 0))
    p.box((t.x - .02, t.y + .03, t.z - .06), (.09, .06, .05), 'cast', .008)
    p.box((t.x, t.y + .0, t.z + .065), (.06, .08, .04), 'gloss', .006)
    for x in (-.02, .25):
        p.box((x, y0 + .06, .02), (.03, .12, .15), 'aluminium', .004)
        p.box((x, y0 + .008, .02), (.09, .016, .2), 'cowl', .003)
    if p.fine:
        for x in (-.02, .25):
            p.box((x, .055, .055), (.026, .012, .08), 'strap', .003)
        p.harness([(-.35, .03, .09), (-.25, .044, .092), (.2, .052, .092), (.32, .05, .10)], .006, bend=.04, ends=('in', 'in'), clamps=.18, stand=(0, 0, -1))
        for sx in (-1, 1):
            for sz in (-1, 1):
                p.bolt(move(-.38 + sx * .075, y0 + .024, sz * .12), .007)
    p.box((.36, y0 + .07, .02), (.05, .13, .06), 'aluminium', .004)
    return p


def power_unit(ident='powerUnit', level=0):
    """Radioisotope power unit: a barrel with eight cooling fins, end caps, a cradle on its base, a warning trefoil's plate."""
    p = Hero(ident, (.5, .45, .5), None, level)
    y0 = -.225
    n = p.seg(40)
    c = .015
    f = move(0, c, 0) @ turn('X', math.pi / 2)  # barrel along Z
    p.lathe([(-.245, 0), (-.245, .07), (-.225, .105, .008), (.225, .105, .008), (.245, .07), (.245, 0)], 'white', n, (True, True), f)
    for a in angles(8, math.pi / 8):
        p.prism([(.10, -.215), (.200, -.215), (.206, -.20), (.206, .20), (.200, .215), (.10, .215)], .005, 'graphite', f @ turn('Y', a))
        if p.fine:
            p.prism([(.1, -.215), (.125, -.215), (.105, .0), (.125, .215), (.1, .215)], .014, 'white', f @ turn('Y', a))
    for z in (-.15, .15):
        p.box((0, y0 + .02, z), (.30, .04, .05), 'aluminium', .004)
        for s in (-1, 1):
            tube(p, [V((s * .12, y0 + .03, z)), V((s * .055, c - .08, z))], .012, 'aluminium', 10)
    p.box((0, y0 + .006, 0), (.5, .012, .5), 'cowl', .003)
    p.box((0, c + .1055, 0), (.09, .003, .09), 'yellow', 0)
    if p.fine:
        for a in angles(3, .52):
            g = move(0, c + .1078, 0) @ turn('Y', a)
            p.add([g @ V((.008, 0, -.004)), g @ V((.032, 0, -.017)), g @ V((.036, 0, 0)), g @ V((.032, 0, .017)), g @ V((.008, 0, .004))], [(4, 3, 2, 1, 0)], 'graphite')
        p.bolts(.09, .226, 10, 'steel', .005, at=f)
    p.box((0, .2245, 0), (.002, .001, .002), 'graphite', 0)
    return p


# ---------------------------------------------------------------- lights
def nav_light(ident, level, colour):
    """Side light: a streamlined foot, the lit glass under a clear cover. 14 cm long along Z."""
    p = Hero(ident, (.07, .06, .14), None, level)
    n = 32 if p.fine else 8
    y0 = -.03

    def ring(s, y):
        return [V((s * .035 * math.cos(TAU * i / n), y, -s * .07 * math.sin(TAU * i / n))) for i in range(n)]
    p.loft([ring(1, y0), ring(1, y0 + .006), ring(.93, y0 + .012), ring(.86, y0 + .013)], 'cowl', (True, False))
    p.loft([ring(.86, y0 + .013), ring(.84, y0 + .03), ring(.68, y0 + .046), ring(.4, y0 + .056), ring(.1, y0 + .06)], colour, (False, True))
    if p.fine:
        for s in (-1, 1):
            p.bolt(move(0, y0 + .0125, s * .0632), .0032)
    return p


def strobe(ident='strobe', level=0):
    """Rotating beacon: a red-amber dome on a ribbed foot."""
    p = Hero(ident, (.12, .13, .12), None, level)
    y0 = -.065
    p.lathe([(y0, .06), (y0 + .012, .06, .002), (y0 + .018, .05), (y0 + .035, .048), (y0 + .038, .052, .001), (y0 + .046, .052, .001), (y0 + .047, .044)], 'graphite', p.seg(40), (True, False))
    p.lathe([(y0 + .047, .044), (y0 + .09, .043), (y0 + .112, .034), (y0 + .126, .016), (y0 + .13, 0)], 'lampAmber', p.seg(36), (False, True))
    p.bolts(.054, y0 + .012, 4, 'steel', .0045)
    return p


def searchlight(ident='searchlight', level=0):
    """Searchlight on a pan-and-tilt fork: finned drum with a stepped bezel, lit glass, grab handles. It looks along +Z."""
    p = Hero(ident, (.4, .5, .3), None, level)
    y0 = -.25
    n = p.seg(48)
    p.lathe([(y0, .11), (y0 + .012, .11, .003), (y0 + .014, .07), (y0 + .06, .065, .004), (y0 + .09, .05), (y0 + .09, 0)], 'gloss', p.seg(36), (True, True))
    p.bolts(.092, y0 + .012, 6, 'steel', .007)
    cy = y0 + .32
    p.box((0, y0 + .1, 0), (.36, .03, .07), 'gloss', .006)
    for s in (-1, 1):
        p.prism([(-.035, y0 + .09), (.035, y0 + .09), (.03, cy + .02), (.015, cy + .035), (-.015, cy + .035), (-.03, cy + .02)], .016, 'gloss', move(s * .176, 0, 0) @ turn('Y', math.pi / 2))
        p.cyl((s * .186, cy, 0), .024, .028, 'anodBlack', p.seg(20), .003, 'X')
    f = move(0, cy, 0) @ turn('X', math.pi / 2)  # drum along Z
    prof = [(-.15, 0), (-.15, .07), (-.13, .10, .006)]
    for i in range(5 if p.fine else 1):
        y = -.115 + i * .02
        prof += [(y, .12), (y + .001, .135), (y + .008, .135), (y + .009, .12)]
    prof += [(.0, .125), (.10, .145), (.105, .168, .003), (.15, .168, .003), (.15, .15)]
    p.lathe(prof, 'anodBlack', n, (True, False), f)
    p.lathe([(.15, .15), (.135, .148), (.135, 0)], 'lampWhite', n, (False, True), f)
    if p.fine:
        for x in (-.06, 0, .06):
            p.box((x, cy, .146), (.004, 2 * math.sqrt(.15 ** 2 - x * x), .006), 'anodBlack', 0)
        tube(p, [(-.05, cy + .13, -.06), (-.05, cy + .17, -.06), (-.05, cy + .17, .05), (-.05, cy + .13, .05)], .008, 'steel', 8, .02)
    p.box((0, y0 + .499, 0), (.004, .002, .004), 'anodBlack', 0)
    p.box((0, cy + .15, 0), (.02, .06, .03), 'anodBlack', .003)
    for s in (-1, 1):
        p.box((s * .1995, cy, 0), (.001, .01, .01), 'anodBlack', 0)
    return p


# ---------------------------------------------------------------- ladder, aerials, bollard
def ladder(ident='ladder', level=0):
    """Two metres of ladder along Y, rungs outwards (+Z), on six standoffs; its feet at Z = -.06."""
    p = Hero(ident, (.4, 2.0, .12), None, level)
    z = .035
    for s in (-1, 1):
        p.box((s * .185, 0, z), (.03, 2.0, .05), 'gloss', .006)
        for y in (-.8, 0, .8):
            p.box((s * .185, y, -.022), (.022, .05, .076), 'gloss', .003)
            p.box((s * .185, y, -.057), (.03, .11, .006), 'galvanised', .001)
            for d in (-.038, .038) if p.fine else ():
                p.bolt(move(s * .185, y + d, -.054) @ turn('X', math.pi / 2), .006)
    for i in range(7):
        y = -.9 + i * .3
        p.lathe([(-.185, .013), (.185, .013)], 'steel', p.seg(18) if p.fine else 6, (False, False), move(0, y, z) @ turn('Z', math.pi / 2))
        if p.fine:
            for s in (-1, 1):
                p.lathe([(0, .02), (.006, .015)], 'steel', 12, (False, False), move(s * .17, y, z) @ turn('Z', s * math.pi / 2))
    return p


def rungs(ident='rungs', level=0, H=1.0, count=5):
    """Step irons one above the other: bent bars that stand 6 cm off the skin on a round foot each side, a rough sleeve where
    the boot stands. Along Y, outwards +Z; the feet follow the skin (`Saddle`), the bars run on into it."""
    p = Hero(ident, (.35, H, .09), None, level)
    r, back = .011, -.045
    for i in range(count):
        e = r + .0014
        y = -H / 2 + e + (H - 2 * e) * i / (count - 1)
        x, z = .175 - r, .045 - e
        p.pipe([V((-x, y, back)), V((-x, y, z)), V((x, y, z)), V((x, y, back))], r, 'gloss', p.seg(18) if p.fine else 8, .024, ('outlet', 'outlet'))
        p.default, keep = 'ReachFeet', p.default
        for s in (-1, 1):
            p.cyl((s * x, y, back - .02), r, .05, 'gloss', p.seg(18) if p.fine else 8, 0, 'Z')
        p.default = keep
        if p.fine:
            # The rough sleeve, with a collar at either end.
            f = move(0, y, z) @ turn('Z', -math.pi / 2)
            ridges = []
            for k in range(13):
                c = -.105 + k * .0175
                ridges += [(c - .006, r + .0002), (c - .003, r + .0014), (c + .003, r + .0014), (c + .006, r + .0002)]
            p.lathe(ridges, 'graphite', 18, (False, False), f)
        else:
            p.lathe([(-.11, r + .0014), (.11, r + .0014)], 'graphite', 8, (False, False), move(0, y, z) @ turn('Z', -math.pi / 2))
        with p.node('Saddle'):
            for s in (-1, 1):
                f = move(s * x, y, back) @ turn('X', math.pi / 2)
                p.lathe([(-.004, .030), (.004, .030, .001), (.006, .026), (.008, .016), (.012, .0125)], 'galvanised', p.seg(28) if p.fine else 8, (False, False), f)
                if p.fine:
                    for a in (0, math.pi):
                        p.bolt(f @ polar(a, .0215, .0062), .0045)
    return p


def whip(ident='whipAntenna', level=0):
    p = Hero(ident, (.1, 1.0, .1), None, level)
    y0 = -.5
    p.lathe([(y0, .05), (y0 + .008, .05, .002), (y0 + .010, .032), (y0 + .03, .028, .003), (y0 + .04, .016)], 'graphite', p.seg(32), (True, False))
    coil = [(y0 + .04, .016)]
    for i in range(6 if p.fine else 1):
        y = y0 + .045 + i * .012
        coil += [(y, .013), (y + .003, .017), (y + .008, .017), (y + .011, .013)]
    p.lathe(coil + [(y0 + .13, .012), (y0 + .16, .007), (y0 + .98, .0028), (y0 + .985, .006), (.497, .006), (.5, .003), (.5, 0)], 'anodBlack', p.seg(18), (False, True))
    p.bolts(.041, y0 + .008, 4, 'steel', .005)
    return p


def blade(ident='bladeAntenna', level=0):
    """Swept blade aerial for an aircraft's spine, 24 cm high, chord along Z with its nose at +Z."""
    p = Hero(ident, (.06, .24, .34), None, level)
    y0 = -.12
    k = 9 if p.fine else 4
    rings = []
    for t in (0, .03, .08, .5, .93, .98, 1) if p.fine else (0, .1, 1):
        c = (.26 - .10 * t) * (1 if t < .95 else .92 if t < .99 else .7)
        nose = .13 - .12 * t - (0 if t < .95 else .01)
        w = .022 * (1 - .45 * t) * (2.0 if t == 0 else 1.35 if t < .05 else 1) * (1 if t < .99 else .4)
        rings.append([V((v * w, y0 + .012 + .228 * t, nose - u * c)) for u, v in aerofoil(k, .06)])
    p.loft(rings, 'cowl')
    n = 28 if p.fine else 12
    foot = lambda s, y: [V((.03 * s * math.cos(TAU * i / n), y, .17 * s * math.sin(TAU * i / n))) for i in range(n)]
    p.loft([foot(1, y0), foot(1, y0 + .005), foot(.9, y0 + .012)], 'cowl')
    if p.fine:
        for z in (-.13, .13, ):
            p.bolt(move(0, y0 + .011, z), .005)
    return p


def sat_dome(ident='satDome', level=0):
    p = Hero(ident, (.6, .7, .6), None, level)
    y0 = -.35
    p.lathe([(y0, .16), (y0 + .015, .16, .003), (y0 + .018, .11), (y0 + .10, .10), (y0 + .12, .2, .01), (y0 + .16, .295, .006), (y0 + .19, .30, .004), (y0 + .20, .295)], 'gloss', p.seg(64), (True, False))
    k = 10 if p.fine else 5
    p.lathe([(y0 + .20, .295), (y0 + .36, .3)] + [(y0 + .40 + .30 * math.sin(math.pi / 2 * i / k), .3 * math.cos(math.pi / 2 * i / k)) for i in range(k)] + [(y0 + .70, 0)], 'white', p.seg(64), (False, True))
    if p.fine:
        p.lathe([(y0 + .355, .3002), (y0 + .36, .3006)], 'seam', p.seg(64), (False, False))
        p.bolts(.14, y0 + .015, 8, 'steel', .008)
    return p


def camera_mast(ident='cameraMast', level=0):
    """Two eyes on a neck: main cameras with hoods, wide lenses beside them, a lidar drum on top. Looks along +Z."""
    p = Hero(ident, (.4, 1.0, .24), None, level)
    y0 = -.5
    p.lathe([(y0, .12), (y0 + .012, .12, .003), (y0 + .014, .055), (y0 + .05, .045), (.16, .032), (.17, .045, .003), (.21, .045, .003), (.21, .03), (.25, .03)], 'white', p.seg(36), (True, False))
    p.bolts(.098, y0 + .012, 8, 'steel', .007)
    # Folding hinge above the foot: fork, pin, its motor; the latch that keeps it up. Pan and tilt under the head.
    for s in (-1, 1):
        p.prism([(-.045, y0 + .012), (.045, y0 + .012), (.034, y0 + .15), (.016, y0 + .172), (-.016, y0 + .172), (-.034, y0 + .15)], .012, 'aluminium', move(s * .058, 0, 0) @ turn('Y', math.pi / 2))
    p.cyl((.004, y0 + .135, 0), .018, .15, 'steel', p.seg(20), .002, 'X')
    p.lathe([(.064, .034), (.072, .036, .003), (.125, .036, .004), (.13, .026), (.142, .024, .002), (.142, 0)], 'anodBlack', p.seg(28), (True, True), move(0, y0 + .135, 0) @ turn('Z', -math.pi / 2))
    p.lathe([(-.03, .046), (-.03, .054, .003), (.03, .054, .003), (.03, .046)], 'aluminium', p.seg(28), (True, True), move(0, y0 + .135, 0))
    p.box((0, y0 + .20, -.046), (.03, .06, .026), 'anodBlack', .004)
    p.lathe([(.205, .031), (.205, .044, .003), (.255, .044, .003), (.255, .031)], 'anodBlack', p.seg(28), (True, True))
    p.box((0, .33, -.01), (.40, .15, .15), 'white', .025)
    for s in (-1, 1):
        f = move(s * .105, .335, .065) @ turn('X', math.pi / 2)
        p.lathe([(-.01, .055), (.045, .055, .003), (.055, .06), (.055, .05), (.02, .044), (.02, 0)], 'anodBlack', p.seg(36), (False, True), f)
        p.lathe([(.022, .036), (.028, .02), (.03, 0)], 'darkGlass', p.seg(28), (False, True), f)
        g = move(s * .175, .29, .065) @ turn('X', math.pi / 2)
        p.lathe([(0, .02), (.012, .02, .002), (.012, .013), (.008, 0)], 'darkGlass', p.seg(18), (False, True), g)
    p.box((0, .30, .068), (.05, .05, .008), 'graphite', .002)
    p.lathe([(.40, .05), (.41, .052, .002), (.415, .046), (.455, .046), (.46, .052, .002), (.495, .05, .006), (.5, 0)], 'graphite', p.seg(32), (False, True), move(0, 0, -.02))
    if p.fine:
        p.harness([(.03, y0 + .03, -.045), (.02, y0 + .2, -.045), (.02, .1, -.04), (.02, .22, -.07), (.02, .29, -.085)], .006, bend=.05, ends=('in', 'in'), clamps=.2, stand=(0, 0, 1))
    return p


def bollard(ident='bollard', level=0):
    """Twin mooring bollard 0.6 m along X on its bed."""
    p = Hero(ident, (.6, .3, .26), None, level)
    y0 = -.15
    p.box((0, y0 + .01, 0), (.6, .02, .26), 'galvanised', .004)
    for s in (-1, 1):
        p.lathe([(0, .085), (.02, .075), (.2, .07), (.225, .10, .012), (.27, .10, .012), (.28, .085), (.28, 0)], 'graphite', p.seg(40) if p.fine else 12, (False, True), move(s * .16, y0 + .02, 0))
        tube(p, [V((s * .16, y0 + .15, -.105)), V((s * .16, y0 + .15, .105))], .018, 'graphite', 14 if p.fine else 8)
        for z in (-1, 1):
            if p.fine:
                p.sphere((s * .16, y0 + .15, z * .105), (.02,) * 3, 'graphite', 12, 8)
                for x in (.075, .27):
                    p.bolt(move(s * x, y0 + .02, z * .105), .012, 'galvanised')
    return p


def tank_sphere(ident='tankSphere', level=0):
    """Spherical propellant tank, 0.92 m, on the side of a stage: titanium hemispheres with their weld, a girdle with two
    trunnions, four struts to two shoes on the hull, a feed line from either pole into the hull. Stands on -Y, poles on Z."""
    p = Hero(ident, (.92, .95, .98), None, level)
    y0, c = -.475, .015
    R = .46
    n = p.seg(112) if p.fine else 32
    Z = move(0, c, 0) @ turn('X', math.pi / 2)  # its Y along +Z
    prof = lambda r: [(-r * math.cos(math.pi * i / k), r * math.sin(math.pi * i / k)) for i in range(k + 1)]
    k = 30 if p.fine else 10
    with p.tone(heat=lambda v: .10 + .10 * max(0, 1 - abs(v.z) / .06)):
        p.lathe(prof(R), 'titanium', n, (False, False), Z)
    if p.fine:
        for a in (-.62, .62):  # welds of the polar caps, stitched insulation tape beside them
            y, r = R * math.sin(a), R * math.cos(a)
            p.lathe([(y - .006, r + .0036), (y, r + .003), (y + .006, r - .0040)], 'steel', n, (False, False), Z)
    # Girdle: a band with its flanges and clamp bolts.
    p.lathe([(-.03, R - .004), (-.03, R + .0), (.03, R + .0), (.03, R - .004)], 'aluminium', n, (False, False), Z)
    for s in (-1, 1):
        # Trunnion on the girdle, toward the hull.
        u = V((s * .80, -.60, 0))
        q = V((0, c, 0)) + u * (R - .012)
        f = along(u, q)
        p.lathe([(-.03, .075), (.012, .07, .004), (.02, .045), (.05, .04, .004), (.05, 0)], 'forged', p.seg(32), (False, True), f)
        pin = q + u * .034
        for z in (-1, 1):
            shoe = V((s * .15, y0 + .03, z * .30))
            d = (shoe - pin)
            a, b = pin + d * .06, pin + d
            tube(p, [a, a.lerp(b, .12), a.lerp(b, .88), b], .017, 'gloss', 16)
            if p.fine:
                p.sphere(tuple(pin + d * .10), (.026,) * 3, 'steel', p.seg(18), p.seg(10))
                p.sphere(tuple(shoe), (.026,) * 3, 'steel', p.seg(18), p.seg(10))
            for t in (.24, .80) if p.fine else ():
                p.lathe([(-.012, .0165), (-.012, .021, .001), (.012, .021, .001), (.012, .0165)], 'anodBlack', 14, (False, False), along(d, a.lerp(b, t)))
    for z in (-1, 1):
        p.default, keep = 'ReachShoe', p.default
        p.box((0, y0 - .02, z * .30), (.40, .11, .07), 'forged', .01)
        p.default = keep
        p.box((0, y0 + .0175, z * .30), (.36, .035, .05), 'forged', .008)
        if p.fine:
            for s in (-1, 1):
                for x in (.05, .11):
                    p.bolt(move(s * x, y0 + .035, z * .30), .007)
        # Pole: boss, elbow, line with its bellows, flange on the hull.
        g = move(0, c, 0) @ (turn('X', math.pi / 2) if z > 0 else turn('X', -math.pi / 2))
        p.lathe([(R - .02, .10), (R + .008, .085, .004), (R + .008, .05), (.49, .05), (.49, 0)], 'aluminium', p.seg(36), (False, True), g)
        if p.fine:
            p.bolts(.068, R + .008, 10, 'steel', .006, at=g)
        tube(p, [(0, c - .02, z * .457), (0, c - .14, z * .457), (0, y0 + .10, z * .42), (0, y0 + .012, z * .41)], .022, 'steel', 14, .06)
        p.default, keep = 'ReachShoe', p.default
        p.cyl((0, y0 - .02, z * .41), .032, .075, 'forged', p.seg(20), .003)
        p.default = keep
        if p.fine:
            for t in range(4):
                p.torus(.024, .006, c - .10 - .018 * t, 'steel', 18, 6, move(0, 0, z * .457))
            p.lathe([(-.006, .023), (-.006, .034, .001), (.006, .034, .001), (.006, .023)], 'aluminium', 18, (False, False), move(0, c - .185, z * .452))
    if p.fine:
        # Heater loom round a meridian and the maker's plate.
        run = [V((R * 1.004 * math.sin(a) * .34, c + R * 1.004 * math.cos(a) * .94, R * 1.004 * math.sin(a) * .94)) for a in [-.9 + .3 * i for i in range(7)]]
        p.harness(run, .005, bend=.05, ends=('in', 'in'), clamps=.16, stand=lambda q: V((0, c, 0)) - q)
    return p


BUILDERS = {
    'tankSphere': tank_sphere,
    'solarDeck': solar_deck,
    'rcs': rcs,
    'dockingPort': lambda i, l: docking(i, l, 1.25, .242, .05),
    'dockingPortSmall': lambda i, l: docking(i, l, .625, .121, .03),
    'solar': lambda i, l: solar(i, l, 2, 1, .08, 2, .08),
    'solarLarge': lambda i, l: solar(i, l, 8, 2, .08, 5, .08),
    'solarArray': lambda i, l: solar(i, l, 16, 4, .1, 8, .08),
    'dishSmall': lambda i, l: dish(i, l, .6, .35),
    'dishLarge': lambda i, l: dish(i, l, 1.6, .8),
    'dishPost': lambda i, l: dish(i, l, .4, .7, .42),
    'armFolded': arm_folded, 'powerUnit': power_unit,
    'navLightRed': lambda i, l: nav_light(i, l, 'lampRed'),
    'navLightGreen': lambda i, l: nav_light(i, l, 'lampGreen'),
    'navLightWhite': lambda i, l: nav_light(i, l, 'lampWhite'),
    'strobe': strobe, 'searchlight': searchlight,
    'ladder': ladder, 'rungs': rungs, 'rungsShort': lambda i, l: rungs(i, l, .5, 3), 'whipAntenna': whip, 'bladeAntenna': blade, 'satDome': sat_dome, 'cameraMast': camera_mast, 'bollard': bollard,
}
build_all(BUILDERS)
