"""Lander legs and the rover's wheel. Run with  blender --background --python assets-source/generate_hero_surface.py
  landerLeg, landerLegSmall   splayed leg: crushable main strut, A-frame, dish foot, lugs on a body's side (-Z)
  roverWheel                  driven, steered metal wheel on two swinging arms (nodes: rover-wheel.ts)
"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from nemonaut_hero import *

reset_scene()
V = Vector


def frame_between(origin, y_dir, z_hint):
    y = V(y_dir).normalized()
    z = V(z_hint)
    z = (z - y * z.dot(y))
    z = z.normalized() if z.length > 1e-6 else y.orthogonal().normalized()
    x = y.cross(z)
    return Matrix.Translation(origin) @ Matrix((tuple(x), tuple(y), tuple(z))).transposed().to_4x4()


# ---------------------------------------------------------------- lander leg
def lander_leg(ident, level, W, H, Z, r, foot, spread, k, sink, braces=.36):
    """W x H x Z box; `r` radius of the main strut, `foot` radius of the dish, `spread` half distance of the A-frame's
    lugs, `k` scale of small things, `sink`: how deep the lugs reach behind the mounting plane, `braces`: how high the
    A-frame's lugs sit, as a share of the height."""
    p = Hero(ident, (W, H, Z), None, level)
    z0, z1 = -Z / 2, Z / 2
    y0, y1 = -H / 2, H / 2
    F = V((0, y0 + foot * .42, z1 - foot))  # ball of the foot
    top = V((0, y1 - r * 1.76, z0 + sink + r * 3.0))
    axis = (F - top).normalized()
    L = (F - top).length
    f = frame_between(top, axis, (0, 1, 0))  # +Y down the strut, +Z on its upper side
    zp = z0 + sink  # the mounting plane
    p.origins['Saddle'] = (0, 0, 0)
    n = p.seg(40)
    with p.at(f):
        # Upper cylinder: head with its cross pin, bands, a foil wrap held by tape, the gland; honeycomb cartridge window.
        p.lathe([(-r * .5, 0), (-r * .5, r * .8, .004 * k), (r * .8, r * 1.25, .006 * k), (r * 1.6, r * 1.25), (r * 1.9, r)], 'cast', n, (True, False))
        wrap = [(r * 1.9, r)]
        a, b = r * 2.2, L * .53
        for i in range(9 if p.fine else 2):
            y = a + (b - a) * i / (8 if p.fine else 1)
            wrap.append((y, r * (1.03 + .025 * (i % 2))))
        p.lathe(wrap + [(L * .54, r)], 'foilGold', n, (False, False))
        for t in (.09, .2, .32, .44) if p.fine else ():
            y = L * t
            p.lathe([(y - .012 * k, r * 1.05), (y - .012 * k, r * 1.075), (y + .012 * k, r * 1.075), (y + .012 * k, r * 1.05)], 'aluminium', n, (False, False))
        p.lathe([(L * .535, r), (L * .54, r * 1.3, .004 * k), (L * .575, r * 1.3, .004 * k), (L * .58, r * 1.12), (L * .62, r * 1.12, .003 * k), (L * .625, r * .8)], 'cast', n, (False, False))
        p.bolts(r * 1.2, L * .54, 12, 'steel', .009 * k, up=-1)
        # Eye of the head: fills the fork.
        p.cyl((0, r * .2, 0), r * .82, r * 2.5, 'cast', p.seg(28), .004 * k, 'X')
        # Polished piston with crush marks.
        p.lathe([(L * .6, r * .74), (L - r * 1.7, r * .74)], 'chrome', p.seg(32), (False, False))
        if p.fine:
            for i in range(6):
                y = L * (.66 + .035 * i)
                p.lathe([(y, r * .745), (y + .006 * k, r * .745)], 'accent' if i in (0, 5) else 'anodBlack', 28, (False, False))
        p.lathe([(L - r * 2.4, r * .74), (L - r * 2.2, r * .98, .004 * k), (L - r * 1.4, r * .98, .004 * k), (L - r * .9, r * .5), (L, r * .5)], 'cast', p.seg(28), (False, False))
        # Collar the A-frame bolts to.
        yc = L * .5
        p.lathe([(yc - r * .9, r * 1.02), (yc - r * .9, r * 1.36, .004 * k), (yc + r * .5, r * 1.36, .004 * k), (yc + r * .5, r * 1.02)], 'cast', n, (False, False))
        collar = p.world((0, yc - r * .2, 0))
    # Head lug: a fork on a saddle. The saddle is modelled flat on the mounting plane; the game bends it to the skin.
    def saddle(c, w, h):
        """Bed plate and its doubler round (c.x, c.y), long along the body, tapered to the ends, its edge thinned out."""
        nx, ny = (13, 17) if p.fine else (5, 5)
        def outline(i, j, grow, y_):
            u, t = -1 + 2 * i / (nx - 1), -1 + 2 * j / (ny - 1)
            wide = 1 - .42 * abs(t) ** 2.2
            # Rounded ends: rows close up toward them.
            return V((c.x + u * (w / 2 + grow) * wide, c.y + t * (h / 2 + grow), zp + y_))
        faces = [(nx * j + i, nx * j + i + 1, nx * (j + 1) + i + 1, nx * (j + 1) + i) for j in range(ny - 1) for i in range(nx - 1)]
        rim = [i for i in range(nx)] + [nx * j + nx - 1 for j in range(1, ny)] + [nx * (ny - 1) + i for i in range(nx - 2, -1, -1)] + [nx * j for j in range(ny - 2, 0, -1)]
        with p.node('Saddle'):
            for grow, lo, hi, m in ((.022 * k, -.03 * k, .005 * k, 'aluminium'), (0, .004 * k, .014 * k, 'forged')):
                top_ = [outline(i, j, grow, hi) for j in range(ny) for i in range(nx)]
                p.add(top_, faces, m)
                edge = [outline(i % nx, i // nx, grow, hi) for i in rim]
                foot = [outline(i % nx, i // nx, grow + .004 * k, lo) for i in rim]
                n_ = len(rim)
                p.add(foot + edge, [(i, (i + 1) % n_, n_ + (i + 1) % n_, n_ + i) for i in range(n_)], m)
            if p.fine:
                for i in range(0, len(rim), 3):
                    q = outline(rim[i] % nx, rim[i] // nx, -.022 * k, .014 * k)
                    p.bolt(move(*q) @ turn('X', math.pi / 2), .0095 * k)
                for i in range(1, len(rim), 4):
                    q = outline(rim[i] % nx, rim[i] // nx, .012 * k, .005 * k)
                    p.lathe([(0, .006 * k), (.0012, .0055 * k), (.0012, 0)], 'fastener', 8, (False, True), move(*q) @ turn('X', math.pi / 2))

    def lug(point, across, half, base_m='forged', small=False):
        """Fork at `point`: two cheeks with bosses rising from the saddle, a gusset behind each, washers, the pin with its nuts."""
        c = V(point)
        depth = c.z - z0
        for s in (-1, 1):
            q = c + V(across) * s * half
            p.prism([(-r * 1.9, -depth), (r * 1.9, -depth), (r * 1.15, -depth * .35), (r * .95, r * .1), (r * .6, r * .8), (-r * .6, r * .8), (-r * .95, r * .1), (-r * 1.15, -depth * .35)], r * .42, base_m, frame_between(q, (0, 0, 1), across))
            p.cyl(tuple(c + V(across) * s * (half + r * .05)), r * .72, r * .56, base_m, p.seg(24), .003 * k, 'X')
            # Gussets: outwards, down to the saddle.
            g = Matrix.Translation(q + V(across) * s * r * .2) @ Matrix(((s, 0, 0), (0, 0, 1), (0, 1, 0))).to_4x4()
            p.prism([(0, -depth), (r * .9, -depth), (r * .1, -depth * .1), (0, -depth * .1)], r * .28, base_m, g)
        # (No larger than the fork needs: broad grey plates hid the foil.)
        saddle(c, half * 2 + r * (3.4 if small else 3.8), r * (5.0 if small else 6.0))
        p.pipe([c - V(across) * (half + r * .5), c + V(across) * (half + r * .5)], r * .4, 'steel', 16, 0, ('outlet', 'outlet'))
        for s in (-1, 1):
            e = c + V(across) * s * (half + r * .33)
            p.lathe([(0, r * .6), (r * .06, r * .6)], 'steel', p.seg(20), (False, True), along(V(across) * s, e))
            p.lathe([(r * .05, r * .52), (r * .3, r * .52), (r * .36, r * .44), (r * .36, 0)], 'cadmium', 6, (False, True), along(V(across) * s, e), flat=True)
    lug(top + axis * r * .2, (1, 0, 0), r * 1.55)
    # A-frame: two tubes from low lugs, set wide, to the collar; a cross tie; struts taper at their ends.
    low = y0 + H * braces
    for s in (-1, 1):
        q = V((s * spread, low, z0 + sink + r * 2.0))
        lug(q, (1, 0, 0), r * .95, small=True)
        e = collar + V((s * r * 1.45, 0, 0)) - axis * r * .0
        d = e - q
        g = along(d, q)
        LL = d.length
        rr = r * .62
        p.sphere(tuple(q), (r * .72, r * .8, r * .8), 'steel', p.seg(16), p.seg(10))
        p.lathe([(r * .3, rr * .55), (r * 1.6, rr * .6), (r * 2.6, rr), (LL - r * 2.6, rr), (LL - r * 1.4, rr * .6), (LL - r * .1, rr * .55)], 'gloss', p.seg(26), (False, False), g)
        if p.fine:
            for t in (r * 1.6, LL - r * 1.6):
                p.lathe([(t - .01 * k, rr * .66), (t - .01 * k, rr * .84), (t + .01 * k, rr * .84), (t + .01 * k, rr * .66)], 'anodBlack', 20, (False, False), g)
        p.box(tuple(collar + V((s * r * 1.35, 0, 0))), (r * .7, r * 1.1, r * 1.1), 'cast', .004 * k)
        p.cyl(tuple(e), r * .36, r * 1.0, 'steel', p.seg(12), .002, 'X')
    # Tie between the tubes, on sleeves and the deployment truss up to the strut's head.
    ta, tb = [V((s * spread, low, z0 + sink + r * 2.0)).lerp(collar + V((s * r * 1.45, 0, 0)), .42) for s in (-1, 1)]
    for s, q in ((-1, ta), (1, tb)):
        d = (collar + V((s * r * 1.45, 0, 0)) - q).normalized()
        p.lathe([(-r * .7, r * .62), (-r * .7, r * .78, .003 * k), (r * .7, r * .78, .003 * k), (r * .7, r * .62)], 'cast', p.seg(24), (False, False), along(d, q))
    p.tube(ta, tb, r * .3, 'gloss', 10, 'lug')
    for s, q in ((-1, ta), (1, tb)):
        p.tube(q, f @ V((s * r * .2, L * .2, 0)), r * .24, 'gloss', 8, 'lug')
    # Foot: ball in a socket, dished pad with stiffening beads, rolled rim, crushable honeycomb below.
    p.sphere(tuple(F), (r * 1.0, r * 1.0, r * 1.0), 'steel', p.seg(24), p.seg(14))
    g = move(F.x, 0, F.z)
    b = y0
    p.lathe([(b + foot * .1, 0), (b, foot * .55), (b, foot * .82, .01 * k), (b + foot * .12, foot * .985), (b + foot * .15, foot, .004 * k), (b + foot * .175, foot * .985)], 'aluminium', 56 if p.fine else 20, (False, False), g)
    ribs = [(b + foot * .175, foot * .985), (b + foot * .16, foot * .955), (b + foot * .085, foot * .82)]
    for t in ((.68, .115), (.62, .1), (.5, .135), (.44, .12)) if p.fine else ((.5, .13),):
        ribs.append((b + foot * t[1], foot * t[0]))
    ribs += [(b + foot * .17, r * 1.7), (F.y - r * .35, r * 1.35), (F.y + r * .15, r * 1.12)]
    p.lathe(ribs, 'foilGold', p.seg(64), (False, False), g)
    p.lathe([(F.y - r * .4, r * 1.36), (F.y - r * .1, r * 1.42, .003 * k), (F.y + r * .2, r * 1.2), (F.y + r * .2, r * .8)], 'cast', p.seg(28), (False, False), g)
    p.bolts(r * 1.28, F.y - r * .02, 8, 'steel', .009 * k, at=g)
    for a in angles(8, .2):
        q = polar(a, foot * .5, b + foot * .15)
        if p.fine:
            p.prism([(-foot * .3, -foot * .045), (foot * .32, -foot * .05), (-foot * .3, foot * .1)], .008 * k, 'aluminium', at=g @ q @ turn('Y', -math.pi / 2))
    if p.fine:
        # Four restraint straps from the strut's end to the rim, a contact probe folded along the leg, the harness.
        for a in angles(4, .8):
            q = g @ polar(a, foot * .93, b + foot * .16)
            p.pipe([q.translation, F + V((math.cos(a) * r * .5, r * .9, math.sin(a) * r * .5))], r * .09, 'fabric', 6, 0, ('lug', 'in'))
        side = f.to_3x3() @ V((1, 0, 0))
        up = f.to_3x3() @ V((0, 0, 1))
        run = [f @ V((r * .75, L * .1, r * 1.0)), f @ V((r * .8, L * .3, r * 1.02)), f @ V((r * .8, L * .5, r * 1.3)), f @ V((r * .8, L * .56, r * 1.2)), f @ V((r * .5, L * .57, r * .9))]
        p.harness(run, r * .11, ends=('in', 'plug'), clamps=r * 7, stand=lambda v: -up)
        # Damper that swung the leg out: held in two saddles on the strut, its rod run in.
        ends_ = [f @ V((-r * 1.22, L * t, r * .62)) for t in (.24, .47)]
        d = (ends_[1] - ends_[0]).normalized()
        W_ = (ends_[1] - ends_[0]).length
        p.lathe([(0, 0), (0, r * .2), (r * .3, r * .27, .003 * k), (W_ * .72, r * .27, .003 * k), (W_ * .74, r * .16), (W_ * .74, r * .12), (W_ - r * .2, r * .12), (W_ - r * .2, r * .2), (W_, r * .2), (W_, 0)], 'gloss', p.seg(20), (True, True), along(d, ends_[0]))
        for t in (.05, .66, .985):
            q = ends_[0].lerp(ends_[1], t)
            c_ = f @ V((0, (f.inverted() @ q).y, 0))
            u = (c_ - q).normalized()
            p.box((0, (c_ - q).length * .3, 0), (r * .34, (c_ - q).length * .62, r * .3), 'cast', .002, frame_between(q, u, d))
    return p


# ---------------------------------------------------------------- rover wheel
def rover_wheel(ident='roverWheel', level=0, R=.375, W=.42):
    """Origin at the wheel's middle, +X outboard, body at -X. Rest: suspension fully compressed."""
    p = Hero(ident, (W, 2 * R, 2 * R), 'RoverBase', level)
    n = 72 if p.fine else 24
    X = turn('Z', -math.pi / 2)  # local Y = X
    h = W / 2
    # ---------------- wheel: thin turned shell, chevron cleats, flexing spokes, hub
    p.origins['RoverWheel0'] = (0, 0, 0)
    skin = R - .014
    with p.node('RoverWheel0'):
        crown = lambda y: skin - .010 * (y / h) ** 2
        ys = [-h, -h * .97, -h * .5, 0, h * .5, h * .97, h]
        prof = [(-h * .985, crown(h) - .03), (-h, crown(h) - .024), (-h, crown(h) - .003)] + [(y, crown(y)) for y in ys[1:-1]] + [(h, crown(h) - .003), (h, crown(h) - .024), (h * .985, crown(h) - .03)]
        p.lathe(prof, 'anodBlack', n, (False, False), X)
        p.lathe([(h * .985, crown(h) - .03), (h * .95, crown(h) - .0065), (0, skin - .007), (-h * .95, crown(h) - .0065), (-h * .985, crown(h) - .03)], 'anodBlack', n, (False, False), X)
        count = 24 if p.fine else 12
        with p.tone(soot=.12):
            for a in angles(count):
                # A chevron cleat: a V across the tread, its point leading, with the notch that leaves a mark each turn.
                pts, nrm = [], []
                for t in (-.98, -.55, -.12, 0, .12, .55, .98) if p.fine else (-.98, 0, .98):
                    aa = a + (1 - abs(t)) * .16
                    y = h * t
                    r_ = crown(y)
                    pts.append(V((y, r_ * math.cos(aa), r_ * math.sin(aa))))
                    nrm.append((0, math.cos(aa), math.sin(aa)))
                tall = .0137
                p.strip(pts, .011, tall, 'aluminium', nrm, taper=False)
        # The outermost cleats define the rolling circle.
        p.lathe([(-.004, skin), (-.004, R), (.004, R), (.004, skin)], 'steel', 120 if p.fine else 48, (False, False), X)
        if p.fine:
            # Stiffening rings inside and riveted attachment pads of the spokes.
            for y in (-h * .5, h * .5):
                p.lathe([(y + .012, skin - .012), (y, skin - .03), (y - .012, skin - .012)], 'titanium', n, (False, False), X)
        hub = .085
        for a in angles(8 if p.fine else 6):
            # Curved titanium flexures from a clamp on the hub to a bolted foot under the tread.
            rings = []
            K = 17 if p.fine else 5
            place = lambda t: (hub + (skin - .016 - hub) * t, a + .75 * math.sin(math.pi * t) * (1 - .25 * t))
            for i in range(K):
                t = i / (K - 1)
                rr, aa = place(t)
                r2, a2 = place(min(1, t + .01)); r1, a1 = place(max(0, t - .01))
                q2, q1 = V((0, r2 * math.cos(a2), r2 * math.sin(a2))), V((0, r1 * math.cos(a1), r1 * math.sin(a1)))
                along_ = (q2 - q1).normalized()
                v = V((0, -along_.z, along_.y))
                w_ = .054 - .020 * math.sin(math.pi * t)
                th = .0036 + .0045 * (1 - t) ** 4 + .003 * t ** 6
                c = V((h * .2, rr * math.cos(aa), rr * math.sin(aa)))
                rings.append([c + V((sx * w_, 0, 0)) + v * sy * th for sx, sy in ((-1, -1), (1, -1), (1, 1), (-1, 1))])
            p.loft(rings, 'titanium')
            if p.fine:
                rr, aa = place(1)
                g = Matrix.Translation((h * .2, 0, 0)) @ turn('X', aa) @ move(0, skin - .013, 0)
                p.box((0, 0, 0), (.112, .008, .058), 'titanium', .003, g)
                for sx in (-1, 1):
                    for sz in (-1, 1):
                        p.bolt(g @ move(sx * .042, -.004, sz * .018) @ turn('X', math.pi), .0062, 'cadmium')
                rr, aa = place(0)
                g = Matrix.Translation((h * .2, 0, 0)) @ turn('X', aa) @ move(0, hub + .006, 0)
                p.box((0, 0, 0), (.112, .022, .03), 'forged', .003, g)
                for sx in (-1, 1):
                    p.bolt(g @ move(sx * .035, .011, 0), .0055, 'cadmium')
        p.lathe([(h * .02, hub * .8), (h * .02, hub * 1.06, .002), (h * .4, hub * 1.06, .002), (h * .46, hub * .8), (h * .52, hub * .78, .002), (h * .56, hub * .5), (h * .6, hub * .46, .002), (h * .62, 0)], 'aluminium', p.seg(48), (False, True), X)
        p.lathe([(h * .47, hub * .74), (h * .475, hub * .74), (h * .475, hub * .58), (h * .47, hub * .58)][::-1], 'accent', p.seg(48), (False, False), X)
        p.bolts(hub * .92, h * .435, 12, 'steel', .0055, at=X)
    # ---------------- steered fork: L-bracket on the inboard side, hub motor with fins
    top = R + .085
    p.origins.update(RoverFork=(0, 0, 0), RoverUpright=(0, 0, 0))
    with p.node('RoverFork'):
        xb = -h - .034
        path = [(0, top - .012, 0), (xb * .55, top - .014, 0), (xb * .92, top - .05, 0), (xb, R * .74, 0), (xb, .1, 0), (xb, -.03, 0)]
        secs = []
        for i, q in enumerate(path):
            a_, b_ = V(path[max(0, i - 1)]), V(path[min(len(path) - 1, i + 1)])
            t = (b_ - a_).normalized()
            nrm = V((t.y, -t.x, 0))
            wz = (.075, .066, .058, .05, .056, .05)[i]
            th = (.02, .022, .022, .02, .018, .014)[i]
            secs.append([V(q) + nrm * dy * th + V((0, 0, dz * wz)) for dy, dz in ((-1, -.8), (-.6, -1), (.6, -1), (1, -.8), (1, .8), (.6, 1), (-.6, 1), (-1, .8))])
        p.loft(secs, 'gloss')
        # Motor: finned can into the wheel, gearhead, connector with its loop.
        prof = [(-h - .02, .062)]
        for i in range(7 if p.fine else 1):
            y = -h - .012 + i * .0115
            prof += [(y, .062), (y + .001, .071), (y + .006, .071), (y + .007, .062)]
        prof += [(-h + .075, .06), (-h * .3, .056), (-h * .28, .068, .002), (h * .02, .068, .002), (h * .03, .05)]
        p.lathe(prof, 'gloss', p.seg(36), (True, False), X)
        p.lathe([(xb - .042, 0), (xb - .042, .034, .003), (xb - .018, .04, .003), (xb - .012, .05)], 'cast', p.seg(24), (True, False), X)
        p.bolts(.042, xb - .0165, 8, 'steel', .004, up=-1, at=X)
        p.lathe([(top - .035, .05), (top - .035, .062, .002), (top + .012, .062, .002), (top + .012, .04)], 'steel', p.seg(32), (False, False))
        plug = V((xb - .01, .045, .048))
        if p.fine:
            p.harness([plug, plug + V((-.03, .02, .03)), V((xb - .035, .2, .05)), V((xb - .03, R * .8, .035)), V((xb * .9, top - .06, .03))], .0075, bend=.05, ends=('plug', 'plug'), clamps=.13, stand=(1, 0, 0))
    # ---------------- upright: steering actuator over the wheel, the arms' outer pins
    PU, PL = V((-.09, top + .135, 0)), V((-.09, top + .03, 0))
    with p.node('RoverUpright'):
        prof = [(top + .012, .04), (top + .014, .06, .003), (top + .11, .06, .003), (top + .114, .066, .002), (top + .13, .066, .002), (top + .15, .045), (top + .17, .04, .003), (top + .17, 0)]
        p.lathe(prof, 'forged', p.seg(36), (True, True))
        p.bolts(.061, top + .13, 10, 'steel', .0045)
        for q in (PU, PL):
            for s in (-1, 1):
                p.prism([(-.045, -.022), (.012, -.018), (.018, 0), (.012, .018), (-.045, .022)], .012, 'cast', at=frame_between(q + V((0, 0, s * .044)), (0, 1, 0), (0, 0, 1)) @ turn('Z', math.pi))
            p.cyl(tuple(q), .0085, .125, 'steel', 12, .001, 'Z')
        if p.fine:
            e = V((-.02, top + .165, .0))
            p.box((.045, top + .07, .0), (.05, .06, .05), 'anodBlack', .003)
    # ---------------- arms: two tapering tubes with eyes, pinned at the body
    base = -.62
    BU, BL = V((base + .075, top + .135, 0)), V((base + .075, top + .03, 0))
    p.origins.update(RoverArmU=tuple(BU), RoverArmL=tuple(BL))
    p.marks.update(RoverPinU=tuple(PU), RoverPinL=tuple(PL))
    for name, a_, b_, r0 in (('RoverArmU', BU, PU, .024), ('RoverArmL', BL, PL, .03)):
        L = (b_ - a_).length
        with p.node(name), p.at(frame_between(a_, b_ - a_, (0, 0, 1))):
            for y in (0, L):
                p.cyl((0, y, 0), .022, .066, 'cast', p.seg(20), .002, 'Z')
            p.lathe([(.012, r0 * .62), (.05, r0 * .75), (.09, r0), (L - .1, r0 * .92), (L - .05, r0 * .7), (L - .012, r0 * .6)], 'aluminium', p.seg(26), (False, False), Matrix.Diagonal((1, 1, 1.45, 1)))
            if p.fine:
                for t in (.24, .76):
                    p.lathe([(L * t - .006, r0 * .9), (L * t - .006, r0 * 1.12, .001), (L * t + .006, r0 * 1.12, .001), (L * t + .006, r0 * .9)], 'anodBlack', 24, (False, False), Matrix.Diagonal((1, 1, 1.45, 1)))
                if name == 'RoverArmL':
                    z_ = -r0 * 1.45
                    p.harness([(.0, .055, z_ * .55), (.0, .075, z_ - .012), (.0, L * .5, z_ - .012), (.0, L - .085, z_ - .010), (.0, L - .06, z_ * .4)], .0065, bend=.02, ends=('in', 'in'), clamps=.13, stand=(0, 0, 1))
    # Damper from the body to the lower arm.
    SIDE = .080  # beside the arms, clear of the upper one
    da, db = V((base + .11, top + .235, SIDE)), BL.lerp(PL, .6) + V((0, .010, SIDE))
    p.origins.update(RoverDamperBody=tuple(da), RoverDamperRod=tuple(db))
    DL = (db - da).length
    with p.node('RoverDamperBody'), p.at(along(db - da, da)):
        p.lathe([(-.012, .012), (.02, .014), (.028, .022, .002), (DL * .56, .022, .002), (DL * .57, .013)], 'gloss', p.seg(22), (True, False))
        p.cyl((0, 0, 0), .014, .034, 'steel', 12, .001, 'Z')
    with p.node('RoverDamperRod'), p.at(along(da - db, db)):
        p.lathe([(-.012, .011), (.02, .012), (.022, .008), (DL * .66, .008)], 'chrome', p.seg(14), (True, False))
        p.cyl((0, 0, 0), .013, .034, 'steel', 12, .001, 'Z')
        if p.fine:
            # The spring's coils, drawn at rest.
            turns, m = 6, 108
            helix = [V((.031 * math.cos(TAU * turns * i / m), .035 + (DL * .8 - .035) * i / m, .031 * math.sin(TAU * turns * i / m))) for i in range(m + 1)]
            p.pipe(helix, .0045, 'rescue', 7, 0, ('outlet', 'outlet'))
            p.lathe([(DL * .8 + .001, .009), (DL * .8 + .001, .037, .001), (DL * .8 + .007, .037, .001), (DL * .8 + .007, .009)], 'cast', 20, (False, False))
            p.lathe([(.028, .012), (.028, .037, .001), (.034, .037, .001), (.034, .012)], 'cast', 18, (False, False))
    # ---------------- base on the body: plate, cheeks, bump stop
    p.box((base + .008, top + .155, .012), (.016, .286, .236), 'aluminium', .004)
    for s in (-1, 1):
        p.prism([(-.086, .0), (.17, .0), (.16, .075), (.135, .13), (.1, .13), (.06, .098), (-.072, .098), (-.090, .06)], .01, 'cast', at=Matrix.Translation((base + .012, top + .1, s * .046)) @ Matrix(((0, 1, 0, 0), (1, 0, 0, 0), (0, 0, 1, 0), (0, 0, 0, 1))))
    for q in (BU, BL):
        p.cyl(tuple(q), .009, .115, 'steel', 12, .001, 'Z')
    # The damper's own fork on the plate, and its spur on the lower arm.
    for z_ in (SIDE - .024, SIDE + .024):
        p.prism([(-.045, 0), (.045, 0), (.018, .098), (-.018, .098)], .009, 'cast', at=Matrix.Translation((base + .012, da.y, z_)) @ Matrix(((0, 1, 0, 0), (1, 0, 0, 0), (0, 0, 1, 0), (0, 0, 0, 1))))
    p.cyl(tuple(da), .0085, .072, 'steel', 12, .001, 'Z')
    with p.node('RoverArmL'):
        p.cyl((db.x, db.y, (SIDE + .012) / 2), .011, SIDE + .012, 'steel', 14, .001, 'Z')
    if p.fine:
        for sy in (-1, 0, 1):
            for sz in (-1, 1):
                p.bolt(Matrix.Translation((base + .016, top + .155 + sy * .118, .012 + sz * .098)) @ turn('Z', -math.pi / 2), .009)
        p.cyl((base + .045, top + .08, 0), .016, .05, 'rubber', 16, .004, 'X')
        g = V((base + .016, top + .22, .07))
    return p


BUILDERS = {
    # The 4.2 m descent stage of the design sheet: foot circle 9.5 m, and a 1.25 m to 2.5 m probe's.
    'landerLeg': lambda i, l: lander_leg(i, l, 1.85, 2.7, 3.2, .1, .46, .72, 1.0, .1, .498),
    'landerLegSmall': lambda i, l: lander_leg(i, l, .78, 1.35, 1.4, .044, .22, .3, .5, .062),
    'roverWheel': lambda i, l: rover_wheel(i, l),
}
build_all(BUILDERS)
