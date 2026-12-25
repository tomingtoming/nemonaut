"""Jet engines of the hero family. Run with  blender --background --python assets-source/generate_hero_jets.py
  jet               short turbojet: open intake, metal aft body, 14-petal nozzle
  jetAfterburner    buried engine: flush front ring, heat-stained aft fuselage, 14 petals, flame holder inside
  jetLarge, transportJet   high-bypass nacelles (plain and serrated nozzles); the nodes Fan and PylonFairing are
                    the game's (turbofan-visuals.ts)
  pylonSwept, pylonSweptSmall  engine pylons for the two nacelles, thin and swept, flared into the wing
"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from nemonaut_hero import *

reset_scene()


def curve(points, steps):
    """Smooth curve through 2D points (monotone cubic along the first run of the kit's fair())."""
    rings = [[(a, b, 0)] for a, b in points]
    total = sum(math.dist(a[0], b[0]) for a, b in zip(rings, rings[1:]))
    return [(r[0][0], r[0][1]) for r in fair(rings, total / steps)]


def polar_point(a, r, y):
    return Vector((r * math.cos(a), y, r * math.sin(a)))


def seam(p, profile, y, width=.006, n=None):
    """A panel gap round a body of revolution: a dark line a hair proud of the skin."""
    if not p.fine:
        return
    s = Rev(profile)
    p.lathe([(y - width / 2, s.r(y - width / 2) + .001), (y + width / 2, s.r(y + width / 2) + .001)], 'seam', n or p.around, (False, False))


def seam_line(p, surface, uv, width=.006, m='seam', off=.0008):
    """A panel gap along points (u, v) of a surface."""
    if not p.fine:
        return
    pts, normals = [], []
    fine = [uv[0]]
    for a, b in zip(uv, uv[1:]):
        k = max(1, math.ceil((surface(*b) - surface(*a)).length / .06))
        fine += [(a[0] + (b[0] - a[0]) * i / k, a[1] + (b[1] - a[1]) * i / k) for i in range(1, k + 1)]
    for u, v in fine:
        q, n, _, _ = surface_frame(surface, u, v)
        pts.append(q)
        normals.append(n)
    left, right = [], []
    for i, (q, n) in enumerate(zip(pts, normals)):
        t = (pts[min(i + 1, len(pts) - 1)] - pts[max(i - 1, 0)]).normalized()
        side = t.cross(n).normalized() * width / 2
        left.append(q - side + n * off)
        right.append(q + side + n * off)
    k = len(pts)
    faces = [(i, i + 1, k + i + 1, k + i) for i in range(k - 1)]
    p.add(left + right, faces, m, flip=True)


def door(p, surface, u, v, w, h, corner=.03, latches=3, width=.006):
    """Flush access door: its gap as a rounded rectangle, and latches along the lower edge."""
    if not p.fine:
        return
    _, _, su, sv = surface_frame(surface, u, v)
    outline = rounded_rect(w, h, corner, 3)
    seam_line(p, surface, [(u + a / su, v + b / sv) for a, b in outline + [outline[0]]], width)
    for i in range(latches):
        p.pad(surface, u + ((i + .5) / latches - .5) * w * .8 / su, v - (h / 2 - .022) / sv, .03, .014, 'steel', .0014, .004, .0008, rings=1, k=1)


def frame_between(origin, y_dir, z_hint):
    y = Vector(y_dir).normalized()
    z = Vector(z_hint)
    z = (z - y * z.dot(y)).normalized()
    x = y.cross(z)
    return Matrix.Translation(origin) @ Matrix((tuple(x), tuple(y), tuple(z))).transposed().to_4x4()


# ---------------------------------------------------------------- petals
def petals(p, rings_, count=14, t=.012, heat=(.2, .7), inner=.42, coat='paleCeramic'):
    """Variable nozzle. `rings_` = [(y, r_outside)] from the hinge down to the exit. Master flaps with a spine and rounded
    tips; the seals between them, narrower, of another alloy and visibly lower; a unison ring at the hinge
    line whose links pull every master; inside, pale ceramic-coated flaps sooted along the flow."""
    y0, y1 = rings_[0][0], rings_[-1][0]
    half = math.pi / count
    outer = Rev(rings_)
    span = y0 - y1
    ramp = lambda v: heat[0] + (heat[1] - heat[0]) * min(1, max(0, (y0 - v.y) / span)) ** 1.3
    ys = [y0 - span * s_ for s_ in ((0, .06, .3, .55, .78, .93, .985, 1) if p.fine else (0, .5, .95, 1))]

    def flap(a, wide, lift, thick, material_, spine, reach=1.0):
        rings = []
        for i, y in enumerate(ys):
            y = y0 + (y - y0) * reach
            r = outer.r(y) + lift
            w = half * wide * (1 if i < len(ys) - 2 else .95 if i == len(ys) - 2 else .84)
            z = spine * (1 if 0 < i < len(ys) - 2 else .3)
            prof = [(-1, -thick), (-1, 0), (-.34, 0), (-.24, z), (.24, z), (.34, 0), (1, 0), (1, -thick)] if spine and p.fine else [(-1, -thick), (-1, 0), (0, spine), (1, 0), (1, -thick)]
            rings.append([polar_point(a + w * u, r + h, y) for u, h in prof])
        p.loft(rings, material_, (True, True))
    r0 = outer.r(y0)
    for a in angles(count, half):
        with p.tone(heat=ramp, soot=lambda v: .3 * max(0, (y1 + .1 * span - v.y) / (.1 * span))):
            flap(a, .8, 0, t, 'hot', t * .6)
        if p.fine:
            # Hinge lugs and the link to the unison ring.
            with p.at(polar(a, r0, y0)):
                p.box((0, .0, .005), (r0 * half * .42, .026, .018), 'steel', .002)
            top_, low_ = polar_point(a, r0 + .02, y0 + .045), polar_point(a, outer.r(y0 - .24 * span) - t * 3, y0 - .24 * span)
            p.tube(top_, low_, .0055, 'steel', 6, ('in', 'lug'))
        with p.tone(heat=lambda v: .3 * ramp(v)):
            flap(a + half, .34, -t * .75, t * .5, 'steel', t * .22 if p.fine else 0, .97)
    if p.fine:
        p.torus(r0 + .019, .0065, y0 + .045, 'steel', 72, 6)
        for a in angles(7):
            with p.at(polar(a, r0 + .01, y0 + .045)):
                p.box((0, 0, 0), (.03, .02, .03), 'cast', .002)
    # Inside: a light coat, sooted; a gap line between the flaps.
    streak = lambda v: inner * (.7 + .5 * abs(math.sin(math.atan2(v.z, v.x) * count / 2))) * (.6 + .6 * min(1, max(0, (y0 - v.y) / span)))
    with p.tone(soot=streak):
        ins = [(y1 + .004, outer.r(y1) - t * 1.1), (y0 - .55 * span, outer.r(y0 - .55 * span) - t * 2.6), (y0 - .1 * span, outer.r(y0 - .1 * span) - t * 3.6), (y0, r0 - t * 4)]
        if p.fine:
            for a in angles(count, half):
                rows = [[polar_point(a + u * half * .955, r - (.004 if abs(u) < .5 else 0), y) for u in (-1, -.4, .4, 1)] for y, r in ins]
                for ra, rb in zip(rows, rows[1:]):
                    p.add(ra + rb, [(i, 4 + i, 5 + i, 1 + i) for i in range(3)], coat, flip=True)
        p.lathe([(y, r + .004) for y, r in ins][::-1], 'interior' if p.fine else coat, p.seg(56), (False, False))
        p.lathe([(y1 + .002, outer.r(y1) - t * 1.4), (y1 + .002, outer.r(y1) - t)], 'hot', count * 2, (False, False))


def burner(p, y, r, rings=2, spokes=14):
    """What one sees up the pipe: flame-holder gutters on their spokes with fuel spray bars before them, the last turbine
    stage, the exhaust cone on its struts, a coated liner."""
    if p.fine:
        with p.tone(heat=.5, soot=.12):
            for i in range(rings):
                q = r * (i + 1.2) / (rings + .75)
                p.lathe([(y - .02, q - .021), (y + .022, q - .004), (y + .022, q + .004), (y - .02, q + .021), (y - .014, q + .019), (y + .012, q), (y - .014, q - .019), (y - .02, q - .021)], 'hot', p.seg(56))
            for a in angles(spokes):
                # Radial gutters from the cone's ring to a foot on the liner.
                f = polar(a, 0, y + .03)
                rows = [[V_ + Vector((0, 0, z)) for V_ in (Vector((-w, -.016, 0)), Vector((0, .012, 0)), Vector((w, -.016, 0)), Vector((w * .7, -.016, 0)), Vector((0, .004, 0)), Vector((-w * .7, -.016, 0)))] for z, w in ((r * .2, .008), (r * .6, .011), (r * 1.015, .014))]
                p.loft([[f @ q for q in row] for row in rows], 'hot')
                p.box((0, 0, r - .003), (.05, .05, .012), 'steel', .003, f)
                for dx in (-.017, .017):
                    p.bolt(f @ move(dx, 0, r - .009) @ turn('X', -math.pi / 2), .0045)
        for a in angles(spokes, math.pi / spokes):
            p.tube(polar_point(a, r * .45, y + .065), polar_point(a, r * 1.02, y + .065), .0045, 'steel', 5, ('outlet', 'in'))
    with p.tone(heat=.35, soot=.15):
        # Struts of the cone, then the last row of turbine blades.
        for a in angles(7, .2):
            with p.at(polar(a, r * .62, y + .12)):
                p.lathe([(-r * .4, .02), (-r * .34, .013), (r * .34, .013), (r * .4, .02)], 'hot', 10 if p.fine else 6, (False, False), turn('X', math.pi / 2) @ Matrix.Diagonal((.55, 1, 2.0, 1)))
        fan_blades(p, 38 if p.fine else 18, y + .2, r * .34, r * .985, (.05, .06), (-52, -38), 'steel', 'steel', stations=3, thick=.1)
        p.lathe([(y - .1, 0), (y - .088, r * .07), (y - .03, r * .17), (y + .06, r * .25), (y + .15, r * .31), (y + .24, r * .34)], 'hot', p.seg(36), (False, False))
        p.lathe([(y + .075, r * .275), (y + .07, r * .29, .002), (y + .09, r * .3)], 'steel', p.seg(36), (False, False))
    p.lathe([(y + .25, 0), (y + .25, r + .004)], 'void', p.seg(56), (False, False))
    with p.tone(soot=.3):
        p.lathe([(y - .09, r + .004), (y + .1, r + .004), (y + .25, r + .004)][::-1], 'paleCeramic', p.seg(56), (False, False))


def struts(p, count, y, hub, wall, chord=.09, thick=.02, phase=0.0, m='aluminium'):
    """Inlet struts: aerofoil sections with a round nose, flared into hub and wall."""
    sec = aerofoil(5 if p.fine else 3, .1)
    for a in angles(count, phase):
        rings = []
        for s_, w in ((-.05, 2.6), (.03, 1.5), (.09, 1.05), (.5, 1), (.91, 1.05), (.97, 1.5), (1.04, 2.6)) if p.fine else ((-.03, 1), (1.03, 1)):
            r = hub + (wall - hub) * s_
            rings.append([polar_point(a, r, y + (.5 - c) * chord * (1 + .18 * (w - 1))) + polar_point(a + math.pi / 2, z * 2 * thick * .5 * w, 0) for c, z in sec])
        p.loft(rings, m)


def naca(p, surface, u, v, w, h):
    """Flush inlet: a ramp that sinks from its point into the dark under a thin raised lip (drawn, not cut: the skin is
    closed), its opening towards -v."""
    if not p.fine:
        return
    _, _, su, sv = surface_frame(surface, u, v)

    def at(x, y, lift=.0012):
        q, n, _, _ = surface_frame(surface, u + x / su, v + y / sv)
        return q + n * lift
    rows = [(1, .16), (.8, .2), (.55, .32), (.3, .55), (.1, .85), (0, 1)]
    left, right = [at(-w / 2 * k, -h / 2 + h * t) for t, k in rows], [at(w / 2 * k, -h / 2 + h * t) for t, k in rows]
    top_, low_ = left[0], left[-1]
    long_ = (top_ - low_).length
    with p.tone(soot=lambda q: min(1, .15 + 1.0 * (q - (left[0] + right[0]) / 2).length / long_)):
        n = len(rows)
        p.add(left + right, [(i, i + 1, n + i + 1, n + i) for i in range(n - 1)], 'white')
    lip = [at(-w / 2 * k, -h / 2 + h * t, .001) for t, k in ((.12, .84), (.02, 1.0), (-.03, .9), (-.05, .5), (-.055, 0))]
    lip += [at(w / 2 * k, -h / 2 + h * t, .001) for t, k in ((-.05, .5), (-.03, .9), (.02, 1.0), (.12, .84))]
    nrm = [surface_frame(surface, u, v)[1]] * len(lip)
    p.strip(lip, .008, .006, 'cowl', nrm)


def fan_blades(p, count, y, hub, tip, chord, pitch, m='titanium', edge='steel', node=None, sweep=.0, thick=.05, stations=6, bow=.0):
    """Twisted, cambered blades: `chord` and `pitch` are (hub, tip) values, `sweep` pushes the tip aft."""
    stations = stations if p.fine else 2
    base = aerofoil(5 if p.fine else 2, .12)
    for a in angles(count):
        rings = []
        for i in range(stations):
            s = i / (stations - 1)
            r = hub + (tip - hub) * s
            c = chord[0] + (chord[1] - chord[0]) * s ** .8
            q = math.radians(pitch[0] + (pitch[1] - pitch[0]) * s ** .75)
            t = thick * c * (1.5 - .9 * s)
            y_off = -sweep * (max(0, s - .35) / .65) ** 2 + sweep * .35 * math.sin(math.pi * min(1, s / .6))
            ring = []
            for u, w in base:
                camber = .09 * (1 - (2 * u - 1) ** 2) * c * (1 - .5 * s)
                along_, normal = (.5 - u) * c, w * t + camber
                y_ = y + y_off + along_ * math.sin(q) + normal * math.cos(q)
                s_ = along_ * math.cos(q) - normal * math.sin(q)
                ring.append((r * math.cos(a + s_ / r), y_, r * math.sin(a + s_ / r)))
            rings.append(ring)
        n = len(base)
        lead = {n // 2 - 1, n // 2}
        with (p.node(node) if node else contextlib.nullcontext()):
            p.loft(rings, m, mats=(lambda j, i: edge if i in lead else m) if p.fine else None)


def spinner(p, y0, r0, y1, node=None, swirl=True, m='anodBlack'):
    """Cone of the fan with the white spiral that warns of a turning engine."""
    L = y1 - y0
    prof = [(y0, r0), (y0 + L * .18, r0 * .97), (y0 + L * .5, r0 * .7), (y0 + L * .8, r0 * .34), (y0 + L * .95, r0 * .13), (y1, 0)]
    with (p.node(node) if node else contextlib.nullcontext()):
        p.lathe(prof, m, p.seg(48), (False, False))
        if swirl and p.fine:
            s = Rev(prof)
            left, right = [], []
            for i in range(70):
                u = i / 69
                a = 1.0 + 5.6 * u
                y = y0 + L * (.12 + .8 * u)
                w = r0 * (.13 * min(1, 5 * u, 4 * (1 - u)) * (1 - .6 * u) + .004)
                for store, dy in ((left, -w), (right, w)):
                    r = s.r(y + dy)
                    store.append(polar_point(a, r + .003, y + dy))
            k = len(left)
            p.add(left + right, [(i, i + 1, k + i + 1, k + i) for i in range(k - 1)], 'white', flip=False)
            p.add(left + right, [(i, i + 1, k + i + 1, k + i) for i in range(k - 1)], 'white', flip=True)


# ---------------------------------------------------------------- the short turbojet
def jet(ident='jet', level=0):
    p = Hero(ident, (1.25, 1.2, 1.25), None, level)
    n = p.around = 72 if p.fine else 28
    skin = curve([(-.16, .558), (-.05, .582), (.1, .606), (.32, .622), (.44, .6245), (.52, .62)], 9)
    p.lathe(skin, 'cowl', n, (False, False))
    # Bare lip, round enough to breathe standing still; the duct to the compressor.
    p.lathe([(.52, .62), (.555, .6235), (.575, .625), (.588, .6235), (.597, .615), (.6, .603), (.596, .588), (.585, .574), (.56, .561), (.52, .552)], 'steel', n, (False, False))
    p.lathe([(.52, .552), (.42, .546), (.33, .548), (.17, .55)], 'interior', n, (False, False))
    p.lathe([(.18, .55), (.18, 0)], 'void', p.seg(40), (False, False))
    fan_blades(p, 26 if p.fine else 20, .28, .165, .543, (.085, .1), (62, 30), 'compressor', 'steel', stations=5, thick=.06)
    p.lathe([(.23, .168), (.34, .15)], 'anodBlack', p.seg(36), (False, False))
    p.soften[ident] = .8
    struts(p, 5, .4, .12, .546, .1, .022, .3)
    p.lathe([(.33, .125), (.45, .125), (.48, .1), (.5, .05), (.505, 0)], 'aluminium', p.seg(36), (False, False))
    seam(p, skin, .52, .006)
    seam(p, skin, .2)
    barrel = Rev(skin)
    for a in (math.pi / 2, -math.pi / 2):
        door(p, barrel, a, .04, .34, .24)
    if p.fine:
        for a in (0, math.pi):
            seam_line(p, barrel, [(a, y) for y in (-.15, -.05, .05, .15, .25, .35, .45, .515)])
        # A flush scoop and an oil-vent mast.
        for a in (math.radians(38), math.radians(142)):
            naca(p, barrel, a, .3, .055, .12)
    # Aft body in bare titanium panels, tinted by the pipe inside, with its row of fasteners.
    stain = lambda v: max(0, min(.62, (-.13 - v.y) / .22 * .6))
    with p.tone(heat=stain):
        aft = curve([(-.355, .487), (-.27, .522), (-.17, .5555)], 5)
        p.lathe(aft, 'titanium', n, (False, False))
        p.lathe([(-.162, .5575), (-.17, .5555)][::-1], 'interior', n, (False, False))
        s = Rev(aft)
        if p.fine:
            for a in angles(8, math.pi / 8):
                seam_line(p, s, [(a, y) for y in (-.35, -.3, -.25, -.2, -.172)], .004)
            p.bolts(s.r(-.185), -.185, 48, 'steel', .0045, radial=True)
        p.lathe([(-.372, .455), (-.372, .492, .003), (-.352, .495, .003), (-.352, .48)], 'steel', n, (False, False))
    petals(p, [(-.365, .474), (-.47, .435), (-.6, .36)], t=.011)
    burner(p, -.33, .43, 2)
    return p


# ---------------------------------------------------------------- the buried afterburning engine
def jet_afterburner(ident='jetAfterburner', level=0):
    p = Hero(ident, (1.25, 2.4, 1.25), None, level)
    n = p.around = 80 if p.fine else 32
    R = .625
    skin = curve([(.02, .598), (.2, .616), (.42, .6243), (.6, .6248), (.9, .6248), (1.197, .6248)], 12)
    p.lathe(skin + [(1.2, .622)], 'cowl', n, (False, False))
    body = Rev(skin)
    # The front: compressor face behind a flush ring, seen while the part stands alone.
    p.lathe([(1.2, .622), (1.2, .598), (1.197, .586), (1.188, .575), (1.17, .567), (1.14, .563)], 'steel', n, (False, False))
    p.lathe([(1.14, .563), (1.05, .561), (.96, .56)], 'liner', n, (False, False))
    p.soften[ident] = .7
    struts(p, 12, 1.115, .15, .562, .06, .012)
    p.lathe([(1.06, .19), (1.09, .17), (1.14, .16), (1.17, .11), (1.186, .05), (1.19, 0)], 'aluminium', p.seg(36), (False, False))
    p.lathe([(.98, .56), (.98, 0)], 'void', p.seg(40), (False, False))
    fan_blades(p, 28 if p.fine else 20, 1.02, .19, .555, (.085, .1), (62, 32), 'compressor', 'steel', stations=4, thick=.06)
    if p.fine:
        for y in (.62, .3):
            seam(p, skin, y)
        for a in angles(4, math.pi / 4):
            seam_line(p, body, [(a, y) for y in (.03, .15, .3, .45, .62, .8, 1.0, 1.195)])
        for a in (math.pi / 2, -math.pi / 2):
            door(p, body, a, .82, .4, .3, latches=4)
            door(p, body, a + .55, .46, .22, .2, latches=2)
        for a in (math.radians(20), math.radians(160), math.radians(200), math.radians(340)):
            naca(p, body, a, .44, .06, .13)
    # Hot section: titanium shingles in three rows, stained in streaks towards the nozzle.
    def stain(v):
        a = math.atan2(v.z, v.x)
        streak = .5 + .5 * math.sin(a * 11) * math.sin(a * 5 + 1.3)
        return max(0, min(.78, (.06 - v.y) / .5 * (.55 + .3 * streak)))
    aft = curve([(-.52, .497), (-.4, .533), (-.22, .57), (-.06, .59), (.02, .598)], 10)
    s = Rev(aft)
    with p.tone(heat=stain):
        rows = [(-.17, .02), (-.35, -.175), (-.52, -.355)]
        for i, (a_, b_) in enumerate(rows):
            m = [q for q in aft if a_ < q[0] < b_]
            p.lathe([(a_, s.r(a_)), *m, (b_, s.r(b_) - (.004 if i else 0))], 'titanium', n, (False, False))
            if p.fine:
                p.lathe([(a_, s.r(a_) - .004), (a_, s.r(a_))], 'titanium', n, (False, False))
                for a in angles(14, (i % 2) * math.pi / 14):
                    seam_line(p, s, [(a, a_ + (b_ - a_) * u) for u in (0, .33, .66, 1)], .004)
                p.bolts(s.r(b_ - .014) - .001, b_ - .014, 56, 'steel', .0042, radial=True)
        # Actuation ring, its fourteen rams between the shingles and the petals.
        p.lathe([(-.548, .45), (-.548, .497, .004), (-.52, .5, .004), (-.52, .47)] if p.fine else [(-.565, .45), (-.565, .497), (-.505, .503), (-.505, .47)], 'steel' if p.fine else 'titanium', n, (False, False))
    petals(p, [(-.545, .482), (-.72, .47), (-.95, .425), (-1.2, .375)], t=.013, heat=(.22, .74), inner=.3, coat='pyrolytic')
    # The liner with its screech holes, flame holders deep inside.
    with p.tone(soot=lambda v: .62 + .2 * max(0, (-.3 - v.y) / .25)):
        p.lathe([(-.55, .435), (-.42, .438), (-.3, .44), (-.12, .44), (.05, .44)][::-1], 'niobium', p.seg(56), (False, False))
        if p.fine:
            for j, y in enumerate((-.5, -.44, -.38)):
                for a in angles(28, (j % 2) * math.pi / 28):
                    p.lathe([(0, .009), (.0008, .009)], 'void', 6, (False, True), polar(a, .4365, y) @ turn('X', -math.pi / 2), flat=True)
    burner(p, -.12, .437, 3, 16)
    return p


# ---------------------------------------------------------------- high-bypass nacelles
def turbofan(ident, level, size, blades, f, chevrons):
    """Stations (s, r): s the share of the length aft of the lip, r the share of the nacelle's radius (as the
    model it replaces: lip at 0, plug's tip at 1, widest at r = 1). `f`: end of the fan cowl."""
    D, L = size[0], size[1]
    R = D / 2
    p = Hero(ident, size, None, level)
    n = p.around = (144 if chevrons else 88) if p.fine else 32
    p.soften['Fan'] = .35
    pts = lambda st: [(L / 2 - s * L, r * R) for s, r in st]
    Y = lambda s: L / 2 - s * L
    outer = curve(pts([(f, .885), (f - .07, .921), (f - .15, .954), (.4, .976), (.31, .9945), (.25, 1.0), (.19, .9965), (.131, .985), (.09, .97), (.05, .948)]), 18 if p.fine else 6)
    skin = Rev(outer)

    def trailing(y_from, prof_out, prof_in, count, depth, m_out, m_in, edge):
        """A nozzle's edge, serrated where `count` > 0: rounded teeth that bend in a little, outer and inner skin
        closing in a rim of thickness `edge`."""
        rows, k = 5 if p.fine else 1, n
        y_end = prof_out.profile[0][0]
        loops = {}
        for surf, m, inside in ((prof_out, m_out, False), (prof_in, m_in, True)):
            verts, faces = [], []
            for j in range(rows + 1):
                u = j / rows
                for i in range(k):
                    a = TAU * i / k
                    tooth = 0.0
                    if count:
                        w = (i * count / k) % 1
                        x = abs(2 * w - 1)
                        tooth = 1 - x ** 1.6  # 1 at the tooth's tip, 0 in the notch
                    y = y_from + (y_end - y_from) * u + depth * (1 - tooth) * u ** 2
                    ro = prof_out.r(max(y, y_end)) - (.35 * edge * tooth * u ** 3 if count else 0)
                    if inside:
                        r_ = prof_in.r(max(y, y_end))
                        r_ = r_ + (ro - edge - r_) * u ** 2
                    else:
                        r_ = ro
                    verts.append((r_ * math.cos(a), y, r_ * math.sin(a)))
            for j in range(rows):
                for i in range(k):
                    a, b = j * k + i, j * k + (i + 1) % k
                    faces.append((a, b, b + k, a + k))
            p.add(verts, faces, m, flip=inside)
            loops[inside] = verts[rows * k:]
        p.add(loops[False] + loops[True], [(i, (i + 1) % k, k + (i + 1) % k, k + i) for i in range(k)], m_out)
    depth = .017 * L if chevrons else 0
    y_t = Y(f) + .055 * L
    p.lathe([(y_t, skin.r(y_t)), *[q for q in outer if q[0] > y_t]], 'cowl', n, (False, False))
    duct = Rev(pts([(f, .8835), (f - .08, .868), (.4, .858), (.3, .856)]))
    # (Dark inside: the far teeth, seen through between the near ones, would read as scraps of white.)
    trailing(y_t, skin, duct, 18 if chevrons else 0, depth, 'cowl', 'graphite', .016 * R)
    p.lathe([(y_t, duct.r(y_t)), *[q for q in duct.profile if q[0] > y_t]][::-1], 'liner', n, (False, False))
    p.soften[ident] = .75
    if p.fine:
        # Splitlines of the duct's acoustic panels.
        for s_ in (.44, .52):
            p.lathe([(Y(s_) + .004, duct.r(Y(s_)) - .001), (Y(s_) - .004, duct.r(Y(s_)) - .001)], 'seam', n, (False, False))
    # Joints: inlet cowl, fan cowl, reverser sleeve; the doors' split at the keel and the hinge line on top.
    for s_ in (.131, .395):
        seam(p, outer, Y(s_), .007)
    if p.fine:
        for a in (-math.pi / 2, math.pi / 2):
            seam_line(p, skin, [(a, Y(s_)) for s_ in (.134, .18, .23, .28, .33, .392)], .007, off=.0004)
        for s_ in (.16, .19, .33, .365):
            p.pad(skin, -math.pi / 2, Y(s_), .05 * R, .11 * R, 'steel', .003, .012, .0006, rings=1, k=1)
        # Fasteners of the lip, flush inlets for the bay.
        for a in angles(48, .03):
            p.bolt(polar(a, skin.r(Y(.062)) - .0008, Y(.062)) @ turn('X', math.pi / 2) @ Matrix.Scale(.6, 4), .006, 'fastener')
        naca(p, skin, math.radians(18), Y(.24), .1 * R, .2 * R)
        naca(p, skin, math.radians(162), Y(.24), .1 * R, .2 * R)
        for a, s_ in ((-2.25, .46), (-.9, .46)):
            for j in range(4):
                seam_line(p, skin, [(a + .1 * (u - .5), Y(s_ + .012 * j)) for u in (0, 1)], .012, 'interior')
        door(p, skin, -math.pi / 2 + .62, Y(.27), .3 * R, .34 * R, .05 * R, 3, .006)
        door(p, skin, -math.pi / 2 - .75, Y(.3), .2 * R, .2 * R, .03 * R, 2, .006)
        door(p, skin, math.pi + .3, Y(.22), .17 * R, .12 * R, .02 * R, 2, .006)
        # Strake on the inboard shoulder, drain mast at the keel, a pair of flush vents on the sleeve.
        for a in (math.radians(48), math.radians(132)):
            # Drawn from the skin outwards: a thin, round-nosed plate whose edge sweeps back.
            t = Vector((-math.sin(a), 0, math.cos(a)))
            rings = []
            for h in (-.012, .0, .02, .06, .1, .112):
                fore, back, half = .155 + 1.15 * max(0, h) ** .9, .3, (.007 - .035 * max(0, h)) * R
                outline = []
                for c, w in ((0, 0), (.06, .7), (.2, 1), (.8, 1), (1, .3), (1, -.3), (.8, -1), (.2, -1), (.06, -.7)):
                    q, nrm, _, _ = surface_frame(skin, a, Y(fore + (back - fore) * c))
                    outline.append(q + nrm * h * R + t * w * half)
                rings.append(outline)
            with p.node('Strake'):  # its shade would show as dots between the cowl's few vertices
                p.apart.add('Strake')
                p.loft(rings, 'cowl')
        with p.at(polar(-math.pi / 2, skin.r(Y(.53)), Y(.53)) @ Matrix.Diagonal((1, 1, .52 * R, 1))):
            p.prism([(-.016, -.09), (.0, -.11), (.016, -.09), (.012, .08), (-.012, .08)], .13, 'cowl', at=move(0, 0, .055), taper=.62)
            for x in (-.004, .004):
                p.tube((x, -.05, .1), (x, -.065, .135), .0035, 'steel', 6, ('in', 'outlet'))
        for a in (math.radians(20), math.radians(160)):
            p.panel(skin, a, Y(.46), .1 * R, .14 * R, [(0, .0005, 'cowl'), (.01, -.012, 'cowl')], (-.016, 'void'), corner=.04 * R)
    # The lip, polished, and the inlet: liner in perforated panels with their joints, abradable strip, fan case.
    lip = curve(pts([(.05, .948), (.022, .926), (.006, .9), (0, .872), (.004, .845), (.016, .828), (.04, .818)]), 12 if p.fine else 4)
    p.lathe(lip, 'steel', n, (False, False))
    seam(p, outer, Y(.0505), .006)
    liner = pts([(.04, .818), (.07, .8115), (.1, .808), (.16, .81), (.215, .816)] if p.fine else [(.04, .818), (.1, .808), (.215, .816)])
    p.lathe(liner, 'aluminium', n, (False, False))
    if p.fine:
        ls = Rev(liner)
        for a in angles(3, .4):
            pts_ = [polar_point(a, ls.r(Y(s_)) - .001, Y(s_)) for s_ in (.042, .07, .1, .13, .16, .19)]
            p.strip(pts_, .008, .0005, 'interior', [(-math.cos(a), 0, -math.sin(a))] * 6, taper=False)
        p.lathe(pts([(.106, .8068), (.109, .8068)]), 'interior', n, (False, False))
    p.lathe(pts([(.215, .816), (.215, .819), (.27, .822), (.3, .856)] if p.fine else [(.215, .816), (.27, .822), (.3, .856)]), 'interior', n, (False, False))
    # Behind the fan: splitter, outlet guide vanes, the core's dark intake.
    p.lathe(pts([(.32, .66), (.3, .645), (.292, .63), (.3, .618), (.33, .61)]), 'steel', p.seg(72), (False, False))
    p.lathe(pts([(.33, .61), (.33, .3)]), 'void', p.seg(48), (False, False))
    # (Pale as the duct: dark ones stood as torn scraps in the nozzle's mouth.)
    struts(p, 38 if p.fine else 12, Y(.35), .645 * R, .858 * R, .075 * L, .016 * R, .05, 'liner')
    # Fan.
    hub, tip = .31 * R, .806 * R
    fan_blades(p, blades, Y(.205), hub, tip, (.3 * R, .42 * R), (62, 28), 'compressor', 'chrome', 'Fan', .085 * R, .05, 8 if p.fine else 4)
    spinner(p, Y(.27), .345 * R, Y(.07), 'Fan')
    # Core: cowl in bare metal, browned and blued towards its nozzle, vents, its own (serrated) lip.
    ce = .84
    core = curve(pts([(ce, .53), (.8, .558), (.76, .585), (.68, .625), (f - .04, .65), (.3, .655)]), 12 if p.fine else 5)
    cs = Rev(core)
    warm = lambda v: min(.72, .06 + .66 * max(0, (Y(f) - v.y) / (Y(f) - Y(ce))) ** 1.3)
    with p.tone(heat=warm, soot=lambda v: .25 * max(0, (Y(ce - .03) - v.y) / (.03 * L))):
        y_c = Y(ce) + .05 * L
        p.lathe([(y_c, cs.r(y_c)), *[q for q in core if q[0] > y_c]], 'nickel', p.seg(96) if not chevrons else n, (False, False))
        core_in = Rev(pts([(ce, .528), (ce - .06, .5), (ce - .12, .49)]))
        trailing(y_c, cs, core_in, 16 if chevrons else 0, .016 * L if chevrons else 0, 'nickel', 'hot', .012 * R)
        if p.fine:
            for s_ in (.7,):
                seam(p, core, Y(s_), .006, p.seg(96) if not chevrons else n)
            for a in angles(6, .3):
                seam_line(p, cs, [(a, Y(s_)) for s_ in (.705, .74, .775, .785)], .005)
            for a in angles(12, .1):
                p.panel(cs, a, Y(f + .03), .05 * R, .07 * R, [(0, .001, 'nickel'), (.004, -.006, 'nickel')], (-.008, 'void'), corner=.02 * R, rings=1, k=2)
    with p.tone(heat=.6, soot=.7):
        p.lathe([(y_c, core_in.r(y_c)), *[q for q in core_in.profile if q[0] > y_c]][::-1], 'hot', p.seg(72), (False, False))
        p.lathe(pts([(ce - .1, .5), (ce - .1, .2)]), 'void', p.seg(48), (False, False), flip=True)
        for a in angles(12 if p.fine else 6):
            with p.at(polar(a, .4 * R, Y(ce - .07))):
                p.box((0, 0, 0), (.014 * R, .035 * L, .22 * R), 'hot', .003 if p.fine else 0)
    with p.tone(heat=lambda v: min(.85, .45 + .5 * max(0, (v.y + L / 2) / (.2 * L))), soot=.18):
        p.lathe(curve(pts([(1.0, 0), (.99, .035), (.95, .11), (.9, .2), (ce, .29), (ce - .05, .335), (ce - .1, .345)]), 11 if p.fine else 6), 'hot', p.seg(56), (False, False))
        seam(p, pts([(1.0, 0), (.95, .11), (.9, .2), (ce, .29)]), Y(.93), .005, p.seg(56))
    aft_fairing(p, L, R, f, ce, skin, cs)
    return p


# The foot of a pylon over a nacelle, in shares of the nacelle's length and radius: where it begins, how long it
# is, its half thickness. The nacelle's saddle (node PylonFairing) and the pylons are drawn from the same numbers.
FOOT_LEAD, FOOT_CHORD, FOOT_HALF = .24, .48, .165


def foil(c):
    """Relative half thickness (peak 1) of a symmetric section at chord fraction c."""
    c = min(1, max(0, c))
    if c > .99:
        return .02
    return (.2969 * math.sqrt(c) - .126 * c - .3516 * c * c + .2843 * c ** 3 - .1036 * c ** 4) / .1


def aft_fairing(p, L, R, f, ce, skin, core):
    """Node PylonFairing, along +Z: a saddle that carries the pylon's foot (which touches the nacelle at its full
    radius) down into the cowl, then a slender, heat-shielded tail on the core cowl."""
    Y = lambda s: L / 2 - s * L
    marks = [.241, .25, .27, .3, .35, .41, .48, f - .012, f + .012, .7, .77, ce, ce + .05, .893]
    rings, shield = [], []
    for s in marks:
        # Behind the pylon's trailing edge the saddle keeps a thickness of its own and tapers out.
        w = max(FOOT_HALF * R * foil((s - FOOT_LEAD) / FOOT_CHORD), .05 * R * min(1, (.9 - s) / .15) if s > .45 else 0) + .005
        if s < f:
            zb = math.sqrt(max(0, skin.r(Y(s)) ** 2 - w * w)) - .012
            zt = R
        else:
            zb = core.r(Y(s)) - .03 * R if s <= ce else (.5 + (s - ce) * .9) * R
            zt = (1 if s < .69 else 1 - .4 * ((s - .69) / (.893 - .69)) ** 1.35) * R
        # Square under the pylon's foot, just inside it; rounded where the tail lies free.
        free = s > FOOT_LEAD + FOOT_CHORD - .01
        if not free:
            w = max(.004, w - .007)
        c = min(w * .5, .45 * (zt - zb)) if free else .0005
        rings.append([(-w, Y(s), zb), (w, Y(s), zb), (w, Y(s), zb + (zt - zb) * .5), (w, Y(s), zt - c), (w * .7, Y(s), zt - c * .3), (0, Y(s), zt), (-w * .7, Y(s), zt - c * .3), (-w, Y(s), zt - c),
                      (-w, Y(s), zb + (zt - zb) * .5)])
        if s > f:
            w += .003
            shield.append([(-w, Y(s) + .001, zb - .002), (w, Y(s) + .001, zb - .002), (w, Y(s) + .001, zb + (zt - zb) * .4), (-w, Y(s) + .001, zb + (zt - zb) * .4)])
    with p.node('PylonFairing'):
        p.loft(fair(rings[:8], .05 * L) + rings[8:] if p.fine else rings[::2] + [rings[-1]], 'cowl')
        with p.tone(heat=lambda v: .12 + .4 * min(1, max(0, (Y(f) - v.y) / (.2 * L)))):
            p.loft(shield, 'nickel')


# ---------------------------------------------------------------- pylons
def pylon(ident, level, size, top, foot, t=.45):
    """Swept engine pylon: Y fore and aft, +Z the wing's side, -Z the engine's. `top` and `foot` = (leading,
    trailing edge) at either end. Thin in between, flared into the wing; steel heat shield low at the back."""
    W, L, H = size
    p = Hero(ident, size, None, level)

    def at(c, z, sx):
        s = (z + H / 2) / H
        # Straight edges and flat sides, as deep below as above; the upper third flares into the wing.
        lead = foot[0] + (top[0] - foot[0]) * s
        trail = foot[1] + (top[1] - foot[1]) * s
        up = max(0, (s - .62) / .38) ** 2.2
        half = t * W * (1 - .06 * s)
        half += (W / 2 - half) * up
        # A box with a round nose and a drawn-out tail, not an aerofoil.
        return (sx * half * min(1, 1.55 * foil(c)), lead - c * (lead - trail), z)
    count, ribs = (15, 13) if p.fine else (7, 6)
    chords = [(1 - math.cos(math.pi * i / count)) / 2 for i in range(count + 1)]
    chords[min(range(count + 1), key=lambda i: abs(chords[i] - .3))] = .3
    rings = []
    for j in range(ribs):
        s = j / (ribs - 1)
        z = -H / 2 + H * (1 - (1 - s) ** 1.25)
        rings.append([at(c, z, 1) for c in chords] + [at(c, z, -1) for c in chords[::-1][:-1]])
    p.loft(rings, 'cowl')
    if p.fine:
        for sx in (-1, 1):
            f = Sheet(lambda c, z, sx=sx: at(min(.99, max(.01, c)), z, sx), -sx)
            zs = [H * v for v in (-.49, -.3, -.1, .1, .28)]
            for c in (.1, .7):
                seam_line(p, f, [(c, z) for z in zs])
            seam_line(p, f, [(c, .3 * H) for c in (.03, .1, .25, .4, .55, .7, .85, .97)])
            for c, w in ((.24, .3), (.42, .34)):
                door(p, f, c, -.04 * H, w * L / 4.85, .42 * H, .05, 0)
            # Interface plate at the foot, its two rows of fasteners, the fasteners of the front spar.
            seam_line(p, f, [(c, -.4 * H) for c in (.04, .12, .25, .4, .55, .7, .85, .96)])
            for i in range(26):
                for z in (-.455 * H, -.36 * H):
                    q, nrm, _, _ = surface_frame(f, .05 + .9 * i / 25, z)
                    p.bolt(along(nrm, q - nrm * .0012), .006)
    return p


def intake_face(ident='intake-face', level=0):
    """What stands at the end of an air duct (src/intake-faces.ts, level 0 only; no part of its own): the first stage of a
    compressor, tip radius 1, looking along +Y. `Wall` is the duct's end plate: its rim, radius 2, is moved to the duct's
    section, its inner edge is the round casing."""
    p = Hero(ident, (4, .8, 4), None, level)
    p.apart |= {'Wall'}
    p.dim.update({ident: .5, 'Wall': .35})  # deep in a duct
    p.lathe([(.16, 1.03), (.20, 1.0, .01), (.02, 1.0), (-.25, .99)][::-1], 'aluminium', 56, (False, False), flip=True)
    p.lathe([(-.25, 1.0), (-.25, 0)], 'void', 32, (False, True))
    # Inlet guide struts carry the nose bearing.
    for a in angles(6, .3):
        p.loft([[polar_point(a + (w * .035) / r, r, .12 - .16 * (u - .5)) for u, w in aerofoil(5, .1)] for r in (.30, .65, 1.0)], 'gloss')
    fan_blades(p, 21, -.08, .32, .985, (.22, .30), (58, 30), 'compressor', 'chrome', None, .03, .06, 4)
    spinner(p, -.02, .345, .42, None)
    with p.node('Wall'):
        with p.tone(soot=.1):
            p.lathe([(.16, 1.03), (.17, 1.3), (.20, 1.65), (.30, 2)][::-1], 'interior', 64, (False, False))
    return p


BUILDERS = {
    'intake-face': intake_face,
    'jet': jet,
    'jetAfterburner': jet_afterburner,
    'jetLarge': lambda i, l: turbofan(i, l, (1.875, 3.6, 1.875), 22, .6, False),
    # Plain round nozzles, as this class of engine has them: the teeth broke into scraps a few pixels wide.
    'transportJet': lambda i, l: turbofan(i, l, (2.5, 4.8, 2.5), 20, .62, False),
    'pylonSwept': lambda i, l: pylon(i, l, (.5, 4.2, .9), (1.75, -2.1), (2.1, -.95)),
    'pylonSweptSmall': lambda i, l: pylon(i, l, (.375, 3.15, .675), (1.31, -1.575), (1.575, -.71)),
}
build_all(BUILDERS)
