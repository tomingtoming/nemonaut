"""Command parts one looks into: fighter cockpit, command pod, escape tower.
Run with  blender --background --python assets-source/generate_hero_command.py
  cockpitFighter   nose of a single-seat jet, 3.3 m, ending in the 1.25 m circle: bubble canopy with bow frame, seat, panels
  capsule, capsuleNose, heatShieldSmall, capsuleRing, escapeTower   the crew pod, its parachute cover, shield, adapter and tower
"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from nemonaut_hero import *
from nemonaut_crew import crew, display, patch

reset_scene()
V = Vector


# ---------------------------------------------------------------- shared helpers
def curve(points):
    """Monotone cubic through (s, value) points sorted by s, as a function."""
    xs, ys = [q[0] for q in points], [q[1] for q in points]
    h = [b - a for a, b in zip(xs, xs[1:])]
    d = [(b - a) / w for a, b, w in zip(ys, ys[1:], h)]
    m = [d[0]] + [0.0 if a * b <= 0 else 3 * (u + v) / ((2 * v + u) / a + (v + 2 * u) / b) for a, b, u, v in zip(d, d[1:], h, h[1:])] + [d[-1]]

    def at(x):
        if x <= xs[0]:
            return ys[0]
        for i in range(len(h)):
            if x <= xs[i + 1]:
                t = (x - xs[i]) / h[i]
                return ((2 * t ** 3 - 3 * t ** 2 + 1) * ys[i] + (t ** 3 - 2 * t ** 2 + t) * h[i] * m[i]
                        + (3 * t ** 2 - 2 * t ** 3) * ys[i + 1] + (t ** 3 - t ** 2) * h[i] * m[i + 1])
        return ys[-1]
    return at


def seam_line(p, surface, uv, width=.005, m='seam', off=.0008, step=.05):
    """A panel gap along points (u, v) of a surface."""
    if not p.fine:
        return
    fine = [uv[0]]
    for a, b in zip(uv, uv[1:]):
        k = max(1, math.ceil((surface(*b) - surface(*a)).length / step))
        fine += [(a[0] + (b[0] - a[0]) * i / k, a[1] + (b[1] - a[1]) * i / k) for i in range(1, k + 1)]
    band(p, [surface_frame(surface, u, v)[:2] for u, v in fine], width, off, m)


def band(p, run, width, off, m):
    """Flat strip along [(point, normal)] lying `off` above it."""
    left, right = [], []
    for i, (q, n) in enumerate(run):
        t = (run[min(i + 1, len(run) - 1)][0] - run[max(i - 1, 0)][0]).normalized()
        side = t.cross(n).normalized() * width / 2
        left.append(q - side + n * off)
        right.append(q + side + n * off)
    k = len(run)
    p.add(left + right, [(i, i + 1, k + i + 1, k + i) for i in range(k - 1)], m, flip=True)


def rail(p, run, width, height, m, sink=.004, chamfer=.003, closed=False):
    """Frame member of flat section with chamfered edges standing on [(point, normal)]."""
    pts = [q for q, _ in run]
    c = min(chamfer, height * .45, width * .3)
    section = [(-width / 2, -sink), (width / 2, -sink), (width / 2, height - c), (width / 2 - c, height), (-width / 2 + c, height), (-width / 2, height - c)]
    rings = []
    count = len(run)
    for i, (q, n) in enumerate(run):
        a, b = (pts[(i - 1) % count], pts[(i + 1) % count]) if closed else (pts[max(0, i - 1)], pts[min(count - 1, i + 1)])
        t = (b - a).normalized()
        n = (n - t * n.dot(t)).normalized()
        side = t.cross(n)
        rings.append([q + side * a_ + n * b_ for a_, b_ in section])
    if closed:
        rings.append(rings[0])
    p.loft(rings, m, (not closed, not closed), flip=closed)


def hatch(p, surface, u, v, w, h, corner=.03, latches=3, width=.005):
    """Flush access door: its gap as a rounded rectangle, latches along the lower edge."""
    if not p.fine:
        return
    _, _, su, sv = surface_frame(surface, u, v)
    outline = rounded_rect(w, h, corner, 3)
    seam_line(p, surface, [(u + a / su, v + b / sv) for a, b in outline + [outline[0]]], width)
    for i in range(latches):
        p.pad(surface, u + ((i + .5) / latches - .5) * w * .8 / su, v - (h / 2 - .02) / sv, .026, .012, 'steel', .0014, .004, .0008, rings=1, k=1)


def frame_between(origin, y_dir, z_hint):
    y = V(y_dir).normalized()
    z = V(z_hint)
    z = z - y * z.dot(y)
    z = z.normalized() if z.length > 1e-6 else y.orthogonal().normalized()
    x = y.cross(z)
    return Matrix.Translation(origin) @ Matrix((tuple(x), tuple(y), tuple(z))).transposed().to_4x4()


class Hull:
    """Fuselage of superellipse sections: stations (y, half width, height of the widest line, height above it, depth below it,
    exponent above, exponent below). Point (theta, y): theta 0 on top, +pi/2 to starboard."""

    def __init__(self, stations):
        stations = sorted(stations)
        self.f = [curve([(s[0], s[i]) for s in stations]) for i in range(1, 7)]

    def section(self, y):
        return [f(y) for f in self.f]

    def __call__(self, theta, y):
        w, z0, up, low, nu, nl = self.section(y)
        s, c = math.sin(theta), math.cos(theta)
        n, h = (nu, up) if c >= 0 else (nl, low)
        return V((w * math.copysign(abs(s) ** (2 / n), s), y, z0 + h * math.copysign(abs(c) ** (2 / n), c)))

    def theta_at(self, x, y):
        """Angle on the upper side where the section is x wide."""
        w, _, _, _, nu, _ = self.section(y)
        return math.copysign(math.asin(min(1, (abs(x) / w)) ** (nu / 2)), x)


# ---------------------------------------------------------------- fighter cockpit
def fighter(ident='cockpitFighter', level=0):
    p = Hero(ident, (1.25, 3.3, 1.25), None, level)
    p.soften[ident] = .8
    R, Y0, TIP = .625, -1.65, 1.37
    hull = Hull([
        (TIP, .010, -.170, .010, .010, 2, 2),
        (TIP - .10, .062, -.166, .054, .060, 2, 2),
        (TIP - .35, .160, -.150, .130, .160, 2, 2),
        (TIP - .70, .285, -.128, .222, .285, 2.05, 2.05),
        (TIP - 1.0, .380, -.112, .284, .372, 2.15, 2.1),
        (.05, .468, -.095, .328, .442, 2.35, 2.2),
        (-.50, .572, -.066, .322, .532, 2.5, 2.25),
        (-1.0, .612, -.030, .372, .588, 2.3, 2.15),
        (-1.35, .623, -.006, .540, .618, 2.05, 2.05),
        (-1.56, .625, .0, .6235, .6245, 2, 2),
        (Y0, .625, .0, .625, .625, 2, 2)])
    # ---- canopy: planform on the deck, top line, cross-section
    CF, CR, WC, UM = .13, -1.52, .365, .5
    y_of = lambda u: CF + (CR - CF) * u

    def planform(u):
        if u <= UM:
            q = (UM - u) / UM
            return WC * max(0, 1 - q ** 2.3) ** .62
        q = (u - UM) / (1 - UM)
        return WC * max(0, 1 - q ** 2.4) ** .85
    # (Lane B: over the box of the part by 8 cm, and only the glass: contact and drag keep the box. catalog.ts `drawn`.)
    TOP = .705

    def top(u):
        y = y_of(u)
        d = hull(0, y).z
        if u <= UM:
            q = (UM - u) / UM
            return d + (TOP - d) * max(0, 1 - q ** 2.0) ** 1.05
        q = (u - UM) / (1 - UM)
        return TOP + (d - TOP) * q ** 5

    def bubble(phi, u):
        """phi 0 on the starboard sill, pi on the port one."""
        w, y, phi = planform(u), y_of(u), min(max(phi, 1e-9), math.pi - 1e-9)
        zs = hull(hull.theta_at(w, y), y).z if w > 1e-6 else hull(0, y).z
        return V((w * math.cos(phi) * (1 + .07 * math.sin(phi) ** 2 * (1 - math.sin(phi) ** 6)), y, zs + (top(u) - zs) * math.sin(phi) ** .92))
    glass = Sheet(bubble, 1)
    if surface_frame(glass, 1.4, .5)[1].z < 0:
        glass.sign = -1
    skin = Sheet(hull, 1)
    if surface_frame(skin, .3, 0)[1].z < 0:
        skin.sign = -1
    u_bow, u_aft = .265, .885
    # ---- skin: rows across the fuselage from sill to sill, closed on top where there is no canopy
    N = 28 if p.fine else 14
    rows = [Y0, Y0 + .003]
    rows += [Y0 + .003 + (CR - Y0 - .003) * i / 3 for i in range(1, 3)] if p.fine else []
    cu = [0, .004, .015, .035, .07, .12, .18, .25, .32, .4, .5, .6, .68, .76, .82, .87, .91, .95, .98, .995, 1] if p.fine else [0, .03, .12, .3, .5, .75, .9, 1]
    rows += [y_of(u) for u in reversed(cu)]
    nose = (.2, .3, .4, .5, .62, .74, .86, .93, 1.0, 1.08, 1.16, 1.24, 1.3, 1.34, 1.36, TIP) if p.fine else (.35, .6, .93, 1.15, 1.3, TIP)
    rows += list(nose)
    rings = []
    for y in rows:
        u = (y - CF) / (CR - CF)
        w = planform(u) if 0 < u < 1 else 0
        t0 = hull.theta_at(w, y) if w > 0 else 0
        k = 1 - .003 / R if y == Y0 else 1
        ring = []
        for i in range(-N, N + 1):
            # From the starboard sill down and up again to the port one.
            f = (i + N) / (2 * N)
            theta = t0 + (TAU - 2 * t0) * f
            q = hull(theta if theta <= math.pi else theta - TAU, y)
            ring.append(V((q.x * k, y, q.z * k)))
        rings.append(ring)
    glare = 6 if p.fine else 2

    def zone(j, i):
        y = rows[j]
        edge = min(i, 2 * N - 1 - i)
        if y >= .93 - 1e-6:
            return 'ptfe'
        if y >= CF - 1e-6 and edge < glare:
            return 'graphite'
        return 'cowl'
    p.loft(rings, 'cowl', (False, False), closed=False, mats=zone, flip=False)
    p.add(rings[0][:-1], [tuple(range(2 * N))], 'graphite', flip=True)
    # ---- canopy glass, its metal tail behind the aft frame
    M = 26 if p.fine else 10
    us = [u for u in cu if u_bow * .02 < u < u_aft] + [u_aft] + [u for u in cu if u > u_aft]
    us = [0.0] + us if us[0] > 0 else us
    arcs = [[bubble(math.pi * i / M, u) for i in range(M + 1)] for u in us]
    p.loft(arcs, 'glass', closed=False, mats=lambda j, i: 'glass' if us[j] < u_aft - 1e-6 else 'cowl', flip=False)
    # ---- frames: base rail round the sill, tilted bow, aft frame
    k = 64 if p.fine else 16
    run = []
    for i in range(k):
        a = TAU * i / k
        u = .5 - .5 * math.cos(a)
        u = min(max(u, .0015), .955)
        phi = .10 if a <= math.pi else math.pi - .10
        run.append((bubble(phi, u), surface_frame(glass, phi, u)[1]))
    rail(p, run, .042, .007, 'graphite', sink=.012, closed=True)
    if p.fine:
        # The canopy's own frame over the sill: a bare metal lip with its screws, hooks inside.
        for s in (-1, 1):
            phi = lambda q: q if s > 0 else math.pi - q
            us_ = [u_bow + .05 + (u_aft - u_bow - .10) * i / 24 for i in range(25)]
            lip = [(bubble(phi(.135), u), surface_frame(glass, phi(.135), u)[1]) for u in us_]
            rail(p, lip, .016, .0045, 'aluminium', sink=.004)
            for q, n in lip[1::2]:
                p.bolt(along(n, q + n * .004), .0042)
            for i in range(5):
                u = us_[3 + 4 * i]
                q, n = bubble(phi(.10), u), surface_frame(glass, phi(.10), u)[1]
                f = frame_between(q - n * .022, (0, 0, 1), (0, 1, 0))
                p.box((0, -.01, 0), (.014, .05, .034), 'steel', .003, f)
                p.cyl((0, -.03, 0), .008, .024, 'cadmium', 10, 0, 'X', f)

    def arch(u0, lean, width, m='graphite', height=.007, n=22):
        n = n if p.fine else 8
        out = []
        for i in range(n + 1):
            phi = .04 + (math.pi - .08) * i / n
            u = u0 + lean * math.sin(phi)
            out.append((bubble(phi, u), surface_frame(glass, phi, u)[1]))
        rail(p, out, width, height, m, sink=.016)
        return out
    bow = arch(u_bow, .055, .05)
    arch(u_aft, -.01, .055)
    if p.fine:
        for run_, step in ((bow, 2),):
            for q, n in run_[1::step]:
                p.bolt(along(n, q + n * .0065), .0052)
        # Detonating cord in its zigzag, seen through the crown of the glass.
        cord = []
        for i in range(25):
            u = u_bow + .10 + (u_aft - u_bow - .14) * i / 24
            phi = math.pi / 2 + (.05 if i % 2 else -.05)
            cord.append((bubble(phi, u), surface_frame(glass, phi, u)[1]))
        band(p, cord, .004, -.006, 'cable')
        # Mirrors on the bow.
        for s in (-1, 1):
            q, n, _, _ = surface_frame(glass, math.pi / 2 + s * .5, u_bow + .06)
            p.box((0, 0, 0), (.09, .012, .035), 'anodBlack', .004, frame_between(q - n * .03, (0, 1, 0), n))
            p.box((0, -.0065, 0), (.08, .001, .027), 'chrome', 0, frame_between(q - n * .03, (0, 1, 0), n))
    # ---- tub: walls from sill to floor
    y0, y1 = -.02, -1.30
    ys = [y0 + (y1 - y0) * i / (10 if p.fine else 4) for i in range(11 if p.fine else 5)]
    tub = []
    for y in ys:
        w = planform((y - CF) / (CR - CF))
        zs = hull(hull.theta_at(w, y), y).z
        half = [(w + .004, zs - .012), (w - .03, zs - .03), (min(w, .34), zs - .10), (.31, -.06), (.27, -.34), (.12, -.37)]
        half = [(min(a, w + .004) if b > -.2 else a, b) for a, b in half]
        tub.append([V((a, y, b)) for a, b in half] + [V((-a, y, b)) for a, b in reversed(half)])
    p.loft(tub, 'interior', closed=False, flip=True)
    for j, back in ((0, False), (-1, True)):
        p.add(tub[j], [tuple(range(len(tub[j])))], 'interior', flip=not back)
    cockpit(p, hull, planform, lambda y: (y - CF) / (CR - CF), y0, y1)
    # ---- nose: radome joint, boom, probes, vanes
    tipz = -.17
    n = p.seg(16)
    boom = [(TIP - .035, .021), (TIP + .02, .0135, .002), (TIP + .1, .0115), (TIP + .105, .0095), (TIP + .19, .0085), (TIP + .2, .0062), (1.648, .005), (1.65, .003)]
    p.lathe(boom, 'steel', n, (False, True), move(0, 0, tipz))
    if p.fine:
        p.lathe([(TIP - .04, .024), (TIP - .02, .0215), (TIP - .012, .0165)], 'graphite', n, (False, False), move(0, 0, tipz))
        for s in (-1, 1):
            # Angle-of-attack vane on its base, L-shaped probe, static plate.
            q, nn, _, _ = surface_frame(skin, s * 1.62, .74)
            f = along(nn, q)
            p.lathe([(-.004, .034), (.003, .034, .001), (.003, .012), (.02, .009, .001), (.02, 0)], 'steel', 18, (False, True), f)
            p.prism([(0, -.008), (.055, -.004), (.06, .004), (0, .008)], .004, 'steel', frame_between(q + nn * .014, nn, (0, 1, 0)) @ turn('Z', math.pi / 2) @ turn('Y', math.pi / 2))
            q, nn, _, _ = surface_frame(skin, s * 1.95, .62)
            p.lathe([(-.004, .022), (.004, .022, .001), (.004, .01)], 'steel', 14, (False, False), along(nn, q))
            p.pipe([q - nn * .004, q + nn * .06, q + nn * .062 + V((0, .11, 0))], .0068, 'steel', 8, .022, ('in', 'outlet'))
            p.pad(skin, s * 1.72, .5, .11, .07, 'steel', .0018, .012, .001, rings=1)
        rings_ = [(t, .93) for t in [TAU * i / 48 - math.pi for i in range(49)]]
        seam_line(p, skin, rings_, .007)
        for t in (-2.6, -1.9, -1.2, 1.2, 1.9, 2.6):
            seam_line(p, skin, [(t, .96), (t, 1.26)], .006, 'aluminium', .0012)
        loop = lambda y, a, b: [(a + (b - a) * i / 24, y) for i in range(25)]
        for y in (.42, -.32, -.98):
            seam_line(p, skin, loop(y, .95, math.pi), .0045)
            seam_line(p, skin, loop(y, -math.pi, -.95), .0045)
        for s in (-1, 1):
            seam_line(p, skin, [(s * 2.12, y) for y in (.92, .42, -.32, -.98, -1.64)], .0045)
            seam_line(p, skin, [(s * 1.18, y) for y in (.92, .42)], .0045)
            seam_line(p, skin, [(s * 1.02, y) for y in (-.32, -.98, -1.64)], .0045)
            hatch(p, skin, s * 1.62, .22, .34, .24, latches=4)
            hatch(p, skin, s * 1.55, -.68, .42, .3, latches=4)
            hatch(p, skin, s * 1.72, -1.32, .3, .34, latches=0)
            hatch(p, skin, s * 2.55, .1, .3, .2, latches=3)
            # Formation light strip in its frame.
            p.panel(skin, s * 1.30, -1.30, .055, .32, [(0, -.003, 'graphite'), (0, .001, 'graphite'), (.006, .0016, 'graphite'), (.008, .001, 'graphite')], (.001, 'lens'), .012, k=2, rings=1)
        # Rescue handle and its arrow, step and handhold on the port side, the gun's port to starboard.
        for t, y, w, h in ((-1.35, -.12, .11, .06),):
            hatch(p, skin, t, y, w, h, .012, 0)
        hatch(p, skin, -2.0, -.62, .16, .12, .02, 0)
        p.pad(skin, -2.0, -.62, .1, .02, 'graphite', .002, .008, .001, rings=1)
        q, nn, _, _ = surface_frame(skin, 1.12, .02)
        trough = [(skin(1.12 + a, y) + surface_frame(skin, 1.12 + a, y)[1] * .0012) for y in (.34, .06) for a in (-.06, 0, .06)]
        p.panel(skin, 1.14, .2, .05, .3, [(0, -.002, 'steel'), (0, .003, 'steel'), (.006, .004, 'steel'), (.010, -.0004, 'void')], (.0004, 'void'), .024, k=4, rings=1)
        # Blade antenna and drain under the chin.
        q, nn, _, _ = surface_frame(skin, math.pi - .001, -.1)
        p.prism([(-.08, 0), (.07, 0), (.02, .05), (-.05, .05)], .012, 'graphite', frame_between(q - nn * .004, nn, (1, 0, 0)))
    return p


def cockpit(p, hull, planform, u_of, y0, y1):
    """Single seat, panels, stick and throttle in a tub; the eye at (0, -.86, .42)."""
    # Glareshield: a hood from the windscreen's foot to over the panel.
    w = .30
    yp = -.40
    zc = .30
    hood = []
    for y, wide, z, lip in ((y0 + .10, .13, .235, 0), (-.12, .25, .272, 0), (-.27, w, .298, 0), (yp + .015, w, .306, 0), (yp - .012, w - .004, .298, 0)):
        ring = []
        for i in range(13 if p.fine else 5):
            t = -1 + 2 * i / (12 if p.fine else 4)
            ring.append(V((t * wide, y, z - .055 * abs(t) ** 2.6)))
        hood.append(ring)
    p.loft(hood, 'rubber', closed=False, flip=True)
    under = [[q + V((0, 0, -.014)) for q in r] for r in hood[2:]]
    p.loft(under, 'rubber', closed=False, flip=False)
    p.loft([hood[-1], under[-1]], 'rubber', closed=False, flip=True)
    # Panel: leaning back, three displays, a data panel below, frame screws.
    face = frame_between(V((0, yp + .045, .09)), (0, .24, 1), (0, -1, 0))  # +Y up the panel, +Z to the pilot
    with p.at(face):
        outline = [(-.27, -.12), (.27, -.12), (.295, .05), (.275, .155), (.17, .19), (-.17, .19), (-.275, .155), (-.295, .05)]
        p.prism(outline, .016, 'anodBlack')
        for x, y, a in ((-.185, .05, .15), (0, .05, .15), (.185, .05, .15)):
            if p.fine:
                p.box((x, y, .011), (a + .024, a + .024, .012), 'graphite', .003)
                for i in range(5):
                    for sx, sy in ((-1, 0), (1, 0), (0, 1), (0, -1)):
                        o = (i - 2) * .026
                        q = (x + sx * (a / 2 + .006) + (o if sx == 0 else 0), y + sy * (a / 2 + .006) + (o if sy == 0 else 0), .018)
                        p.box(q, (.007, .007, .004), 'interior', 0)
            display(p, move(x, y, .0165), a, a, {-.185: 'map', 0: 'flight', .185: 'systems'}[x], 'graphite')
        if p.fine:
            p.box((0, -.068, .012), (.13, .06, .014), 'graphite', .003)
            for i in range(4):
                for j in range(3):
                    p.box((-.045 + i * .03, -.085 + j * .017, .0205), (.02, .011, .004), 'interior', 0)
            for x, y, r in ((-.115, -.075, .026), (.115, -.075, .026), (-.2, -.075, .03), (.2, -.075, .03)):
                p.lathe([(.008, r), (.014, r, .002), (.014, r * .84), (.011, r * .82), (.011, 0)], 'graphite', 18, (False, True), move(x, y, 0) @ turn('X', math.pi / 2))
                p.box((x, y + r * .3, .0125), (.0025, r * .9, .001), 'liner', 0)
    # Head-up display: projector and combiner glass on the hood.
    p.box((0, yp + .07, .30), (.12, .15, .03), 'anodBlack', .004)
    hud = frame_between(V((0, yp + .035, .315)), (0, .5, 1), (0, -1, 0))
    with p.at(hud):
        if p.fine:
            for s in (-1, 1):
                p.box((s * .066, .055, 0), (.006, .12, .012), 'anodBlack', .001)
        p.add([(-.062, .0, 0), (.062, .0, 0), (.062, .125, 0), (-.062, .125, 0)], [(0, 1, 2, 3)], 'glass')
    # Side consoles with their panels and a cable of knobs.
    for s in (-1, 1):
        p.box((s * .245, -.72, -.11), (.13, .66, .09), 'graphite', .006)
        if p.fine:
            rng = random.Random(5 + s)
            for i in range(6):
                y = -.45 - i * .108
                p.box((s * .245, y, -.063), (.112, .098, .006), 'anodBlack', .0015)
                kind = rng.randrange(3)
                for j in range(3):
                    x = s * .245 + (j - 1) * .034
                    if kind == 0:
                        p.cyl((x, y, -.054), .009, .014, 'liner' if j == 1 else 'interior', 10, .001, 'Z')
                    elif kind == 1:
                        for t in (-.024, 0, .024):
                            p.box((x, y + t, -.057), (.02, .012, .006), 'interior' if (i + j) % 4 else 'yellow', 0)
                    else:
                        p.cyl((x, y + .015, -.05), .003, .022, 'chrome', 6, 0, 'Z')
                        p.box((x, y - .022, -.058), (.024, .012, .003), 'liner', 0)
    # Throttle on the port console, the side stick to starboard.
    p.box((-.205, -.60, -.045), (.035, .13, .04), 'graphite', .008)
    p.box((-.205, -.585, .005), (.05, .06, .075), 'anodBlack', .014)
    p.lathe([(-.06, .024), (-.03, .02), (.0, .014), (.02, .019, .004), (.075, .022, .006), (.1, .016, .006), (.1, 0)], 'anodBlack', p.seg(16), (False, True), move(.215, -.66, -.01) @ turn('X', math.pi / 2 - .15))
    seat(p, V((0, -.80, -.30)))
    pilot(p, V((0, -.80, -.30)))
    # Aft deck behind the seat with an avionics box and the canopy's jack.
    y = -1.16
    wb = planform(u_of(y)) - .02
    p.box((0, (y + y1) / 2 - .01, .16), (wb * 1.7, abs(y1 - y) + .06, .04), 'interior', .004)
    if p.fine:
        p.box((-.13, -1.24, .215), (.16, .12, .075), 'graphite', .004)
        p.box((.12, -1.24, .205), (.2, .1, .055), 'anodBlack', .004)
        p.harness([(-.05, -1.22, .21), (.0, -1.20, .24), (.03, -1.22, .22)], .006, bend=.02, ends=('plug', 'plug'), clamps=0)
        p.tube((-.02, -1.29, .17), (-.02, -1.21, .40), .013, 'steel', 10, ('in', 'outlet'))


def pilot(p, foot):
    """A pilot in the seat's frame, one hand on the stick, one on the throttle, feet on the pedals."""
    f = Matrix.Translation(foot) @ turn('X', math.radians(16))
    q = lambda *v: f @ V(v)
    crew(p, q(0, -.085, .185), q(0, -.105, .605), (0, 1, .25),
         [((-.262, -.86, .075), (-.208, -.668, .078), (.02, 1, -.12), (0, -.12, -1)), ((.268, -.90, .070), (.248, -.735, .078), (-.03, 1, .02), (-1, -.05, 0))],
         [((-.125, -.47, -.035), (-.115, -.235, -.225), (0, .75, .66)), ((.125, -.47, -.035), (.115, -.235, -.225), (0, .75, .66))],
         'suit', 'accent', (0, 1, -.06), True)


def seat(p, foot):
    """Ejection seat: rails and catapult, bucket, back, head box with its cutters, harness, yellow handle. `foot`: the
    front of the bucket's bottom on the floor; leaning back 16 degrees."""
    lean = math.radians(16)
    f = Matrix.Translation(foot) @ turn('X', lean)  # +Z up the back, +Y forward
    with p.at(f):
        # Bucket and cushions.
        for s in (-1, 1):
            p.prism([(.13, 0), (.13, .15), (.05, .21), (-.17, .24), (-.23, .24), (-.23, 0)], .02, 'graphite', Matrix(((0, 0, 1, s * .205), (1, 0, 0, 0), (0, 1, 0, 0), (0, 0, 0, 1))))
        p.box((0, -.04, .02), (.40, .33, .04), 'graphite', .006)
        p.box((0, -.03, .125), (.37, .30, .07), 'canvas', .026)
        p.box((0, -.245, .44), (.40, .05, .72), 'graphite', .01)
        for z, h, d in ((.32, .22, .062), (.555, .22, .056)):
            p.box((0, -.195, z), (.345, d, h), 'canvas', .024)
        # Head box, pad, canopy breakers, drogue tube.
        p.box((0, -.26, .845), (.24, .13, .15), 'graphite', .014)
        p.box((0, -.185, .84), (.19, .035, .13), 'rubber', .014)
        if not p.fine:
            return
        for s in (-1, 1):
            p.prism([(-.02, 0), (.02, 0), (.004, .05), (-.004, .05)], .008, 'steel', move(s * .1, -.26, .915) @ turn('X', math.pi / 2))
            p.lathe([(-.16, .030), (-.16, .034, .003), (.12, .034, .003), (.14, .02), (.14, 0)], 'white', 18, (True, True), move(s * .175, -.26, .72) @ turn('X', math.pi / 2))
            for z in (.62, .8):
                p.lathe([(-.006, .035), (-.006, .037), (.006, .037), (.006, .035)], 'steel', 18, (False, False), move(s * .175, -.26, z) @ turn('X', math.pi / 2))
            # Guide rails and the pins of the seat in them.
            p.box((s * .12, -.31, .46), (.04, .035, .92), 'aluminium', .003)
            # Shoulder and lap straps lying on the cushions, buckles.
            pts = [V((s * .055, -.17, .80)), V((s * .075, -.158, .66)), V((s * .085, -.155, .5)), V((s * .07, -.158, .36)), V((s * .045, -.135, .22)), V((s * .02, -.06, .168))]
            smooth_ = smooth(pts, .06)
            band(p, [(q, V((0, .95, .3))) for q in smooth_], .042, .004, 'strap')
            lap = smooth([V((s * .195, -.16, .20)), V((s * .13, -.10, .185)), V((s * .02, -.05, .172))], .05)
            band(p, [(q, V((0, .3, .95))) for q in lap], .042, .005, 'strap')
            p.box((s * .083, -.150, .47), (.05, .012, .03), 'steel', .003)
        p.box((0, -.05, .177), (.062, .05, .014), 'steel', .004)
        # Pull handle between the knees: a yellow and black loop.
        loop = smooth([V((-.035, .115, .13)), V((-.035, .13, .205)), V((.035, .13, .205)), V((.035, .115, .13))], .03)
        p.pipe(loop, .0085, 'yellow', 8, 0, ('in', 'in'))
        p.box((0, .118, .135), (.1, .03, .03), 'anodBlack', .004)
        p.box((.232, -.02, .19), (.012, .1, .018), 'yellow', .003)


# ---------------------------------------------------------------- crew capsule and what stands on and under it
def polar_point(a, r, y):
    return V((r * math.cos(a), y, r * math.sin(a)))


def cone_r(y):
    """The pod's wall: 1.25 m at the foot, 0.625 m at the docking ring, one straight cone."""
    return min(.625, .3125 + (.65 - y) * .2584)


def plate(p, surface, u, v, w, h, corner, border, m_fill, height, step=.03, rings=4):
    """Panel that follows a curved surface closely: rim [(inset, height, material)], filled at `height`."""
    _, _, su, sv = surface_frame(surface, u, v)
    outline = []
    base = rounded_rect(w, h, corner, 4 if p.fine else 2)
    for a, b in zip(base, base[1:] + base[:1]):
        k = max(1, math.ceil(math.dist(a, b) / step)) if p.fine else max(1, math.ceil(math.dist(a, b) / (step * 3)))
        outline += [(a[0] + (b[0] - a[0]) * i / k, a[1] + (b[1] - a[1]) * i / k) for i in range(k)]

    def ring(inset, height_):
        out = []
        for a, b in outline:
            fa, fb = max(0, 1 - 2 * inset / w), max(0, 1 - 2 * inset / h)
            q, n, _, _ = surface_frame(surface, u + a * fa / su, v + b * fb / sv)
            out.append(q + n * height_)
        return out
    loops = [ring(i, h_) for i, h_, _ in border]
    c, nrm = surface_frame(surface, u, v)[:2]
    a, b = loops[0][0] - c, loops[0][len(outline) // 4] - c
    flip = a.cross(b).dot(nrm) < 0
    for (l0, l1, (_, _, m)) in zip(loops, loops[1:], border[1:]):
        n = len(l0)
        p.add(l0 + l1, [(i, (i + 1) % n, n + (i + 1) % n, n + i) for i in range(n)], m, flip=flip)
    if m_fill:
        inset = border[-1][0]
        rings = rings if p.fine else 2
        n = len(outline)
        rows = [ring(inset + (min(w, h) / 2 - inset) * j / rings * .98, height) for j in range(rings)]
        faces = [(j * n + i, j * n + (i + 1) % n, (j + 1) * n + (i + 1) % n, (j + 1) * n + i) for j in range(rings - 1) for i in range(n)]
        verts = [q for r in rows for q in r]
        faces.append(tuple(range((rings - 1) * n, rings * n)))
        p.add(verts, faces, m_fill, flip=flip)


def skin_grid(p, r, thetas, ys, m, holes=(), mats=None):
    """Skin of revolution as a grid with rectangular holes [(theta0, theta1, y0, y1)] on grid lines."""
    rings = [[V((r(y) * math.cos(t), y, r(y) * math.sin(t))) for t in thetas] for y in ys]
    n = len(thetas)
    groups = {}
    e = 1e-6
    for j in range(len(ys) - 1):
        for i in range(n):
            t0 = thetas[i]
            t1 = thetas[(i + 1) % n] + (TAU if i == n - 1 else 0)
            tm, ym = (t0 + t1) / 2, (ys[j] + ys[j + 1]) / 2
            if any(a < (tm - a) % TAU + a < b and c < ym < d for a, b, c, d in holes):
                continue
            k = (i + 1) % n
            groups.setdefault(mats(tm, ym) if mats else m, []).append((j * n + i, (j + 1) * n + i, (j + 1) * n + k, j * n + k))
    verts = [q for ring in rings for q in ring]
    for m_, faces in groups.items():
        used = sorted({i for f in faces for i in f})
        remap = {v: k for k, v in enumerate(used)}
        p.add([verts[i] for i in used], [[remap[i] for i in f] for f in faces], m_)


def glaze(p, wall, hole, round_=0):
    """A window in a hole of the wall: raised frame with its screws, a step down of 40 mm, the pane; plain dark glass below level 0."""
    a, b, c, d = hole
    u, v = (a + b) / 2, (c + d) / 2
    w, h = (b - a) * wall.r(v), (d - c) / .968
    k = .012
    if p.fine:
        plate(p, wall, u, v, w + 2 * k + .03, h + 2 * k + .03, .055 if not round_ else .09, [
            (0, -.002, 'titanium'), (0, .003, 'titanium'), (.003, .005, 'titanium'), (.020, .005, 'titanium'), (.022, .003, 'titanium'), (.030, -.012, 'anodBlack'),
            (.034, -.012, 'rubber'), (.040, -.036, 'anodBlack')], None, 0)
        plate(p, wall, u, v, w + 2 * k + .03 - .076, h + 2 * k + .03 - .076, .03 if not round_ else .07, [(0, -.034, 'glass')], 'glass', -.034)
        # Heads of the frame's screws.
        _, _, su, sv = surface_frame(wall, u, v)
        for q in rounded_rect(w + 2 * k + .03 - .024, h + 2 * k + .03 - .024, .045 if not round_ else .08, 2):
            at_, nn, _, _ = surface_frame(wall, u + q[0] / su, v + q[1] / sv)
            p.bolt(along(nn, at_ + nn * .0045), .0042)
    else:
        plate(p, wall, u, v, w + .03, h + .03, .05, [(0, 0, 'titanium'), (0, .004, 'titanium'), (.028, .004, 'titanium')], 'darkGlass', .002)


JETS = ((-1, .078), (1, -.078))  # the two ports of a pair: which way round the pod each blows, how far above the middle


def jet_holes(wall, th, v):
    """What the skin leaves out for a pair of ports: rectangles on the lines of its grid, about each oval."""
    out = []
    for s, up in JETS:
        su = wall.r(v + up)
        for a, b in ((.052, .022), (.038, .034)):
            out.append((th - a / su, th + a / su, v + up - b, v + up + b))
    return out


def jet_lines(holes):
    """The upright grid lines that the narrow holes need and the skin does not have."""
    return [t for a, b, c, d in holes if d - c < .07 for t in (a, b)]


def ring_between(p, wall, y, pods, width):
    """A panel line round the pod that stops at the tiles of the thrusters."""
    half = .1075 / wall.r(y)
    marks = sorted(t % TAU for t in pods)
    for a, b in zip(marks, marks[1:] + [marks[0] + TAU]):
        k = max(2, math.ceil((b - a) / .09))
        seam_line(p, wall, [(a + half + (b - a - 2 * half) * i / k, y) for i in range(k + 1)], width)


def jet_pair(p, wall, th, v):
    """Two thrusters let into the wall, one over the other, blowing to either side: nozzles cut off along the skin, so that one
    sees slanted ovals with a dark throat at one end, each in a scorched collar."""
    n = 32 if p.fine else 20
    for s, up in JETS:
        q, nn, su, sv = surface_frame(wall, th, v + up)
        side = V((-math.sin(th), 0, math.cos(th))) * s
        d = (nn + side * .95).normalized()

        def oval(a, b, h):
            out = []
            for i in range(n):
                t = TAU * i / n
                at_, m, _, _ = surface_frame(wall, th + a * math.cos(t) / su, v + up + b * math.sin(t) / sv)
                out.append(at_ + m * h)
            return out

        def tunnel(k, deep):
            """The nozzle's round section `deep` under its mouth, seen from the slanted cut."""
            c = q - d * deep
            x = side * s
            x = (x - d * x.dot(d)).normalized()
            y = V((0, 1, 0))
            y = (y - d * y.dot(d)).normalized()
            return [c + (x * math.cos(TAU * i / n) + y * math.sin(TAU * i / n)) * k for i in range(n)]
        with p.tone(heat=.45, soot=.5):
            patch(p, [oval(.082, .064, .0005), oval(.080, .062, .003), oval(.060, .043, .0035)], 'pyrolytic', q - nn, probe=0)
        with p.tone(heat=.7):
            patch(p, [oval(.060, .043, .0035), oval(.056, .039, .0045), oval(.052, .036, .001)], 'niobium', q - nn)
        if not p.fine:
            p.add(oval(.057, .040, .0046), [tuple(range(n))], 'void', flip=True)
            continue
        rows = [oval(.052, .036, .001), tunnel(.030, .020), tunnel(.021, .031), tunnel(.012, .038), tunnel(.0006, .0385)]
        # Seen from outside: each strip looks at the nozzle's axis.
        inward = sum((rows[1][(i + 1) % n] - rows[1][i]).cross(rows[2][i] - rows[1][i]).dot(q - d * .020 - rows[1][i]) for i in range(n))
        flip = inward < 0
        with p.tone(soot=.92):
            p.loft(rows, 'anodBlack', (False, False), flip=flip)
    if p.fine:
        # The tile both lie in: its joint, its screws.
        _, _, su, sv = surface_frame(wall, th, v)
        edge = [(th + a / su, v + b / sv) for a, b in rounded_rect(.215, .305, .035, 4)]
        seam_line(p, wall, edge + [edge[0]], .005)
        for a, b in rounded_rect(.190, .280, .024, 1):
            q, nn, _, _ = surface_frame(wall, th + a / su, v + b / sv)
            p.bolt(along(nn, q), .0036)


def capsule(ident='capsule', level=0):
    p = Hero(ident, (1.25, 1.3, 1.25), None, level)
    p.soften[ident] = .8
    D = math.radians
    front, back = math.pi / 2, -math.pi / 2
    wall = Rev([(-.65, .625), (-.56, .625), (.62, cone_r(.62))])
    step = 5 if p.fine else 10
    # Windows look forward, trapezoids as the cone narrows; the hatch has a porthole.
    win = [(front + s * D(27.5) - D(12.5), front + s * D(27.5) + D(12.5), .02, .27) for s in (-1, 1)]
    port = (back - D(10), back + D(10), .08, .23)
    pods = [front + D(a) for a in (60, 120, 240, 300)]
    holes = [((a) % TAU, (a) % TAU + (b - a), c, d) for a, b, c, d in [*win, port, *[h for t in pods for h in jet_holes(wall, t, -.30)]]] if p.fine else []
    thetas = sorted({D(step) * i for i in range(360 // step)} | {round(t % TAU, 9) for t in jet_lines(holes)})
    ys = sorted({-.65, -.647, -.60, -.56, -.50, -.42, -.36, -.24, -.16, -.08, .02, .08, .15, .23, .27, .36, .46, .55, .618} | {y for a in holes for y in a[2:]}) if p.fine else [-.65, -.56, -.2, .15, .4, .618]
    r = lambda y: wall.r(y) - (.003 if y <= -.65 else 0)
    band_ = lambda t, y: 'graphite' if y < -.56 else 'cowl'
    skin_grid(p, r, thetas, ys, 'cowl', holes, band_)
    n = len(thetas)
    p.add([V((r(-.65) * math.cos(t), -.65, r(-.65) * math.sin(t))) for t in thetas], [tuple(range(n))], 'graphite')
    # Docking ring: chamfered, with its latches under a lip; the pod's top face.
    rt = cone_r(.618)
    p.lathe([(.618, rt), (.622, rt - .004), (.628, rt - .004), (.632, .3125), (.647, .3125), (.65, .3095)], 'titanium', p.seg(72), (False, True))
    # Windows: raised frame, a step down of 40 mm, two panes with the dark of the cabin behind.
    glazed = [(win[0], .0), (win[1], .0), (port, 1)]
    for hole, round_ in glazed:
        glaze(p, wall, hole, round_)
    if p.fine:
        cabin(p)
    # Four pairs of thrusters, all alike, flush with the wall.
    for th in pods:
        jet_pair(p, wall, th, -.30)
    if not p.fine:
        return p
    # Panel gaps: frames, the lines between the backshell's panels, hatch.
    ring = lambda y, w=.005: seam_line(p, wall, [(TAU * i / 72, y) for i in range(73)], w)
    for y in (-.552, -.16, .38):
        ring(y)
    ring_between(p, wall, -.42, pods, .005)
    for a in range(12):
        t = front + D(30) * a + D(0)
        for y0, y1 in ((-.555, -.425), (-.155, .375), (.385, .615)):
            if y0 == -.155 and a in (0, 1, 11, 5, 6, 7):
                continue
            seam_line(p, wall, [(t, y0), (t, y1)], .004)
    # Hatch: gap, hinges, outside handle in its dish, latch windows, rescue arrow.
    hw = .46
    _, _, su, sv = surface_frame(wall, back, .06)
    outline = [(back + a / su, .06 + b / sv) for a, b in rounded_rect(hw, .5, .08, 5)]
    seam_line(p, wall, outline + [outline[0]], .008)
    inner = [(back + a / su, .06 + b / sv) for a, b in rounded_rect(hw - .05, .45, .065, 5)]
    path = [wall(*q) for q in inner + [inner[0]]]
    for i in range(44):
        q, _ = walk(path, length_of(path) * i / 44)
        nn = surface_frame(wall, math.atan2(q.z, q.x), q.y)[1]
        p.bolt(along(nn, wall(math.atan2(q.z, q.x), q.y)), .0036)
    for y in (-.08, .2):
        q, nn, su, sv = surface_frame(wall, back + (hw / 2 + .004) / .48, y)
        f = frame_between(q + nn * .008, (0, 1, 0), nn)
        p.lathe([(-.045, 0), (-.045, .010, .001), (.045, .010, .001), (.045, 0)], 'titanium', 12, (True, True), f)
        for s in (-1, 1):
            p.box((s * .028, 0, -.003), (.045, .07, .010), 'titanium', .002, f)
    plate(p, wall, back - .1 / .52, -.09, .13, .07, .02, [(0, .001, 'graphite'), (.003, .002, 'graphite'), (.008, .0006, 'graphite')], 'void', .0006)
    q, nn, _, _ = surface_frame(wall, back - .1 / .52, -.09)
    tx = V((-math.sin(back), 0, math.cos(back)))
    p.pipe([q - tx * .045 + nn * .002, q - tx * .04 + nn * .02, q + tx * .04 + nn * .02, q + tx * .045 + nn * .002], .0065, 'yellow', 10, .012, ('in', 'in'))
    # Rails for the crew and the recovery divers.
    def grab(t0, y0, t1, y1, m='yellow'):
        a, na, _, _ = surface_frame(wall, t0, y0)
        b, nb, _, _ = surface_frame(wall, t1, y1)
        p.pipe([a, a + na * .042, b + nb * .042, b], .0085, m, 12, .022, ('weld', 'weld'))
        for q, nn in ((a, na), (b, nb)):
            p.lathe([(-.003, .024), (.004, .024, .001), (.004, .009)], 'titanium', 16, (False, False), along(nn, q))
    for s in (-1, 1):
        grab(back + s * D(37), -.12, back + s * D(37), .22)
        grab(front + s * D(55), .04, front + s * D(55), .30)
    grab(front - D(9), .41, front + D(9), .41)
    # Umbilical fairing over the joint's edge: a hood with its plate and connectors.
    u = front
    prof = [(-.505, .0), (-.50, .0138), (-.45, .026), (-.40, .036), (-.32, .03), (-.24, .003)]
    rows = []
    for y, h in prof:
        w = .075 if y < -.3 else .05
        row = []
        for a, k in ((-1, 0), (-.92, .72), (-.7, 1), (0, 1.06), (.7, 1), (.92, .72), (1, 0)):
            q, nn, su, _ = surface_frame(wall, u + a * w / .57, y)
            row.append(q + nn * (h * k - (.002 if k == 0 else 0)))
        rows.append(row)
    p.loft(rows, 'cowl', closed=False, flip=True)
    # Star tracker, vents, static ports, rescue light, aerials, lifting eyes round the collar.
    q, nn, _, _ = surface_frame(wall, front, .16)
    for y, t in ((.47, front + D(60)), (.47, front - D(60))):
        q, nn, _, _ = surface_frame(wall, t, y)
        f = along(nn, q)
        p.lathe([(-.004, .036), (.005, .036, .001), (.005, .025), (.001, .024)], 'anodBlack', 22, (False, False), f)
        p.lathe([(.001, .025), (.003, .014), (.0035, 0)], 'darkGlass', 18, (False, True), f)
    for t in (front + D(120), front - D(120)):
        p.panel(wall, t, -.235, .14, .06, [(0, -.001, 'graphite'), (0, .0015, 'graphite'), (.005, .002, 'graphite'), (.007, .0006, 'graphite')], (.0006, 'void'), .012, k=2)
        for i in range(4):
            q, nn, su, sv = surface_frame(wall, t, -.235 + (i - 1.5) * .012)
            p.box((0, 0, .002), (.122, .005, .003), 'graphite', 0, Matrix.Translation(q) @ frame_between(V(), (0, 1, 0), nn).to_3x3().to_4x4())
    for a in angles(3, front + D(60)):
        q, nn, _, _ = surface_frame(wall, a, .575)
        p.prism([(-.02, -.004), (.02, -.004), (.016, .016), (.006, .026), (-.006, .026), (-.016, .016)], .008, 'titanium', frame_between(q, nn, (0, 1, 0)) @ turn('Y', math.pi / 2))
    q, nn, _, _ = surface_frame(wall, back + D(20), .52)
    p.lathe([(-.003, .017), (.008, .017, .001), (.02, .012), (.03, .006), (.031, 0)], 'lens', 18, (False, True), along(nn, q))
    for t in (front + D(100), front - D(100)):
        plate(p, wall, t, .09, .13, .13, .02, [(0, .0005, 'ptfe'), (.003, .003, 'ptfe')], 'ptfe', .003)
    return p


def capsule_early(ident='capsuleEarly', level=0):
    """Ballistic pod of the first years: a steep cone in beaded shingles under a slim round neck that holds the parachutes;
    one window, a hatch bolted all round, a periscope, sockets of a retro pack. The joints are those of `capsule`."""
    p = Hero(ident, (1.25, 1.3, 1.25), None, level)
    p.soften[ident] = .8
    p.cull = False  # the skin shows in slivers between its beads, which the search for hidden triangles misses
    D = math.radians
    front, back = math.pi / 2, -math.pi / 2
    base = [(-.65, .625), (-.575, .625), (.20, .345), (.235, .335), (.26, .333), (.60, .3265)]
    wall = Rev(base)
    neck = .235
    win = (front - D(12), front + D(12), -.10, .10)
    thetas = [TAU * i / (60 if p.fine else 32) for i in range(60 if p.fine else 32)]
    ys = [-.65, -.647, -.575, -.40, -.24, -.10, .10, .20, .235, .26, .60] if p.fine else [-.65, -.575, -.2, .20, .235, .26, .60]
    r = lambda y: wall.r(y) - (.003 if y <= -.65 else 0)
    skin_grid(p, r, thetas, ys, 'cowl', [win] if p.fine else [], lambda t, y: 'graphite' if y < -.575 or .235 < y < .26 else 'cowl')
    p.add([V((r(-.65) * math.cos(t), -.65, r(-.65) * math.sin(t))) for t in thetas], [tuple(range(len(thetas)))], 'graphite')
    p.lathe([(.60, .3265), (.605, .332, .002), (.632, .332, .002), (.636, .3125), (.647, .3125), (.65, .3095)], 'titanium', p.seg(72), (False, True))
    # Shingles: every one with its beads; a step where a row laps over the next, screws along the laps.
    count = 48 if p.fine else 16
    clear = lambda a, half=D(19): abs((a - front + math.pi) % TAU - math.pi) > half
    for a in angles(count, front + math.pi / count):
        hatch_ = abs((a - (front + D(98)) + math.pi) % TAU - math.pi) < D(27)
        for y0, y1 in ((-.555, -.405), (-.385, -.125), (-.105, .185)):
            if (not clear(a) and y1 > -.13) or (hatch_ and y1 > -.4):
                continue
            pts = [polar_point(a, wall.r(y0 + (y1 - y0) * t), y0 + (y1 - y0) * t) for t in (0, .5, 1)]
            w = .34 * TAU * wall.r((y0 + y1) / 2) / count
            p.strip(pts, w, .006 if p.fine else .008, 'cowl', [surface_frame(wall, a, y0)[1]] * 3)
    if p.fine:
        for a in angles(24, .13):
            p.strip([polar_point(a, wall.r(y), y) for y in (.285, .43, .575)], .018, .004, 'cowl', [(math.cos(a), 0, math.sin(a))] * 3)
        for y in (-.395, -.115, .195, .27, .585):
            rr = wall.r(y)
            p.lathe([(y - .007, wall.r(y - .007) - .001), (y - .006, wall.r(y - .006) + .0035), (y + .006, wall.r(y + .006) + .0035), (y + .007, wall.r(y + .007) - .001)][::1], 'cowl', p.seg(96), (False, False))
            for a in angles(48, .02):
                if clear(a, D(17)) or abs(y) > .15:
                    q, nn, _, _ = surface_frame(wall, a, y)
                    p.bolt(along(nn, q + nn * .003), .0036)
    glaze(p, wall, win)
    # Hatch: a plate that follows the cone, a bolt every hand's breadth, its handle.
    u, v = front + D(98), -.105
    if p.fine:
        plate(p, wall, u, v, .46, .46, .05, [(0, -.001, 'graphite'), (0, .004, 'graphite'), (.004, .008, 'graphite'), (.030, .008, 'graphite'), (.034, .005, 'cowl')], 'cowl', .005)
        _, _, su, sv = surface_frame(wall, u, v)
        out = rounded_rect(.428, .428, .036, 3)
        ring_, total = out + [out[0]], sum(math.dist(a, b) for a, b in zip(out, out[1:] + out[:1]))
        for i in range(36):
            left = total * i / 36
            for a, b in zip(ring_, ring_[1:]):
                d = math.dist(a, b)
                if left <= d:
                    break
                left -= d
            x, y = a[0] + (b[0] - a[0]) * left / d, a[1] + (b[1] - a[1]) * left / d
            q, nn, _, _ = surface_frame(wall, u + x / su, v + y / sv)
            p.bolt(along(nn, q + nn * .0075), .0055)
        a, na, _, _ = surface_frame(wall, u - .16, v)
        b, nb, _, _ = surface_frame(wall, u + .16, v)
        p.pipe([a, a + na * .04, b + nb * .04, b], .008, 'yellow', 10, .02, ('weld', 'weld'))
        # Port in the hatch.
        q, nn, _, _ = surface_frame(wall, u, v + .13)
        f = along(nn, q)
        p.lathe([(.003, .052), (.012, .052, .002), (.012, .038), (.004, .036)], 'titanium', 26, (False, False), f)
        p.lathe([(.005, .037), (.005, 0)], 'darkGlass', 24, (False, True), f)
    else:
        plate(p, wall, u, v, .46, .46, .05, [(0, 0, 'graphite'), (0, .006, 'graphite'), (.03, .006, 'graphite')], 'cowl', .006)
    if p.fine:
        cabin(p, wall.r, -.50, (0, -.545, -.10), (0, -.255, .295), (front, u))
        # Periscope's door, umbilical, sockets of the retro pack's straps, whip aerial, horizon scanner on the neck.
        plate(p, wall, front, -.33, .15, .11, .02, [(0, .0005, 'graphite'), (.003, .004, 'graphite'), (.010, .004, 'graphite'), (.012, .001, 'graphite')], 'cowl', .001)
        q, nn, _, _ = surface_frame(wall, front, -.33)
        p.lathe([(0, .024), (.014, .022, .002), (.014, .015)], 'steel', 20, (False, False), along(nn, q))
        p.lathe([(.012, .016), (.012, 0)], 'lens', 18, (False, True), along(nn, q))
        for a in angles(3, front + D(60)):
            q, nn, _, _ = surface_frame(wall, a, -.50)
            p.box((0, 0, .006), (.07, .055, .016), 'titanium', .004, frame_between(q, (0, 1, 0), nn))
            p.bolt(along(nn, q + nn * .013), .009)
        for a in (back, back + D(90)):
            q = polar(a, .3295, .50)
            p.lathe([(-.004, .030), (.010, .030, .003), (.010, .020), (.004, .018)], 'anodBlack', 22, (False, False), q @ turn('X', math.pi / 2))
            p.lathe([(.005, .019), (.007, 0)], 'darkGlass', 18, (False, True), q @ turn('X', math.pi / 2))
    # Roll jets in the wall, two by two, their blast plates.
    for th in (front + D(55), front - D(55), back + D(35), back - D(35)) if not p.fine else (front - D(60), back - D(35)):
        plate(p, wall, th, -.31, .13, .09, .02, [(0, .0005, 'titanium'), (.003, .007, 'titanium')], 'titanium', .007)
        for s in (-1, 1):
            q, nn, su, _ = surface_frame(wall, th + s * .028 / wall.r(-.31), -.31)
            p.lathe([(.006, .017), (.011, .019, .001), (.011, .013), (.007, .006), (.007, 0)], 'steel', p.seg(24), (False, True), along(nn, q))
    return p


def capsule_wide(ident='capsuleWide', level=0):
    """A pod of today: walls that stand nearly upright, a round shoulder, a dark band of large windows, four pairs of
    thrusters let into the wall, a hatch with its own port, a covered docking ring. Joints as `capsule`."""
    p = Hero(ident, (1.25, 1.3, 1.25), None, level)
    p.soften[ident] = .8
    D = math.radians
    front, back = math.pi / 2, -math.pi / 2
    low = [(-.65, .625), (-.57, .625), (.10, .560)]
    # The shoulder: a quarter ellipse from the wall to the docking ring.
    k = 12 if p.fine else 5
    round_ = [(.10 + .46 * math.sin(math.pi / 2 * i / k), .345 + .215 * math.cos(math.pi / 2 * i / k)) for i in range(1, k)]
    prof = low + round_ + [(.565, .340), (.60, .3265)]
    wall = Rev(prof)
    wins = [(front + D(a) - D(w), front + D(a) + D(w), -.115, .095) for a, w in ((-20, 15), (20, 15), (-65, 15), (65, 15))]
    port = (back - D(10), back + D(10), -.075, .045)
    step = 5
    pods = [front + D(45), front - D(45), back + D(45), back - D(45)]
    holes = [(a % TAU, a % TAU + (b - a), c, d) for a, b, c, d in [*wins, port, *[h for t in pods for h in jet_holes(wall, t, -.365)]]] if p.fine else []
    thetas = sorted({D(step) * i for i in range(360 // step)} | {round(t % TAU, 9) for t in jet_lines(holes)}) if p.fine else [TAU * i / 36 for i in range(36)]
    ys = sorted({-.65, -.647, -.57, -.45, -.30, -.165, -.115, -.075, .045, .095, .13} | {y for y, _ in prof if y > .13} | {y for a in holes for y in a[2:]}) if p.fine else sorted({-.65, -.57, -.3, -.165, .13} | {y for y, _ in prof if y > .13})
    r = lambda y: wall.r(y) - (.003 if y <= -.65 else 0)
    visor = lambda t, y: abs((t - front + math.pi) % TAU - math.pi) < D(87) and -.165 < y < .13
    skin_grid(p, r, thetas, ys, 'cowl', holes, lambda t, y: 'graphite' if y < -.57 or visor(t, y) else 'cowl')
    p.add([V((r(-.65) * math.cos(t), -.65, r(-.65) * math.sin(t))) for t in thetas], [tuple(range(len(thetas)))], 'graphite')
    p.lathe([(.60, .3265), (.605, .333, .002), (.630, .333, .002), (.634, .3125), (.647, .3125), (.65, .3095)], 'titanium', p.seg(72), (False, True))
    for w in wins:
        glaze(p, wall, w)
    glaze(p, wall, port, 1)
    # Four pairs of thrusters between the windows and the foot, flush with the wall.
    for th in pods:
        jet_pair(p, wall, th, -.365)
    if not p.fine:
        return p
    cabin_two(p, wall.r, [front + D(a) for a in (-20, 20, -65, 65)] + [back])
    # Panel lines: long clean ones; the hatch round its port with latches and a flush handle.
    loop = [(TAU * i / 72, 0) for i in range(73)]
    seam_line(p, wall, [(t, .30) for t, _ in loop], .0035)
    ring_between(p, wall, -.30, pods, .0035)
    for a in (front, back + D(38), back - D(38), front + D(100), front - D(100)):
        seam_line(p, wall, [(a, y) for y in (-.56, -.45, -.30)], .0035)
        seam_line(p, wall, [(a, y) for y in (.14, .22, .30, .40, .48, .55)], .0035)
    hatch(p, wall, back, -.045, .50, .42, .09, latches=6)
    q, nn, _, _ = surface_frame(wall, back + .30, -.02)
    plate(p, wall, back + .30, -.02, .10, .05, .015, [(0, .001, 'graphite'), (.002, .002, 'graphite'), (.006, .0006, 'graphite')], 'void', .0006)
    # Shoulder: four small covers over the parachutes' lines, star trackers, a strobe, lifting points round the ring.
    for a in angles(4, front + D(45)):
        plate(p, wall, a, .36, .16, .13, .03, [(0, .0005, 'cowl'), (.003, .004, 'cowl')], 'cowl', .004)
        _, _, su, sv = surface_frame(wall, a, .36)
        for x, y in rounded_rect(.134, .104, .02, 1):
            q, nn, _, _ = surface_frame(wall, a + x / su, .36 + y / sv)
            p.bolt(along(nn, q + nn * .0035), .0036)
    for a in (front + D(12), front - D(12)):
        q, nn, _, _ = surface_frame(wall, a, .40)
        f = along(nn, q)
        p.lathe([(-.004, .030), (.005, .030, .001), (.005, .021), (.001, .020)], 'anodBlack', 22, (False, False), f)
        p.lathe([(.001, .021), (.003, .012), (.0035, 0)], 'darkGlass', 18, (False, True), f)
    for a in angles(3, front + D(60)):
        q, nn, _, _ = surface_frame(wall, a, .58)
        p.prism([(-.02, -.004), (.02, -.004), (.016, .016), (.006, .026), (-.006, .026), (-.016, .016)], .008, 'titanium', frame_between(q, nn, (0, 1, 0)) @ turn('Y', math.pi / 2))
    q, nn, _, _ = surface_frame(wall, back, .42)
    p.lathe([(-.003, .015), (.008, .015, .001), (.018, .010), (.024, 0)], 'lens', 18, (False, True), along(nn, q))
    # Hold-down claws and the umbilical's plate at the foot.
    for a in angles(6, front + D(30)):
        q, nn, _, _ = surface_frame(wall, a, -.52)
        p.box((0, 0, .001), (.08, .05, .008), 'titanium', .002, frame_between(q, (0, 1, 0), nn))
    return p


def cabin(p, r=None, floor=-.32, seat=(0, -.43, -.10), desk=(0, -.085, .285), openings=(math.pi / 2 - .48, math.pi / 2 + .48, -math.pi / 2)):
    """What the windows show: a padded shell, the seat with one of the crew in it, the console under the windows."""
    r = r or cone_r
    lining = lambda y: max(.05, r(y) - .055)
    ys = [floor, .0, .15, .3, .5]
    p.lathe([(y, lining(y)) for y in ys], 'interior', 24, (False, False), flip=True)
    p.lathe([(floor, 0), (floor, lining(floor))], 'interior', 24, (False, False))
    p.lathe([(.5, lining(.5)), (.5, 0)], 'interior', 24, (False, False))
    # Quilted pads between the frames of the wall.
    for i, a in enumerate(angles(10, .31)):
        q = polar(a, r(-.02) - .062, -.02) @ turn('X', -math.atan((r(-.1) - r(.1)) / .2))
        if min(abs((a - t + math.pi) % TAU - math.pi) for t in openings) > .36:
            p.box((0, .06, 0), (.20, .34, .016), 'fabric', .006, q)
            p.box((.115, .06, .004), (.012, .40, .02), 'aluminium', .002, q)
    # Console: three displays and rows of switches, leaning toward the seat.
    f = move(*desk) @ turn('Y', math.pi) @ turn('X', -.75)
    p.box((0, 0, -.03), (.54, .20, .05), 'graphite', .01, f)
    for x, kind in ((-.17, 'systems'), (0, 'flight'), (.17, 'map')):
        display(p, f @ move(x, .018, .004), .13, .115, kind)
    for i in range(14):
        p.box((-.234 + i * .036, -.078, .001), (.016, .012, .010), 'interior' if i % 5 else 'yellow', .002, f)
    # Seat: a shell with cushions; its occupant is somewhat reduced, as the pod is.
    with p.at(move(*seat) @ Matrix.Scale(.80, 4)):
        p.box((0, .035, .10), (.44, .06, .46), 'graphite', .02)
        p.box((0, .33, -.165), (.46, .56, .05), 'graphite', .02, turn('X', -.10))
        p.box((0, .30, -.13), (.36, .44, .05), 'canvas', .022, turn('X', -.10))
        p.box((0, .665, -.20), (.24, .16, .06), 'canvas', .022, turn('X', -.10))
        crew(p, (0, .125, .01), (0, .535, -.045), (0, 0, 1),
             [((-.265, .26, .15), (-.185, .29, .375), (.1, .12, 1), (.1, -1, .1)), ((.265, .26, .15), (.185, .29, .375), (-.1, .12, 1), (-.1, -1, .1))],
             [((-.115, .19, .40), (-.115, .03, .45), (0, 0, 1)), ((.115, .19, .40), (.115, .03, .45), (0, 0, 1))],
             'rescue', 'white', (0, .02, 1))


def cabin_two(p, r, openings):
    """The cabin of the wide pod: a closed lining, lit by a strip over the windows, two of the crew side by side with
    their heads at the height of the glass, the console before them, lockers and two displays on the wall behind."""
    floor, roof = -.56, .30
    lining = lambda y: r(y) - .052
    ys = [floor, -.30, -.14, .0, .12, .20, roof]
    n = 40
    p.lathe([(y, lining(y)) for y in ys], 'cabinLit', n, (False, False), flip=True)
    p.lathe([(floor, 0), (floor, lining(floor))], 'interior', n, (False, False))
    p.lathe([(roof, lining(roof)), (roof, 0)], 'cabinLit', n, (False, False))
    clear = lambda a, w: all(abs((a - t + math.pi) % TAU - math.pi) > w for t in openings)
    # Padded panels between the windows and round the back, with the frames of the wall between them.
    for a in angles(18, .087):
        q = polar(a, lining(-.02) - .004, -.02) @ turn('X', -math.atan((r(-.1) - r(.08)) / .18))
        if clear(a, .34):
            p.box((0, .0, 0), (.150, .22, .020), 'fabric', .007, q)
        p.box((0, -.235, .0), (.150, .19, .024), 'fabric', .007, q)
    for i, a in enumerate(angles(9, .26)):
        if clear(a, .30):
            p.strip([polar_point(a, lining(y) - .012, y) for y in (-.40, -.14, .12, .20)], .018, .014, 'aluminium', [(-math.cos(a), 0, -math.sin(a))] * 4, taper=False)
    # The lamp: a ring of light in a rail over the windows.
    p.lathe([(.155, lining(.155) - .002), (.150, lining(.15) - .030), (.128, lining(.13) - .030), (.124, lining(.124) - .002)], 'aluminium', n, (False, False), flip=True)
    p.lathe([(.127, lining(.13) - .010), (.127, lining(.13) - .028)], 'lampWhite', n, (False, False), flip=True)
    # Behind the crew: a locker either side of the hatch and what it shows.
    back = -math.pi / 2
    for s, kind in ((-1, 'systems'), (1, 'map')):
        q = polar(back + s * .72, lining(-.02) - .045, -.02) @ turn('Y', math.pi)
        p.box((0, 0, -.02), (.25, .25, .07), 'graphite', .010, q)
        display(p, q @ move(0, .025, .018), .20, .145, kind)
        for i in range(6):
            p.box((-.09 + i * .036, -.095, .018), (.018, .014, .010), 'interior' if i % 4 else 'yellow', .002, q)
    # Console under the windows, its glare shield toward the glass.
    f = move(0, -.365, .445) @ turn('Y', math.pi) @ turn('X', -.75)
    p.box((0, 0, -.025), (.54, .17, .05), 'graphite', .012, f)
    p.box((0, .092, .012), (.54, .012, .06), 'rubber', .004, f)
    for x, kind in ((-.20, 'systems'), (-.067, 'flight'), (.067, 'map'), (.20, 'flight')):
        display(p, f @ move(x, .012, .003), .105, .10, kind)
    for i in range(14):
        p.box((-.234 + i * .036, -.066, .002), (.016, .012, .010), 'interior' if i % 5 else 'yellow', .002, f)
    for x in (-.195, .195):
        with p.at(move(x * .97, -.500, .335) @ Matrix.Scale(.65, 4)):
            p.box((0, .045, .04), (.44, .06, .40), 'graphite', .02)
            p.box((0, .36, -.165), (.44, .60, .05), 'graphite', .02, turn('X', -.10))
            p.box((0, .33, -.13), (.36, .46, .05), 'canvas', .022, turn('X', -.10))
            p.box((0, .715, -.21), (.27, .20, .06), 'canvas', .022, turn('X', -.10))
            for s in (-1, 1):
                p.box((s * .155, .715, -.165), (.03, .17, .11), 'graphite', .008, turn('X', -.10))
            # One works at the console, the other has turned to the window beside the seat.
            out = 1 if x > 0 else -1
            rest = {t: ((t * .235, .27, .02), (t * .095, .27, .15), (-t * .35, .1, 1), (-t * .1, -1, .1)) for t in (-1, 1)}
            if x > 0:
                rest[-1] = ((-.268, .29, .06), (-.130, .335, .195), (.45, .25, 1), (.1, -1, .2), .3)
            crew(p, (0, .135, .0), (0, .555, -.045), (0, 0, 1) if x > 0 else (out * .22, 0, 1), [rest[-1], rest[1]],
                 [((-.10, .22, .24), (-.10, .10, .10), (0, 0, 1)), ((.10, .22, .24), (.10, .10, .10), (0, 0, 1))],
                 'white', 'accent', (-.10, -.10, 1) if x > 0 else (out * .85, .02, 1))


def shield(ident='heatShieldSmall', level=0, D=1.25, H=.2):
    """Ablator in blocks on a dished face (-Y), a retainer ring with bolt plugs, a flat back."""
    p = Hero(ident, (D, H, D), None, level)
    n = (72 if D < 1.5 else 96) if p.fine else 36
    R, k, q = D / 2, D / 1.25, H / .2
    dish_y = lambda r: q * (-.1 + .075 * (r / (.6 * k)) ** 2)
    with p.tone(soot=lambda v: .25 * max(0, min(1, (-.02 * q - v.y) / .04))):
        prof = [(-H / 2, 0)] + [(dish_y(r * k), r * k) for r in (.1, .2, .3, .4, .5, .57, .6)] + [(-.012 * q, R - .0065 * k), (.004 * q, R)]
        p.lathe(prof, 'cork', n, (False, False))
    top = H / 2
    p.lathe([(.004 * q, R), (.03 * q, R)], 'cork', n, (False, False))
    p.lathe([(.03 * q, R), (.031 * q, R - .0015), (.036 * q, R - .0015), (.037 * q, R), (top - .003, R), (top, R - .003)], 'graphite', n, (False, True))
    if p.fine:
        # Blocks of ablator: rings and staggered radial joints, filled a little lighter; bolt plugs at the retainer.
        flow = Sheet(lambda t, r: (r * math.cos(t), dish_y(r), r * math.sin(t)), 1)
        if surface_frame(flow, 0, .3)[1].y > 0:
            flow.sign = -1
        edges = [.09, .2, .32, .44, .55] if D < 1.5 else [.06, .13, .21, .29, .37, .45, .53, .58]
        for r in edges:
            seam_line(p, flow, [(TAU * i / 48, r * k) for i in range(49)], .004)
        edges = edges + [.598]
        for row, (a, b) in enumerate(zip(edges, edges[1:])):
            c = 6 * max(1, round(TAU * (a + b) / 2 * k / 1.05))
            for i in range(c):
                t = TAU * (i + .5 * (row % 2)) / c
                seam_line(p, flow, [(t, a * k), (t, b * k)], .0035)
        for a in angles(round(18 * k), .1):
            f = polar(a, R + .0002, .066 * q)
            p.lathe([(-.002, .008), (.0004, .008), (.0004, 0)], 'steel', 10, (False, True), f @ turn('X', math.pi / 2))
    return p


def capsule_ring(ident='capsuleRing', level=0):
    """Adapter under the pod: its wall rises round the shield's dish (joint 14 mm wide, nothing to see through), six
    clamps hold the shield, springs push it off. Shield's flow face rests at y = .067."""
    p = Hero(ident, (1.25, .3, 1.25), None, level)
    n = 72 if p.fine else 36
    R = .625
    p.lathe([(-.15, R - .003), (-.147, R), (-.06, R)], 'cowl', n, (True, False))
    p.lathe([(-.06, R), (-.058, R - .004), (-.05, R - .004), (-.048, R)], 'void', n, (False, False))
    p.lathe([(-.048, R), (.05, R)], 'graphite', n, (False, False))
    p.lathe([(.05, R), (.138, R)], 'titanium', n, (False, False))
    # The lip is a finger wide and dark: as a bright hair it broke into dashes from a few steps away.
    p.lathe([(.138, R), (.146, R), (.15, R - .003), (.15, .611), (.146, .608), (.02, .608)], 'graphite', n, (False, False))
    # Inside: primer wall, a floor with a ring the dish sits on.
    p.lathe([(.02, .608), (.0, .59), (.0, .47), (.062, .46), (.067, .45), (.067, .42), (.03, .40), (.0, .39), (.0, 0)], 'primer', n, (False, True))
    if not p.fine:
        return p
    for a in angles(36):
        p.prism([(-.006, -.045), (.006, -.045), (.006, .046), (-.006, .046)], .004, 'graphite', polar(a, R - .0012, 0))
    p.bolts(R - .0043, .03, 48, 'steel', .006, radial=True, phase=.02)
    p.bolts(R - .0036, -.1, 36, 'steel', .005, radial=True, phase=.03)
    inside = Rev([(-.15, R - .0055), (.15, R - .0055)])
    for a in angles(6, math.pi / 6):
        # Clamp: a block in the lip, its tension bolt, the separation nut's housing.
        plate(p, inside, a, .1, .085, .08, .01, [(0, -.003, 'steel'), (0, .0032, 'steel'), (.002, .0045, 'steel')], 'steel', .0045)
        plate(p, inside, a, .1, .05, .05, .008, [(0, .0045, 'anodBlack'), (.001, .0054, 'anodBlack')], 'anodBlack', .0054)
        p.cyl((0, .1, -.0006), .011, .002, 'tag', 16, 0, 'Z', polar(a, R, 0))
    for a in angles(4, .35):
        for i in range(3):
            plate(p, inside, a + (i - 1) * .045, -.1, .02, .034, .006, [(0, .0052, 'graphite'), (.0015, .0058, 'graphite'), (.004, .0052, 'void')], 'void', .0052)
    return p


def nose_cover(ident='capsuleNose', level=0):
    """Cover over the docking ring with the parachutes packed under it: the pod's cone goes on and rounds off."""
    p = Hero(ident, (.625, .4, .625), None, level)
    n = 64 if p.fine else 28
    R = .3125
    prof = [(-.2, R - .003), (-.197, R)] + [(-.197 + .397 * t, R - (R - .20) * (t ** 1.55) - .0) for t in (.12, .25, .38, .5, .62, .74, .85)] + [(.165, .2215), (.186, .208), (.197, .190), (.2, .17)]
    prof = sorted(prof)
    s = Rev(prof)
    split = -.12
    p.lathe([(-.2, R - .003), (-.197, R), (split, s.r(split))], 'graphite', n, (True, False))
    p.lathe([(split, s.r(split))] + [q for q in prof if q[0] > split], 'cowl', n, (False, True))
    if not p.fine:
        return p
    ring = lambda y, w: seam_line(p, s, [(TAU * i / 64, y) for i in range(65)], w)
    ring(split, .006)
    ring(.12, .004)
    for i in range(4):
        a = math.pi / 4 + i * math.pi / 2
        seam_line(p, s, [(a, split), (a, .12)], .006)
        # Latch over each gap of the four petals, hinge at the foot of each petal.
        q, nn, _, _ = surface_frame(s, a, .03)
        p.box((0, 0, 0), (.03, .05, .012), 'titanium', .003, frame_between(q + nn * .002, (0, 1, 0), nn))
        for d in (-.12, .12):
            q, nn, _, _ = surface_frame(s, i * math.pi / 2 + d, split)
            f = frame_between(q + nn * .003, (0, 1, 0), nn)
            p.cyl((0, 0, 0), .007, .04, 'titanium', 10, .001, 'X', f)
            p.box((0, .018, -.002), (.03, .03, .006), 'titanium', .001, f)
    p.bolts(R - .0036, -.165, 24, 'steel', .005, radial=True)
    # Seat of the escape tower: four pads with their sockets on the flat top.
    for a in angles(4, math.pi / 4):
        f = polar(a, .165, .1985)
        p.lathe([(-.004, .02), (.0014, .02, .0005), (.0014, .009), (-.006, .008), (-.006, 0)], 'titanium', 16, (False, True), f)
    p.lathe([(.195, .06), (.2, .058), (.2, .05), (.197, .048), (.197, 0)], 'graphite', 28, (False, True))
    return p


def tower(ident='escapeTower', level=0):
    """Launch escape tower: truss on four frangible bolts, a solid motor with four canted nozzles, ballast nose."""
    p = Hero(ident, (.48, 3.0, .48), None, level)
    k = math.pi / 4
    y0, y1 = -1.5, -.42
    r0, r1 = .165, .118
    P = lambda i, y: V((math.cos(k + i * math.pi / 2) * (r0 + (r1 - r0) * (y - y0) / (y1 - y0)), y, math.sin(k + i * math.pi / 2) * (r0 + (r1 - r0) * (y - y0) / (y1 - y0))))
    n = p.seg(48)
    # Feet, longerons, bays.
    for i in range(4):
        q = P(i, y0)
        p.lathe([(0, .022), (.012, .022, .002), (.014, .013), (.05, .013), (.052, .018), (.07, .018, .002), (.075, .012)], 'steel', p.seg(18), (True, False), move(*q))
        p.pipe([q + V((0, .06, 0)), P(i, y1 + .03)], .0125, 'white', 14, 0, ('in', 'in'))
    levels = [-1.41, -1.16, -.91, -.66, -.45]
    for j, y in enumerate(levels):
        for i in range(4):
            a, b = P(i, y), P(i + 1, y)
            p.pipe([a, b], .0085, 'white', 10, 0, ('in', 'in'))
            if p.fine:
                p.sphere(tuple(a), (.019, .019, .019), 'steel', 12, 8)
            if j:
                lo = levels[j - 1]
                c, d = (P(i, lo), P(i + 1, y)) if (i + j) % 2 else (P(i + 1, lo), P(i, y))
                p.pipe([c, d], .007, 'white', 8, 0, ('in', 'in'))
    # Motor: skirt, four canted nozzles, case with its joints, forward ring, nose.
    p.lathe([(-.45, .11), (-.45, .132, .003), (-.425, .132, .003), (-.42, .125)], 'titanium', n, (True, False))
    p.lathe([(-.42, .125), (-.20, .135), (-.195, .14)], 'graphite', n, (False, False))
    p.lathe([(-.195, .14), (-.18, .14)], 'titanium', n, (False, False))
    p.lathe([(-.18, .1385), (.10, .1385)], 'cowl', n, (False, False))
    p.lathe([(.10, .1385), (.24, .1385)], 'accent', n, (False, False))
    p.lathe([(.24, .1385), (.70, .1385)], 'cowl', n, (False, False))
    p.lathe([(.70, .1385), (.70, .143, .002), (.735, .143, .002), (.735, .134)], 'titanium', n, (False, False))
    p.lathe([(.735, .134), (.86, .134)], 'graphite', n, (False, False))
    ogive = [(.86 + .56 * t, .134 * math.sqrt(max(0, 1 - t ** 1.75))) for t in (0, .15, .3, .45, .6, .72, .82, .9)]
    p.lathe(ogive + [(1.40, .026), (1.41, .014, .002), (1.5, .010), (1.5, 0)], 'cowl', n, (False, True))
    for i in range(4):
        a = i * math.pi / 2
        out = V((math.cos(a), 0, math.sin(a)))
        d = (out * math.sin(math.radians(32)) + V((0, -math.cos(math.radians(32)), 0))).normalized()
        q = out * .105 + V((0, -.265, 0))
        f = along(d, q)
        L = .165
        bell = [(-.02, .05), (.02, .036, .004), (.035, .03), (.05, .031), (.09, .042), (.13, .050), (L, .0565)]
        with p.tone(heat=lambda v: .45, soot=.15):
            p.lathe(bell, 'titanium', p.seg(32) if p.fine else 12, (False, False), f)
        with p.tone(soot=.7):
            p.lathe([(L, .0565), (L, .053), (.13, .0465), (.09, .038), (.05, .026), (.04, .02), (.04, 0)], 'graphite', p.seg(32) if p.fine else 12, (False, True), f)
        # Fairing collar where the nozzle leaves the skirt.
        p.lathe([(.012, .052), (.022, .052, .002), (.026, .04)], 'graphite', p.seg(28), (False, False), f)
    # The widest: four exits reach the box's sides.
    if not p.fine:
        return p
    case = Rev([(-.18, .1385), (.7, .1385)])
    for y in (-.06, .1, .24, .42):
        seam_line(p, case, [(TAU * i / 48, y) for i in range(49)], .004)
    p.bolts(.1375, .7175 - .0, 20, 'steel', .0045, radial=True, at=move(0, 0, 0) @ Matrix.Diagonal((1.035, 1, 1.035, 1)))
    p.bolts(.1325, -.4375, 16, 'steel', .0045, radial=True)
    # Pitch motor's ports in the forward ring, raceway with its cable down the truss, aerial probe on the tip.
    for a in (0, math.pi):
        f = polar(a, .134, .80)
        p.lathe([(-.004, .028), (.004, .028, .001), (.002, .018), (-.012, .012), (-.012, 0)], 'titanium', 20, (False, True), f @ turn('X', math.pi / 2))
    for a in (k,):
        run = [(V((math.cos(a) * .1385, y, math.sin(a) * .1385)), V((math.cos(a), 0, math.sin(a)))) for y in (-.17, .1, .4, .69)]
        rail(p, run, .03, .014, 'graphite', chamfer=.005)
        o = V((math.cos(a), 0, math.sin(a)))
        p.harness([o * .146 + V((0, -.16, 0)), o * .15 + V((0, -.24, 0)), o * .143 + V((0, -.44, 0)), P(0, -.6) + o * .018, P(0, -1.3) + o * .018, P(0, -1.42) + o * .017], .0065, 'cable', .03, ends=('plug', 'plug'), clamps=.2, stand=tuple(-o))
    for a in angles(4, 0):
        f = polar(a, .1385, .33)
        p.box((0, 0, 0), (.05, .12, .001), 'tag', 0, f)
    return p


def flight_deck(ident='flight-deck', level=0):
    """What stands behind the panes of a large nose (src/skin-flightdeck.ts): no part, only drawn. The origin lies between the
    eyes of the two pilots, +Z forward, +Y up; the room's walls are made by the game from the skin."""
    p = Hero(ident, (2.7, 1.5, 2.6), None, level)
    p.cull = False
    p.soften[ident] = .7
    # Glare shield over the instrument panel; the panel with its five displays faces aft.
    p.prism([(-.92, .32), (-.56, .65), (0, .73), (.56, .65), (.92, .32), (.84, .26), (.55, .46), (0, .52), (-.55, .46), (-.84, .26)], .05, 'rubber', at=move(0, -.27, 0) @ turn('X', math.pi / 2))
    panel = move(0, -.47, .60) @ turn('Y', math.pi) @ turn('X', -.22)
    p.box((0, 0, -.04), (1.62, .38, .08), 'graphite', .012 if p.fine else 0, panel)
    for x, kind in ((-.62, 'flight'), (-.36, 'map'), (0, 'systems'), (.36, 'map'), (.62, 'flight')):
        display(p, panel @ move(x, .03, .006), .22, .25, kind)
    if p.fine:
        for i in range(24):
            p.box((-.74 + i * .064, .162, .006), (.026, .018, .014), 'interior' if i % 5 else 'yellow', .003, panel)
        # The mode panel on the shield's edge, its lit windows.
        p.box((0, -.30, .485), (.70, .07, .06), 'graphite', .008)
        for i in range(7):
            p.box((-.29 + i * .097, -.292, .452), (.055, .018, .003), 'screen' if i % 3 else 'lampAmber', 0)
    # Pedestal: levers, flap handle.
    p.box((0, -.73, .16), (.34, .30, .92), 'graphite', .02 if p.fine else 0)
    for i in range(4):
        x = -.075 + i * .05
        p.box((x, -.51, .20), (.014, .16, .024), 'aluminium', .003 if p.fine else 0, turn('X', 0))
        p.box((x, -.43, .20), (.036, .036, .05), 'anodBlack', .008 if p.fine else 0)
    # Side consoles, the racks of the bulkhead with a door between, an overhead panel, a dim lamp.
    for s in (-1, 1):
        p.box((s * .93, -.62, .02), (.20, .22, .80), 'graphite', .02 if p.fine else 0)
        p.box((s * .72, -.44, -1.24), (.48, .80, .22), 'interior', .01 if p.fine else 0)
        for i in range(4 if p.fine else 2):
            p.box((s * .72, -.13 - i * (.19 if p.fine else .38), -1.12), (.40, .15, .02), 'graphite', .006 if p.fine else 0)
            for j in range(5 if p.fine else 1):
                p.box((s * .72 - .16 + j * .08, -.11 - i * .19, -1.106), (.03, .018, .006), ('screen', 'lampAmber', 'screen')[(i + j) % 3], 0)
    p.box((0, -.30, -1.28), (.94, 1.06, .06), 'cabinLit', 0)
    with p.at(move(0, .225, -.30) @ turn('X', .12)):
        p.box((0, 0, 0), (.62, .05, .62), 'graphite', .01 if p.fine else 0)
        if p.fine:
            for i in range(9):
                for j in range(6):
                    p.box((-.26 + i * .065, -.03, -.24 + j * .095), (.018, .022, .018), 'lampAmber' if (i * 5 + j * 3) % 17 == 0 else 'interior', 0)
    p.box((0, .19, -.80), (.50, .02, .10), 'lampWhite', 0)
    for s in (-1, 1):
        with p.at(move(s * .56, 0, 0)):
            # Seat on its rail: pan, back, arm rests, head rest, sheepskin.
            p.box((0, -.66, .06), (.50, .10, .50), 'graphite', .03 if p.fine else 0)
            p.box((0, -.60, .06), (.44, .06, .46), 'canvas', .025 if p.fine else 0)
            back = move(0, -.60, -.17) @ turn('X', -.14)
            p.box((0, .30, -.05), (.50, .66, .09), 'graphite', .03 if p.fine else 0, back)
            p.box((0, .28, .005), (.42, .56, .06), 'canvas', .025 if p.fine else 0, back)
            p.box((0, .70, -.03), (.28, .17, .08), 'canvas', .03 if p.fine else 0, back)
            for t in (-1, 1):
                p.box((t * .28, -.38, .04), (.06, .05, .34), 'graphite', .015 if p.fine else 0)
            # One flies, both hands on the yoke; the other has a hand on the levers between them and looks across the panel.
            inner = -s
            flies = s < 0
            hands = {t: ((t * .265, -.42, .10), (t * .14, -.40, .36), (-t * .2, .1, 1), (-t * .1, -1, .1)) for t in (-1, 1)}
            if not flies:
                hands[inner] = ((inner * .300, -.435, .055), (inner * .455, -.435, .215), (inner * .45, .05, 1), (inner * .05, -1, .1), .7)
                hands[s] = ((s * .262, -.455, .06), (s * .125, -.485, .245), (-s * .35, -.05, 1), (0, -1, .1), .35)
            crew(p, (0, -.57, -.02), (0, -.155, -.035), (0, 0, 1), [hands[-1], hands[1]],
                 [((-.12, -.47, .40), (-.12, -.88, .52), (0, 0, 1)), ((.12, -.47, .40), (.12, -.88, .52), (0, 0, 1))], 'shirt', 'navy', (-s * .12, -.05, 1) if flies else (inner * .45, -.12, 1),
                 head=dict(skin='face' if s < 0 else 'faceDeep', wear='tie', shades=flies))
            # Yoke on its column.
            p.pipe([V((0, -.90, .52)), V((0, -.46, .42))], .022, 'anodBlack', 10, 0, ('outlet', 'outlet'))
            p.pipe([V((-.14, -.34, .38)), V((-.13, -.45, .40)), V((.13, -.45, .40)), V((.14, -.34, .38))], .016, 'anodBlack', 10, .04, ('in', 'in'))
            for t in (-1, 1):
                p.sphere((t * .14, -.335, .378), (.020, .024, .022), 'anodBlack', 12 if p.fine else 6, 8 if p.fine else 4)
    return p


def flight_deck_solo(ident='flight-deck-solo', level=0):
    """The same for a nose with room for one (src/skin-flightdeck.ts): a single pilot who leans back with the legs ahead, a small
    panel over the knees. The origin lies between the eyes, +Z forward, +Y up."""
    p = Hero(ident, (.7, 1.0, 1.5), None, level)
    p.cull = False
    p.soften[ident] = .7
    fine = p.fine
    p.prism([(-.25, .46), (-.19, .66), (0, .70), (.19, .66), (.25, .46), (.21, .42), (-.21, .42)], .022, 'rubber', at=move(0, -.115, 0) @ turn('X', math.pi / 2))
    panel = move(0, -.225, .515) @ turn('Y', math.pi) @ turn('X', -.16)
    p.box((0, 0, -.03), (.46, .19, .06), 'graphite', .01 if fine else 0, panel)
    for x, kind in ((-.135, 'systems'), (0, 'flight'), (.135, 'map')):
        display(p, panel @ move(x, .012, .003), .105, .115, kind)
    if fine:
        for i in range(11):
            p.box((-.19 + i * .038, -.078, .003), (.018, .013, .010), 'interior' if i % 4 else 'yellow', .002, panel)
    for s in (-1, 1):
        p.box((s * .285, -.50, .20), (.075, .16, .54), 'graphite', .012 if fine else 0)
        for i in range(5 if fine else 2):
            p.box((s * .285, -.418, .02 + i * (.085 if fine else .25)), (.035, .006, .030), ('screen', 'interior', 'lampAmber')[(i + (s > 0)) % 3], 0)
    # Seat: pan, back, head rest; the wall behind it.
    p.box((0, -.68, .06), (.42, .07, .42), 'graphite', .02 if fine else 0)
    p.box((0, -.625, .07), (.38, .05, .38), 'canvas', .02 if fine else 0)
    back = move(0, -.62, -.10) @ turn('X', -.28)
    p.box((0, .28, -.05), (.42, .62, .06), 'graphite', .02 if fine else 0, back)
    p.box((0, .27, .0), (.36, .54, .05), 'canvas', .02 if fine else 0, back)
    p.box((0, .655, -.02), (.22, .14, .07), 'canvas', .025 if fine else 0, back)
    crew(p, (0, -.535, .075), (0, -.150, -.050), (0, .15, 1),
         [((-.262, -.42, .13), (-.225, -.385, .365), (.1, .05, 1), (.2, -1, .1), .7), ((.262, -.42, .13), (.185, -.41, .345), (-.15, .05, 1), (-1, -.15, 0))],
         [((-.120, -.415, .50), (-.105, -.625, .80), (0, .45, 1)), ((.120, -.415, .50), (.105, -.625, .80), (0, .45, 1))], 'suit', 'accent', (0, -.05, 1),
         head=dict(skin='face', cap=None))
    # The stick at the right hand.
    p.taper([V((.205, -.50, .43)), V((.195, -.42, .425)), V((.190, -.335, .43))], [.014, .014, .017], 'anodBlack', 10 if fine else 5)
    return p


BUILDERS = {'flight-deck-solo': flight_deck_solo, 'flight-deck': flight_deck, 'cockpitFighter': fighter, 'capsule': capsule, 'capsuleEarly': capsule_early, 'capsuleWide': capsule_wide, 'heatShieldSmall': shield,
            'heatShield': lambda i, l: shield(i, l, 2, .28), 'heatShieldLarge': lambda i, l: shield(i, l, 2.5, .34), 'capsuleRing': capsule_ring, 'capsuleNose': nose_cover,
            'escapeTower': tower}
build_all(BUILDERS)
