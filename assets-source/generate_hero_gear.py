"""Landing gear by the leg. Run with  blender --background --python assets-source/generate_hero_gear.py
Part frame: the axle's middle is the origin, +Y up, +Z forward, +X the outboard side (the game mirrors the model on
the port side). The skin the leg hangs from is at Y = `reach`, the trunnion `sink` above it, inside.
Everything is modelled as it stands fully compressed; the game (src/gear-legs.ts) lets the sliding part down by the
suspension's travel, turns wheels and collar, and folds the leg about its trunnion.
Nodes (origin = the point they turn about):
  GearLeg     outer cylinder with trunnion, brackets, lines, leg door  origin: trunnion
  GearCollar  steering collar, turns with the wheels                   GearSlide   piston, axle, brakes (origin: axle)
  GearWheel<i>  the wheels on axle i                                    (origin: that axle)
  GearLinkA/B  torque link; GearLinkKnee marks its knee at rest        GearBraceA/B, GearBraceKnee  folding brace
  GearRamBody/Rod  retraction jack                                     GearBay  opening in the skin; GearDoorL/R doors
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


# Strokes of a 4 x 6 grid font, for the lettering moulded into a sidewall.
GLYPHS = {'N': '00-06 06-40 40-46', 'E': '40-00 00-06 06-46 03-33', 'M': '00-06 06-23 23-46 46-40', 'O': '00-40 40-46 46-06 06-00', 'A': '00-05 05-26 26-45 45-40 02-42',
          'U': '06-00 00-40 40-46', 'T': '06-46 26-20', 'S': '00-40 40-43 43-03 03-06 06-46', '0': '00-40 40-46 46-06 06-00 00-46', '1': '20-26 26-15', '2': '40-00 00-03 03-43 43-46 46-06',
          '4': '30-36 36-02 02-42', '5': '00-40 40-43 43-03 03-06 06-46', '6': '46-06 06-00 00-40 40-43 43-03', '7': '06-46 46-10', '8': '00-40 40-46 46-06 06-00 03-43', '-': '03-43', 'X': '00-46 06-40',
          'P': '00-06 06-46 46-43 43-03', 'R': '00-06 06-46 46-43 43-03 13-40', ' ': ''}


def lettering(p, frame, y_of, radius, text, size, start, m='mould'):
    """Raised letters round a sidewall: `y_of(r)` its height over the wheel's middle plane, `radius` of the base line."""
    step = size * 1.05 / radius
    verts, faces = [], []
    for k, ch in enumerate(text):
        for stroke in GLYPHS[ch].split():
            (x0, y0), (x1, y1) = [(int(q[0]) / 4 * .62 * size, int(q[1]) / 6 * size) for q in stroke.split('-')]
            dx, dy = x1 - x0, y1 - y0
            L = math.hypot(dx, dy)
            nx, ny = -dy / L * size * .075, dx / L * size * .075
            ex, ey = dx / L * size * .06, dy / L * size * .06
            base = len(verts)
            for qx, qy in ((x0 - ex - nx, y0 - ey - ny), (x1 + ex - nx, y1 + ey - ny), (x1 + ex + nx, y1 + ey + ny), (x0 - ex + nx, y0 - ey + ny)):
                r = radius + qy
                a = start + k * step + qx / radius
                verts.append(V((r * math.cos(a), y_of(r) + .0012, r * math.sin(a))))
            faces.append((base, base + 1, base + 2, base + 3))
    a, b, c = verts[0], verts[1], verts[2]
    up = (b - a).cross(c - a).y > 0
    with p.at(frame):
        p.add(verts, faces, m, flip=not up)


def pierced(p, frame, y_of, r0, r1, count, hole, at_r, m, depth, phase=0.0, k=16, tangent=1.0):
    """Annular web with `count` real holes: radius `hole` about the circle `at_r`, chamfered, `depth` through to the back."""
    K = k if p.fine else 8
    verts, faces = [], []
    span = TAU / count
    # Border of a sector in the order of the hole's points.
    for i in range(count):
        a0 = phase + span * i
        ring_h, ring_b = [], []
        for j in range(K):
            t = TAU * (j + .5) / K
            u, v = math.cos(t), math.sin(t)  # u along the tangent, v outwards
            ring_h.append((at_r + hole * v, hole * tangent * u / at_r))
            # The sector's rim, met along the same direction.
            half = span / 2
            lim = min((half * at_r) / max(1e-6, abs(u)), ((r1 - at_r) if v > 0 else (at_r - r0)) / max(1e-6, abs(v)))
            r = min(r1, max(r0, at_r + v * lim))
            ang = max(-half, min(half, u * lim / at_r))
            ring_b.append((r, ang))
        base = len(verts)
        for r, da in ring_b:
            verts.append(V((r * math.cos(a0 + da), y_of(r), r * math.sin(a0 + da))))
        c = .1 * hole
        for grow, sink in ((1 + c / hole, 0), (1, c), (1, depth)):
            for r, da in ring_h:
                rr = at_r + (r - at_r) * grow
                dd = da * grow
                verts.append(V((rr * math.cos(a0 + dd), y_of(rr) - sink, rr * math.sin(a0 + dd))))
        for q in range(3):
            faces += [(base + q * K + j, base + q * K + (j + 1) % K, base + (q + 1) * K + (j + 1) % K, base + (q + 1) * K + j) for j in range(K)]
        # The four corners of the sector the rays skip.
        for j in range(K):
            (ra, aa), (rb, ab) = ring_b[j], ring_b[(j + 1) % K]
            if abs(ra - rb) > 1e-5 and abs(aa - ab) > 1e-6:
                rc = r1 if max(ra, rb) >= r1 - 1e-6 else r0
                ac = max(aa, ab, key=abs)
                n = len(verts)
                verts.append(V((rc * math.cos(a0 + ac), y_of(rc), rc * math.sin(a0 + ac))))
                faces.append((base + j, n, base + (j + 1) % K))
    a, b, c_ = (verts[i] for i in faces[0][:3])
    up = (b - a).cross(c_ - a).y > 0
    with p.at(frame):
        p.add(verts, faces, m, flip=not up)


lathe = Part.lathe  # without the extra rings along long runs: a wheel is all short ones


def wheel(p, x, R, w, rim, brake_side):
    """The wheel all gear shares. Tyre: neutral rubber, ribs and grooves, a stepped sidewall with its lettering. Split forged
    hub: real holes with the brake's dark behind them, tie bolts and nuts in life size, bearing cap, valve, fuse plugs. Axis X,
    centre (x, 0, 0); the brake stands on `brake_side`. Counts follow the size, so a big wheel is no enlarged small one."""
    many = getattr(p, 'many', False)
    plain = (lambda prof: [q[:2] for q in prof]) if many else (lambda prof: prof)  # without the small chamfers
    h = w / 2 - (.0014 if p.fine else 0)  # the lettering stands proud of the widest line
    f = move(x, 0, 0) @ turn('Z', -math.pi / 2)  # local Y = X
    n = (40 if len(p.wheels) > 2 else 48 if many else 72 if .3 < R < .5 else 64) if p.fine else (16 if len(p.wheels) > 2 else 28) if many else 32
    side = R - rim
    if p.fine:
        half = [(-h * .60, rim * .985), (-h * .74, rim * 1.02), (-h * .90, rim + side * .13), (-h, rim + side * .45), (-h * .97, rim + side * .72), (-h * .925, rim + side * .83),
                (-h * .925 + .002, rim + side * .84), (-h * .82, R - side * .065), (-h * .62, R - side * .012)]
        if getattr(p, 'many', False):
            half = [q for i, q in enumerate(half) if i not in (1, 5)]
        tread = []
        grooves = (-.42, 0, .42)
        g_ = .0045 + .004 * R
        for g in grooves:
            y = h * g
            crown = R - side * .010 * abs(g) ** 2
            tread += [(y - g_ * 1.05, crown), (y - g_ * .8, crown - .02 * R - .002), (y + g_ * .8, crown - .02 * R - .002), (y + g_ * 1.05, crown)]
        prof = half + tread + [(-y, r) for y, r in half[::-1]]
        top = max(r for _, r in prof)
        prof = [(y, r * (R / top) if r > R * .95 else r) for y, r in prof]
    else:
        prof = [(-h * .6, rim), (-h, rim + side * .45), (-h * .7, R), (h * .7, R), (h, rim + side * .45), (h * .6, rim)]
    lathe(p, prof, 'tyre', n, (False, False), f)
    if p.fine:
        wall = Rev(sorted([(r, y) for y, r in prof[-8:] if r < R * .97]))
        y_of = lambda r: wall.r(r)
        size = min(.055, side * .27)
        code = '%d X %.0f-%.0f' % (round(2 * R * 39.37), w * 39.37, 2 * rim * 39.37)
        for s in (1, -1):
            if s == brake_side and R > .3:
                continue
            g = f @ (turn('X', math.pi) if s < 0 else Matrix.Identity(4))
            base = rim + side * .43
            lettering(p, g, y_of, base, 'NEMONAUT', size, .3)
            lettering(p, g, y_of, base, ''.join(c for c in code if c in GLYPHS), size * .72, .3 + math.pi)
    # Hub.
    bolt = .0065 + .006 * R  # M10 to M20: real sizes
    holes = max(8, round(TAU * rim * .64 / (.052 + .06 * R)))
    for s in (-1, 1):
        g = f @ (turn('X', math.pi) if s < 0 else Matrix.Identity(4))
        outer = s * brake_side < 0
        yw = (lambda r: h * (.20 + .20 * max(0, (r / rim - .42)) ** 1.0)) if outer else (lambda r: h * .30)
        paint = 'hub'
        r0, r1 = rim * .40, rim * .845
        if not p.fine:
            lathe(p, [(h * .66, rim * 1.13), (yw(r1) + .001, rim * .80), (h * .62, rim * .30), (h * .62, 0)] if outer and many else [(h * .66, rim * 1.13), (h * .3, rim * .85), (h * .3, 0)] if many else [(h * .60, rim), (h * .66, rim * 1.13), (yw(r1) + .001, rim * .87), (yw(r0), r0), (h * .52, rim * .33), (h * .66, rim * .2), (h * .66, 0)] if outer else [(h * .60, rim), (h * .66, rim * 1.13), (h * .3, rim * .85), (h * .3, 0)],
                  paint, (10 if len(p.wheels) > 2 else 16) if many else 16, (False, True), g)
            continue
        # Rim: bead seat, flange, the drop to the web.
        lathe(p, plain([(h * .52, rim * 1.0), (h * .64, rim * 1.055, .002), (h * .70, rim * 1.045, .002), (h * .70, rim * 1.0), (h * .60, rim * .935), (yw(r1) + h * .10, rim * .895), (yw(r1) + .001, r1)])[::-1], paint, p.seg(72), (False, False), g, flip=False)
        if p.fine and outer:
            pierced(p, g, yw, r0, r1, holes, min(rim * .118, TAU * rim * .64 / holes * .33), rim * .665, paint, h * .16, .2, 8 if getattr(p, 'many', False) else 12 if R > .5 else 16)
            for a in angles(holes, .2 + math.pi / holes):
                q = polar(a, rim * .775, yw(rim * .775))
                with p.at(g @ q):
                    if not many:
                        lathe(p, [(-.001, bolt * 1.5), (.002, bolt * 1.5)], 'steel', 12, (False, True))
                    p.bolt(move(0, .002, 0), bolt, 'cadmium')
                    lathe(p, [(bolt * .7, bolt * .55), (bolt * 1.25, bolt * .5)], 'steel', 6 if many else 8, (False, True))
        else:
            lathe(p, [(yw(r1), r1), (yw(r0), r0)][::-1], paint, 20, (False, False), g)
        # Bearing boss, cap with its screws, axle nut under a dust cover.
        yb = yw(r0)
        lathe(p, plain([(yb, r0), (yb + h * .10, rim * .365, .002), (h * .52, rim * .33, .003), (h * .55, rim * .30), (h * .55, rim * .235), (h * .66, rim * .225, .002), (h * .68, rim * .17), (h * .68, 0)])[::-1], paint if outer else 'cast', p.seg(48), (True, False), g)
        if p.fine and outer:
            p.bolts(rim * .267, h * .55, 8 if R > .3 else 6, 'cadmium', max(.0042, bolt * .55), at=g)
            if outer:
                # Tyre valve and three fuse plugs, brass; .
                r_ = rim * .87
                q = g @ polar(.2 + math.pi / holes * 2, rim * .80, yw(rim * .80))
                lathe(p, [(0, .006), (.012, .006), (.013, .0045), (.024, .0045), (.024, 0)], 'brass', 8, (False, True), q @ turn('X', -.5))
                for i in range(3):
                    q = g @ polar(.2 + TAU * i / 3 + math.pi / holes * 4, rim * .815, yw(rim * .815))
                    lathe(p, [(0, .008), (.004, .008, .001), (.004, 0)], 'brass', 6, (False, True), q, flat=True)
    # Inside: the drum between the halves, and the dark of the brake seen through the holes.
    if many and not p.fine:
        return
    lathe(p, [(-h * .55, rim * .985), (h * .55, rim * .985)][::-1], 'cast', p.seg(40), (False, False), f, flip=False)
    lathe(p, [(-h * .6, rim * .31), (h * .6, rim * .31)], 'steel', p.seg(24), (False, False), f)


def brake(p, x, r, w, hoses=6, side=1):
    """Carbon brake: rotors and stators between a pressure and a back plate, the piston housing with its cylinders bolted to
    it, a torque tube to the axle flange. In the current frame at x, axis X; `side`: the way its pistons face (inboard)."""
    f = move(x, 0, 0) @ turn('Z', -math.pi / 2 * (1 if side > 0 else -1))
    if not p.fine and getattr(p, 'many', False):
        return
    if not p.fine:
        return lathe(p, [(-w / 2, r), (w / 2, r)], 'anodBlack', 12, (True, True), f)
    prof = []
    many = getattr(p, 'many', False)
    k = 3 if many else 5
    hoses = 4 if many else hoses
    for i in range(k):
        y0, d = -w / 2 + w * .7 * i / k, w * .7 / k
        out = r if i % 2 else r * .93
        prof += [(y0, r * .86), (y0 + d * .1, out), (y0 + d * .85, out), (y0 + d * .9, r * .86)]
    lathe(p, prof, 'pyrolytic', 20 if many else p.seg(44), (True, False), f)
    for a in angles(6 if many else 9):
        p.box((0, -w * .15, r * .985), (r * .10, w * .62, r * .05), 'steel', 0 if many else .002, f @ polar(a, 0, 0))
    # Housing: a deep ring with the piston caps standing in it, bleed and inlet unions, the torque flange.
    lathe(p, [(w * .20, r * .88), (w * .22, r * .95), (w * .36, r * .95), (w * .40, r * .86), (w * .40, r * .52), (w * .52, r * .46), (w * .54, r * .30)] if many else [(w * .20, r * .88), (w * .22, r * .95, .003), (w * .36, r * .95, .004), (w * .40, r * .86), (w * .40, r * .52), (w * .52, r * .46, .003), (w * .54, r * .30)], 'cast', p.seg(48), (False, False), f)
    for a in angles(hoses):
        q = f @ polar(a, r * .71, w * .40)
        lathe(p, [(-.004, r * .15), (w * .10, r * .15), (w * .12, r * .11), (w * .12, 0)] if many else [(-.004, r * .15), (w * .10, r * .15, .003), (w * .12, r * .11), (w * .12, 0)], 'forged', 10 if many else 12, (False, True), q)
        p.bolt(q @ move(0, w * .12, 0), r * .045, 'cadmium')
    for a in angles(hoses, math.pi / hoses):
        p.bolt(f @ polar(a, r * .80, w * .40), max(.005, r * .04), 'cadmium')


def gear(ident, level, R, w, track, axles, reach, sink, strut, travel, fold, kind, rim_ratio=.56, scale=1.0, lift=0.0):
    """`track`: distance between a pair's wheels (0: a single wheel between a fork or on a stub); `axles`: Z of each axle
    row; `strut`: radius of the outer cylinder; `kind`: 'nose', 'main', 'bogie'."""
    width = track + w if track else w
    p = Hero(ident, (width, 2 * R, 2 * R + axles[0] - axles[-1]), 'GearLeg', level)
    # `lift`: the axle stands that much over the part's middle, for a wheel larger than the part's box: it touches the ground
    # where the box does.
    p._frame = move(0, lift, 0)
    reach -= lift
    if len(axles) > 1:
        p.thrift = .44
        p.cull = True
        p.many = True  # so many wheels: each a little plainer
    if not p.fine:
        # The small chamfers of pins and axles are not seen from where this level is drawn.
        p.cyl = lambda c, r, h, m, n=24, chamfer=0, axis='Y', **kw: Part.cyl(p, c, r, h, m, n, 0, axis, **kw)
    p.wheels = axles
    rim = R * rim_ratio
    k = strut / .05
    top = reach + sink
    single_main = kind == 'main' and not track
    # A single main wheel stands beside the leg, on a stub axle; the leg is inboard of it.
    lx = -(w / 2 + strut * 1.75) if single_main else 0.0
    p.origins.update(GearLeg=(lx, top, 0), GearCollar=(lx, 0, 0), GearSlide=(lx, 0, 0))
    gland = R * 1.12 + travel * .15 if kind != 'nose' or track else R * 1.32
    gland = max(gland, reach * .36)
    low = gland + travel * .1  # foot of the outer cylinder at rest
    lean = len(axles) > 1 and not p.fine  # what a light bogie does without
    # ---------------- outer cylinder
    n = p.seg(36)
    # Oil and dust gather at the gland, the brakes' dust on what stands below it.
    grime = lambda v: .55 * max(0, 1 - abs(v.y - low) / (2.2 * strut)) ** 1.5
    with p.at(move(lx, 0, 0)), p.tone(soot=grime):
        p.lathe([(low, strut * .82), (low, strut * 1.22), (low + .55 * strut, strut * 1.08), (reach - strut * 1.2, strut), (top - strut * .5, strut * 1.35)] if lean else [(low, strut * .82), (low, strut * 1.22, .003 * k), (low + .5 * strut, strut * 1.22, .003 * k), (low + .55 * strut, strut * 1.08), (low + 1.5 * strut, strut * 1.0), (reach - strut * 1.2, strut), (reach - strut * .4, strut * 1.15),
                 (top - strut * .9, strut * 1.2), (top - strut * .5, strut * 1.35)], 'gloss', n, (False, False))
        # Trunnion: a cross tube in two bearing caps, webbed into the cylinder.
        tw = strut * (3.6 if kind == 'nose' else 3.2)
        with p.at(move(0, top, 0) @ turn('Y', math.pi / 2) @ move(0, -top, 0) if fold == 'inward' else Matrix.Identity(4)):
          p.cyl((0, top, 0), strut * .95, 2 * tw, 'gloss', p.seg(28), .004 * k, 'X')
          for s in (-1, 1):
              p.cyl((s * tw, top, 0), strut * .62, strut * .9, 'cadmium', p.seg(20), .002 * k, 'X')
              p.prism([(0, -strut * 2.4), (strut * 1.0, -strut * 2.2), (strut * 2.7, -strut * .4), (strut * 2.7, strut * .5), (0, strut * .5)], strut * .4, 'gloss', at=move(0, top, 0) @ (turn('Y', math.pi) if s < 0 else Matrix.Identity(4)))
        # Bands: jacking lug, collar for the lines, serial plate, two safety stripes.
        for y in () if lean else (low + 2.2 * strut, reach - 2.4 * strut):
            p.lathe([(y - .25 * strut, strut), (y - .25 * strut, strut * 1.1, .001), (y + .25 * strut, strut * 1.1, .001), (y + .25 * strut, strut)], 'steel', n, (False, False))
        if p.fine:
            yy = (low + reach) / 2
            for a in angles(12):
                p.box((0, low + .26 * strut, strut * 1.225), (strut * .22, strut * .36, strut * .10), 'forged', .001, polar(a, 0, 0))
            q = polar(math.pi * .25, strut, reach - 1.7 * strut)
            p.lathe([(0, .011), (.008, .011, .001), (.008, .007), (.022, .007), (.023, .005), (.030, .005), (.030, 0)], 'brass', 10, (False, True), q @ turn('X', math.pi / 2))
            with p.at(polar(math.pi / 2 - .5, strut * 1.0, yy)):
                p.box((0, 0, .001), (strut * .8, strut * 1.0, .002), 'ptfe', 0)
                for i in range(3):
                    p.box((0, strut * (.28 - .25 * i), .0025), (strut * .55, strut * .07, .001), 'cable', 0)
    # ---------------- piston, axle, brakes
    with p.node('GearSlide'):
        with p.at(move(lx, 0, 0)):
            p.lathe([(strut * .9, strut * .72), (reach * .97, strut * .72)], 'chrome', p.seg(28), (False, False))
            if kind == 'bogie':
                beam = axles[0] - axles[-1]
                bw, bh = strut * 1.75, strut * 2.5
                rings = [[(x * s_, y * s_ - (0 if abs(z) < beam * .3 else strut * .1), z) for x, y in rounded_rect(bw, bh, strut * .4, 2)] for z, s_ in (((-beam / 2 - strut, .8), (0, 1.12), (beam / 2 + strut, .8)) if lean else ((-beam / 2 - strut, .8), (-beam / 2, 1), (-beam * .22, .92), (0, 1.12), (beam * .22, .92), (beam / 2, 1), (beam / 2 + strut, .8)))]
                p.loft(rings, 'gloss')
                p.lathe([(strut * .4, strut * 1.3), (strut * 1.3, strut * 1.15, .005), (strut * 1.6, strut * .9)], 'gloss', n, (False, False))
                p.cyl((0, strut * .55, 0), strut * .45, bw * 1.5, 'steel', p.seg(18), .003, 'X')
                # Pitch trimmer between the beam's nose and the cylinder's foot rides with the slide.
                a, b = V((0, strut * 1.0, beam * .40)), V((0, strut * 2.3, strut * .5))
                if not lean:
                  p.lathe([(strut * 1.5, strut * .95), (strut * 1.6, strut * 1.12, .004), (strut * 2.8, strut * 1.12, .004), (strut * 2.95, strut * .74)], 'forged', n, (False, False))
                p.pipe([a, a.lerp(b, .55)], strut * .34, 'gloss', 18, 0, ('lug', 'outlet'))
                p.pipe([a.lerp(b, .5), b], strut * .2, 'chrome', 16, 0, ('in', 'lug'))
                # Brake rods: each axle's housing held to the beam.
                for z in axles:
                    for s in (-1, 1):
                        p.pipe([V((s * bw * .45, -strut * .5, z * .55)), V((s * (track / 2 - w * .55), -strut * .9, z - (strut if z >= 0 else -strut) * .4))], strut * .17, 'cadmium', 10, 0, ('lug', 'outlet'))
            else:
                p.lathe([(-strut * .95, strut * .7), (-strut * .7, strut * .95, .004), (strut * .7, strut * 1.0, .004), (strut * 1.3, strut * .74)], 'gloss', n, (True, False))
            rows = axles
            for z in rows:
                if track:
                    p.cyl((0, 0, z), strut * .5, track * .9, 'steel', p.seg(20), .003, 'X')
                    p.cyl((0, 0, z), strut * .78, track - w - strut * .4 if track - w > strut * 2 else strut * 2, 'gloss', p.seg(20), .003, 'X')
                    if kind != 'nose':
                        for s in (-1, 1):
                            with p.at(move(0, 0, z)):
                                brake(p, s * (track / 2 - w * .30), rim * .80, w * .5, side=-s)
                elif single_main:
                    p.cyl((-lx / 2, 0, z), strut * .55, -lx * 1.1 + strut, 'steel', p.seg(20), .003, 'X')
                    with p.at(move(-lx, 0, z)):
                        brake(p, -w * .26, rim * .80, w * .46, side=-1)
        if kind == 'nose' and not track:
            # Fork over the tyre: crown and two tapering blades.
            crown = R * 1.12
            p.lathe([(crown - strut * .3, strut * 1.0), (crown + strut * .9, strut * .95, .004), (crown + strut * 1.1, strut * .72)], 'gloss', n, (True, False))
            for s in (-1, 1):
                x0, x1 = strut * .7, w / 2 + strut * .42
                rings = [[(s * (x + dx * tx), y, dz * tz) for dx, dz in rounded_rect(1, 1, .3, 2)] for x, y, tx, tz in ((x0, crown + strut * .5, strut * .9, strut * 1.7), (x1 * .85, crown + strut * .3, strut * .7, strut * 1.6), (x1, crown - strut * .7, strut * .5, strut * 1.5), (x1, R * .5, strut * .45, strut * 1.25),
                                                                                                                      (x1, strut * .1, strut * .48, strut * 1.2), (x1, -strut * .35, strut * .42, strut * .8))]
                p.loft(fair(rings, .02) if p.fine else rings, 'gloss')
                # Boss round the axle, its nut and washer.
                p.cyl((s * x1, 0, 0), strut * .72, strut * .7, 'gloss', p.seg(28), .003, 'X')
                p.cyl((s * (x1 + strut * .39), 0, 0), strut * .5, strut * .08, 'steel', p.seg(24), .001, 'X')
                p.lathe([(0, strut * .42), (strut * .24, strut * .42), (strut * .3, strut * .34)], 'cadmium', 6, (False, True), move(s * (x1 + strut * .43), 0, 0) @ turn('Z', -s * math.pi / 2), flat=True)
            p.cyl((0, 0, 0), strut * .36, w + strut * 1.2, 'steel', p.seg(16), 0, 'X')
        # Lower lug of the torque link.
        ly = strut * (1.7 if kind == 'bogie' else 1.0) if not (kind == 'nose' and not track) else R * 1.12 + strut * .3
    # ---------------- wheels
    brake_side = -1
    for i, z in enumerate(axles):
        name = 'GearWheel%d' % i
        p.origins[name] = (0, 0, z)
        with p.node(name), p.at(move(0, 0, z)):
            if track:
                for s in (-1, 1):
                    wheel(p, s * track / 2, R, w, rim, -s)
            else:
                wheel(p, 0, R, w, rim, brake_side)
    # ---------------- torque link, behind the strut (in front on a nose leg)
    # Where it lies inside when the leg is up: ahead of a leg that folds forward.
    face = 1 if kind == 'nose' or fold == 'forward' else -1
    zl = strut * 1.35
    U, Lw = V((lx, low + strut * .3, face * zl)), V((lx, ly, face * zl))
    reach_l = max(.535 * (U.y - Lw.y + travel) , strut * 3)
    half_ = (U.y - Lw.y) / 2
    knee = V((lx, (U.y + Lw.y) / 2, face * (zl + math.sqrt(max(reach_l ** 2 - half_ ** 2, .01 * reach_l ** 2)))))
    p.marks.update(GearLinkKnee=tuple(knee))
    p.origins.update(GearLinkA=tuple(U), GearLinkB=tuple(Lw))

    def scissor(name, at_, to, m):
        f = frame_between(at_, V(to) - V(at_), (0, 1, 0))
        L = (V(to) - V(at_)).length
        with p.node(name), p.at(f):
            w0, w1, t = strut * 1.15, strut * .42, strut * .34
            p.prism([(-w0, -strut * .3), (-w0 * .55, -strut * .3), (-w1 * .2, L * .62), (w1 * .2, L * .62), (w0 * .55, -strut * .3), (w0, -strut * .3), (w1, L * .93), (w1 * .7, L + strut * .2), (-w1 * .7, L + strut * .2), (-w1, L * .93)], t, m)
            p.cyl((0, 0, 0), strut * .34, w0 * 2.25, 'steel', p.seg(14), .002, 'X')
            p.cyl((0, L, 0), strut * .3, w1 * 2.4, 'steel', p.seg(14), .002, 'X')
    scissor('GearLinkA', U, knee, 'cadmium')
    scissor('GearLinkB', Lw, knee, 'cadmium')
    for q, node in ((U, 'GearCollar' if kind == 'nose' else 'GearLeg'), (Lw, 'GearSlide')):
        with p.node(node):
            for s in (-1, 1):
                p.box((lx + s * strut * .28, q.y, face * strut * 1.08), (strut * .3, strut * .8, strut * .9), 'gloss', .002 * k)
    # Steering collar with its two jacks on a nose leg.
    with p.node('GearCollar' if p.fine or kind == 'nose' else 'GearLeg'), p.at(move(lx, 0, 0)):
        if kind == 'nose':
            p.lathe([(low - .1 * strut, strut * 1.0), (low - .1 * strut, strut * 1.42, .003 * k), (low + 1.1 * strut, strut * 1.42, .003 * k), (low + 1.1 * strut, strut * 1.1)], 'cast', n, (False, False))
            p.box((0, low + .5 * strut, -strut * 1.7), (strut * 1.0, strut * .7, strut * .8), 'cast', .003 * k)
        else:
            p.lathe([(low - .12 * strut, strut * .9), (low - .12 * strut, strut * 1.12, .002), (low + .02, strut * 1.12)], 'cast', n, (False, False))
    if kind == 'nose':
        for s in (-1, 1):
            a = V((s * strut * 1.9, low + 2.1 * strut, -strut * .6))
            p.pipe([a + V((0, 0, -strut * 1.6)), a + V((0, 0, strut * 1.4))], strut * .42, 'anodBlack', 14, 0, ('outlet', 'outlet'))
            p.lathe([(-strut * 1.62, 0), (-strut * 1.62, strut * .5, .002), (-strut * 1.2, strut * .5, .002), (-strut * 1.2, strut * .42)], 'cast', 14, (True, False), move(*a) @ turn('X', math.pi / 2))
            p.lathe([(strut * 1.0, strut * .5), (strut * 1.42, strut * .5, .002), (strut * 1.42, 0)], 'cast', 14, (False, True), move(*a) @ turn('X', math.pi / 2))
            p.box((s * strut * 1.3, a.y, a.z), (strut * 1.0, strut * .6, strut * 1.2), 'gloss', .003)
        # Lamps: two landing lights and a taxi light on a bar.
        yb = min(reach - strut * 2.2, low + (4.4 if track else 5.2) * strut)
        lamp = .075 if track else .05
        p.box((0, yb, strut * 1.15), (lamp * 3.0, strut * .5, strut * .5), 'cast', .003)
        for s in (-1, 1):
            f = move(s * lamp * 1.25, yb, strut * 1.2) @ turn('X', math.pi / 2 + .06)
            p.lathe([(-lamp * .5, lamp * .30), (-lamp * .3, lamp * .55), (0, lamp * .82), (lamp * .5, lamp * .94), (lamp * .52, lamp * 1.06, .001), (lamp * .8, lamp * 1.06, .001), (lamp * .8, lamp * .9)], 'anodBlack', p.seg(36), (True, False), f)
            # Reflector bowl behind a clear glass.
            p.lathe([(lamp * .8, lamp * .9), (lamp * .5, lamp * .80), (lamp * .15, lamp * .5), (lamp * .02, lamp * .16), (lamp * .02, 0)], 'chrome', p.seg(36), (False, True), f)
            p.lathe([(lamp * .02, lamp * .13), (lamp * .3, lamp * .10), (lamp * .32, 0)], 'lampWhite', 12, (False, True), f)
            if p.fine:
                p.lathe([(lamp * .77, lamp * .9), (lamp * .80, 0)], 'glass', p.seg(36), (False, False), f)
                for a_ in angles(6):
                    p.bolt(f @ polar(a_, lamp * .98, lamp * .8), .0036)
                p.pipe([f @ V((0, -lamp * .45, 0)), f @ V((0, -lamp * .45, 0)) + V((0, .02, -.02)), V((s * strut * .5, yb + strut * .9, strut * .75))], .004, 'cable', 6, .015, ('in', 'plug'))
        # Towing eyes on the slide.
        with p.node('GearSlide'):
            for s in (-1, 1):
                x = s * (track * .5 * .55 if track else w / 2 + strut * .75)
                p.torus(strut * .42, strut * .14, 0, 'steel', 14, 6, at=move(x, 0, strut * 1.1) @ turn('Z', math.pi / 2))
    # ---------------- folding brace: from the bay ahead of (or inboard of) the trunnion to the leg
    inward = fold == 'inward'
    by = reach - (reach - low) * (.34 if len(axles) > 1 else .46)
    span = (top - by) * 1.15
    if fold != 'up':
        Pb = V((lx, by, 0)) + (V((-strut * 1.2, 0, 0)) if inward else V((0, 0, strut * 1.25)))
        Pa = V((lx - span, top - strut * .2, 0)) if inward else V((lx, top - strut * .2, span))
        mid = (Pa + Pb) / 2
        drop = V((0, -1, 0))
        knee2 = mid + (drop - (Pb - Pa).normalized() * drop.dot((Pb - Pa).normalized())).normalized() * -(Pb - Pa).length * .035
        p.marks.update(GearBraceKnee=tuple(knee2), GearBraceEnd=tuple(Pb))
        p.origins.update(GearBraceA=tuple(Pa), GearBraceB=tuple(Pb))

        def brace(name, at_, to, m):
            f = frame_between(at_, V(to) - V(at_), (0, 0, 1) if inward else (1, 0, 0))
            L = (V(to) - V(at_)).length
            with p.node(name), p.at(f):
                # An I-section arm with eyes at both ends; the arms' width lies along the hinge.
                w_, t_ = strut * .62, strut * .5
                for s in (-1, 1):
                    p.box((0, L / 2, s * w_ * .72), (t_, L * .9, strut * .16), m, .001)
                p.box((0, L / 2, 0), (t_ * .4, L * .88, w_ * 1.4), m, 0)
                for y in (0, L):
                    p.cyl((0, y, 0), strut * .36, w_ * 1.9, m, p.seg(16), .002, 'Z')
                    p.cyl((0, y, 0), strut * .17, w_ * 2.3, 'steel', 8, 0, 'Z')
        brace('GearBraceA', Pa, knee2, 'gloss')
        brace('GearBraceB', Pb, knee2, 'gloss')
        for s in (-1, 1):
            e = V((0, 0, s * strut * .75)) if inward else V((s * strut * .75, 0, 0))
            c = (Pb + V((lx, by, 0))) / 2
            p.box(tuple(c + e), (strut * 1.1, strut * .9, strut * .24) if inward else (strut * .24, strut * .9, strut * 1.1), 'gloss', .002)
        # Side stay on a forward folding leg: two diagonal tubes to the trunnion's ends.
        for s in (-1, 1):
            if inward:
                a, b = V((lx, top, s * strut * 3.3)), V((lx, by - strut, s * strut * .6))
                p.pipe([a, b], strut * .34, 'gloss', 10, 0, ('outlet', 'lug'))
            else:
                a, b = V((lx + s * tw * .92, top, 0)), V((lx + s * strut * .6, by - strut * .4, 0))
                p.pipe([a, b], strut * .32, 'gloss', 10, 0, ('in', 'lug'))
        # ---------------- retraction jack, behind the leg
        ra = V((lx - span * .62, top - strut * .1, strut * 2.0)) if inward else V((lx, top - strut * .3, -span * .8))
        rb = V((lx - strut * 1.1, reach - strut * 1.6, strut * 1.0)) if inward else V((lx, reach - strut * 1.6, -strut * 1.15))
        p.origins.update(GearRamBody=tuple(ra), GearRamRod=tuple(rb))

    else:
        # Goes straight up between rails: a cross beam with its shoes, two raked stays down to the cylinder.
        p.cyl((0, top, 0), strut * .7, strut * 13, 'gloss', p.seg(24), .004, 'Z')
        for s in (-1, 1):
            p.pipe([V((0, top, s * strut * 5.4)), V((0, by, s * strut * .5))], strut * .42, 'gloss', 18, 0, ('in', 'lug'))
            p.box((0, top, s * strut * 6.4), (strut * 1.7, strut * 2.4, strut * .8), 'cadmium', .006)
    def bays():
        """Openings, doors, the leg's own fairing."""
        past = math.asin(max(0, min(.7, ((width if inward else 2 * R) / 2 + .06 - (top - reach)) / top)))
        clear = .025 + .05 * R
        if fold == 'up':
            hw = width / 2 + clear + .02
            z0, z1 = axles[-1] - R - clear, axles[0] + R + clear
            opening(p, [(-hw, hw, z0, z1, 1.88)], reach)
            # Three doors a side: the short ones by the leg stay open, the long ones over the wheels close behind them.
            mid = strut * 3.7
            for s_, side in ((-1, 'L'), (1, 'R')):
                for name, a, b in (('GearDoorAft', z0, -mid), ('GearDoor', -mid, mid), ('GearDoorFront', mid, z1)):
                    lid(p, name + side, *((-hw, 0) if s_ < 0 else (0, hw)), a, b, s_ * hw, reach)
        elif inward:
            room = well(lx, top, reach, R, width, axles, knee.z - strut * .45, U.y)
            hz = strut * 2.75 + .012
            slot = (room[1], lx + strut * 2.3 + .02, -hz, hz, sink + strut * 2.2)
            fairing(p, lx, strut, low, reach)
            opening(p, [slot, room], reach)
            lid(p, 'GearDoorWell', *room[:4], room[0], reach)
            lid(p, 'GearPanel', room[1], slot[1], -hz, hz, slot[1], reach, hang=False)
        else:
            hw = (max(width, 2 * tw + strut) + 2 * clear) / 2
            # A single wheel beside its leg: the opening spans both.
            mid_ = lx / 2 if single_main else 0
            if single_main:
                hw = (w / 2 - (lx - tw - strut * .5)) / 2 + clear
                mid_ = (w / 2 + (lx - tw - strut * .5)) / 2
            z0 = -max(span * .95, strut * 3.6) - strut
            z1 = top * math.cos(past) + R + clear
            zs_ = span + strut * 2.2
            depth = top + top * math.sin(past) + R - reach + .15
            opening(p, [(mid_ - hw, mid_ + hw, z0, z1, depth)], reach)
            # What is open while the leg is down: as much as the brace ahead of it and the jack behind it pass through. The rest
            # shuts again.
            cross = lambda lo, hi: max(0, min(1, (reach - lo) / (hi - lo)))
            fore = strut * 1.25 + (span - strut * 1.25) * cross(by, top - strut * .2) + strut * 1.4
            aft = -(strut * 1.15 + (span * .8 - strut * 1.15) * cross(reach - strut * 1.6, top - strut * .3)) - strut * 1.2
            fore, aft = min(fore, z1 - .1), max(aft, z0 + .08)
            for s_, side in ((-1, 'L'), (1, 'R')):
                x0, x1 = (mid_ - hw, mid_) if s_ < 0 else (mid_, mid_ + hw)
                for name, a, b in (('GearDoorAft', z0, aft), ('GearDoor', aft, fore), ('GearDoorFront', fore, z1)):
                    lid(p, name + side, x0, x1, a, b, mid_ + s_ * hw, reach)
    if not p.fine:
        # Places of the pieces only the detailed level draws: the game takes the leg's mechanism from the light one.
        if fold != 'up':
            p.marks.update(GearRamBody=tuple(ra), GearRamRod=tuple(rb))
        if kind != 'nose':
            p.marks.update(GearCollar=(lx, 0, 0))
        bays()
        return p
    if fold != 'up':
        # ---------------- retraction jack
        LL = (rb - ra).length
        with p.node('GearRamBody'):
            f = along(rb - ra, ra)
            p.lathe([(0, strut * .3), (strut * .5, strut * .48, .002), (LL * .62, strut * .48, .002), (LL * .62, strut * .34)], 'anodBlack', p.seg(18), (True, False), f)
            p.cyl((0, 0, 0), strut * .34, strut * .8, 'steel', p.seg(12), .001, 'Z' if inward else 'X', f)
        with p.node('GearRamRod'):
            f = along(ra - rb, rb)
            p.lathe([(0, strut * .24), (LL * .62, strut * .24)], 'chrome', p.seg(14), (False, False), f)
            p.cyl((0, 0, 0), strut * .36, strut * .8, 'steel', p.seg(12), .001, 'Z' if inward else 'X', f)
        p.box(tuple((rb + V((lx, rb.y, 0))) / 2), (strut * .8, strut * .8, strut * .8), 'gloss', .002)
    # ---------------- lines: brake and steering hoses, harness
    if p.fine:
        back = -1 if kind == 'nose' else 1
        for i, (r_, m, off) in enumerate(((.0055 * k ** .5, 'rubber', .32), (.0055 * k ** .5, 'rubber', -.32), (.004 * k ** .5, 'kapton', .0))):
            a = back * math.pi / 2 + off
            q = lambda y, r=1.12: V((lx + strut * r * math.cos(a), y, strut * r * math.sin(a)))
            foot = [q(low + 1.4 * strut, 1.25), q(low + .4 * strut, 1.9), q(low - .8 * strut, 2.0)] if kind != 'nose' else [q(low + 1.6 * strut, 1.15)]
            target = V((lx, ly + strut * .6, 0))
            pts = [q(reach - .5 * strut, 1.2), q(reach - 2.6 * strut), q(low + 3.0 * strut), *foot]
            if kind != 'nose':
                # The hose hangs in a bow that has slack for the travel; it is fixed at the cylinder and at the axle.
                p.pipe(pts + [target + V((0, travel * .2, back * strut * 1.3)), target], r_, m, 7, strut * 1.4, ('in', 'in' if kind == 'bogie' else 'nut'), clamps=strut * 4, stand=lambda v: V((lx - v.x, 0, -v.z)))
            else:
                p.pipe(pts + [V((lx + strut * .9 * math.cos(a), low + .8 * strut, strut * .9 * math.sin(a)))], r_, m, 7, strut * 1.0, ('in', 'plug' if i == 2 else 'nut'), clamps=strut * 4, stand=lambda v: V((lx - v.x, 0, -v.z)))
        # Ground lock pin with its flag.
        if fold != 'up':
          qf = V((lx + strut * .3, by + strut * .2, strut * 1.7 if not inward else strut * 1.2))
          p.box(tuple(qf + V((strut * .3, -strut * 1.3, strut * .3))), (strut * .5, strut * 2.4, .0016), 'tag', 0)
    bays()
    return p


def strip(p, a, b, m, want, closed=True):
    """Quads between two rows of points, wound so that the first one faces `want` (a direction for a point)."""
    n = len(a)
    q = [V(v) for v in a] + [V(v) for v in b]
    i = next(i for i in range(n - 1) if (q[i + 1] - q[i]).length > 1e-6 and (q[n + i] - q[i]).length > 1e-6)
    nrm = (q[i + 1] - q[i]).cross(q[n + i] - q[i])
    p.add(q, [(i, (i + 1) % n, n + (i + 1) % n, n + i) for i in range(n if closed else n - 1)], m, flip=nrm.dot(want(q[i])) < 0)


def fairing(p, lx, strut, low, reach):
    """The leg's own door: a curved panel on its outboard side that lies in the wing's slot when the leg is up. Thickness, a
    joggled edge with its fasteners, a lower edge cut round the tyre, two links to the cylinder."""
    w_ = strut * 2.75
    x_ = lx + strut * 2.3
    t = strut * .16
    y0, y1 = low + strut * 1.3, reach - .012
    nz, ny = (9, 7) if p.fine else (5, 4)
    def at_(i, j, d=0.0):
        z = -w_ + 2 * w_ * j / (nz - 1)
        foot = y0 + strut * .9 * (abs(z) / w_) ** 2
        return V((x_ - strut * .28 * (z / w_) ** 2 - d, foot + (y1 - foot) * i / (ny - 1), z))
    outer, inner = ([at_(i, j, d) for i in range(ny) for j in range(nz)] for d in (0, t))
    faces = [(nz * i + j, nz * i + j + 1, nz * i + j + 1 + nz, nz * i + j + nz) for i in range(ny - 1) for j in range(nz - 1)]
    p.add(outer, faces, 'cowl', flip=True)
    p.add(inner, faces, 'gloss')
    ids = [j for j in range(nz)] + [nz * i + nz - 1 for i in range(1, ny)] + [nz * (ny - 1) + j for j in range(nz - 2, -1, -1)] + [nz * i for i in range(ny - 2, 0, -1)]
    c = V((x_, (y0 + y1) / 2, 0))
    strip(p, [outer[i] for i in ids], [inner[i] for i in ids], 'cowl', lambda q: q - c)
    if p.fine:
        for i in range(ny - 1):
            for j, dz in ((0, 1), (nz - 1, -1)):
                for u in (.25, .75):
                    q = outer[nz * i + j].lerp(outer[nz * (i + 1) + j], u) + V((0, 0, dz * strut * .28))
                    q.x = x_ - strut * .28 * (q.z / w_) ** 2
                    p.lathe([(0, .0042), (.0006, .004), (.0006, 0)], 'steel', 8, (False, True), along((1, 0, 0), q))
        for y in (.3, .62):
            run = [V((x_ - strut * .28 * u * u - t, c.y + (y - .46) * (y1 - y0), u * w_)) for u in (-.86, -.6, -.3, 0, .3, .6, .86)]
            p.sweep(run, [(-strut * .17, -.002), (strut * .17, -.002), (strut * .13, strut * .26), (-strut * .13, strut * .26)], 'gloss', [(-1, 0, 0)] * 7)
        p.box((x_ + .0003, y0 + (y1 - y0) * .7, strut * .9), (.001, strut * .5, strut * .8), 'cable', 0)
    for y in (y0 + strut * 1.6, y1 - strut * 1.6):
        for s in (-1, 1):
            p.pipe([V((lx, y, 0)), V((x_ - t - strut * .28, y, s * strut * 1.2))], strut * .17, 'cadmium', 10, 0, ('lug', 'outlet'))
            p.box((x_ - t - strut * .2, y, s * strut * 1.2), (strut * .3, strut * .5, strut * .5), 'cadmium', .002)


def well(lx, top, reach, R, width, axles, link=0.0, up=0.0):
    """The room over the wheels of a leg that lies inboard (landing-gear.ts legFold): x0, x1, z0, z1, depth over the skin. `link`:
    how far aft the torque link's knee reaches."""
    past = math.asin(max(0, min(.7, (width / 2 + .06 - (top - reach)) / top)))
    clear = .025 + .05 * R
    out = R * math.cos(past) + width / 2 * math.sin(past) + clear
    hi = top + top * math.sin(past) + width / 2 * math.cos(past) + R * math.sin(past) - reach
    return lx - top * math.cos(past) - out, max(lx - top * math.cos(past) + out, lx - (top - up) * math.cos(past) + .06), min(axles[-1] - R - clear, link), axles[0] + R + clear, hi + .06 + .1 * top


def lid(p, name, x0, x1, z0, z1, hinge, reach, hang=True):
    """A door as a grid the game lays on the skin, flush with it: skin, folded edge 24 mm deep, a black seal, an inner pan with
    ribs, hinge arms. `hinge`: the X of its turning edge."""
    p.origins[name] = (hinge, reach, (z0 + z1) / 2)
    p.apart.add(name)
    p.soften[name] = .3  # few points between many ribs: their shade would lie in clouds
    w, L = x1 - x0, z1 - z0
    g, T_ = .0045, max(.024, min(.05, .06 * w))
    many = getattr(p, 'many', False)
    nx = (max(4, min(9, round(w / (.14 if many else .07)))) if p.fine else 2 if many else 3) + 1
    nz = (max(5, min(24, round(L / (.15 if many else .09)))) if p.fine else (3 if L > 1.2 else 2) if many else 6) + 1
    xs = [x0 + g + (w - 2 * g) * j / (nx - 1) for j in range(nx)]
    zs = [z0 + g + (L - 2 * g) * i / (nz - 1) for i in range(nz)]
    s = 1 if hinge < (x0 + x1) / 2 else -1  # the way the door reaches from its hinge
    with p.node(name):
        faces = [(nx * i + j, nx * i + j + 1, nx * (i + 1) + j + 1, nx * (i + 1) + j) for i in range(nz - 1) for j in range(nx - 1)]
        outer = [V((x, reach, z)) for z in zs for x in xs]
        p.add(outer, faces, 'cowl')
        loop = [nx * i for i in range(nz)] + [nx * (nz - 1) + j for j in range(1, nx)] + [nx * i + nx - 1 for i in range(nz - 2, -1, -1)] + [j for j in range(nx - 2, 0, -1)]
        c = V(((x0 + x1) / 2, 0, (z0 + z1) / 2))
        away = lambda q: V((q.x - c.x, 0, q.z - c.z))
        rim_ = [outer[i] for i in loop]
        def inset(d, y):
            out = []
            for q in rim_:
                x = min(max(q.x, x0 + g + d), x1 - g - d)
                z = min(max(q.z, z0 + g + d), z1 - g - d)
                out.append(V((x, reach + y, z)))
            return out
        edge = inset(0, T_)
        # Its edge is bare: seen from the side a door shows how thick it is. One that shuts again behind the leg is
        # dark there: its joint is a line, not a bright wire.
        strip(p, rim_, edge, 'graphite' if any(k in name for k in ('Front', 'Aft', 'Well')) else 'aluminium', away)
        if p.fine:
            a, b, d = inset(.012, T_), inset(.016, T_ + .004), inset(.026, T_ + .004)
            e, f_ = inset(.03, T_), inset(.045, .006)
            up = lambda q: V((0, 1, 0))
            for u, v, m, want in ((edge, e, 'rubber', up), (e, f_, 'gloss', up)) if many else ((edge, a, 'gloss', up), (a, b, 'rubber', up), (b, d, 'rubber', up), (d, e, 'rubber', up), (e, f_, 'gloss', up)):
                strip(p, u, v, m, want)
        pan = [V((min(max(q.x, x0 + g + .045), x1 - g - .045), reach + (.006 if p.fine else T_), min(max(q.z, z0 + g + .045), z1 - g - .045))) if p.fine else V((q.x, reach + T_, q.z)) for q in outer]
        p.add(pan, faces, 'gloss', flip=True)
        if p.fine:
            count = max(2, round(L / (.26 if many else .17)))
            for i in range(1, count):
                z = z0 + L * i / count
                run = [V((min(max(x, x0 + .035), x1 - .035), reach + .012, z)) for x in xs]
                p.sweep(run, [(-.009, -.005), (.009, -.005), (.006, .011), (-.006, .011)], 'gloss', [(0, 1, 0)] * nx)
            for t in ((.5,) if w < .5 else (.33, .67)):
                run = [V((x0 + w * t, reach + .011, min(max(z, z0 + .035), z1 - .035))) for z in zs]
                p.sweep(run, [(-.007, -.004), (.007, -.004), (.005, .010), (-.005, .010)], 'gloss', [(0, 1, 0)] * nz)
            if hang:
                for t in (.12, .88) if L < 1.6 else (.08, .36, .64, .92):
                    z = z0 + L * t
                    q = V((hinge, reach, z))
                    arm = [q + V((s * .10, .022, 0)), q + V((s * .05, .045, 0)), q + V((s * .012, .062, 0)), q + V((-s * .012, .052, 0)), q + V((-s * .004, .018, 0))]
                    p.sweep(arm, [(-.011, -.008), (.011, -.008), (.011, .008), (-.011, .008)], 'cadmium', [(0, 0, 1)] * 5)
        if p.fine and hang and w > .1:
            # Its jack: from the pan up into the bay, as it stands when the door hangs open.
            k = min(1, w / .6)
            for z in ((z0 + z1) / 2,) if L < 1.3 else (z0 + L * .22, z0 + L * .78):
                a, b = V((hinge + s * w * .52, reach + .03, z)), V((hinge - s * .108 * k, reach + .155 * k, z))
                p.box(tuple(a), (.05 * k, .03, .06 * k), 'cadmium', .003 * k)
                p.pipe([a, a.lerp(b, .55)], .004 + .007 * k, 'chrome', 10, 0, ('lug', 'in'))
                p.pipe([a.lerp(b, .5), b], .006 + .013 * k, 'anodBlack', 12, 0, ('outlet', 'outlet'))
        if p.fine and hang and w > .2:
            # Latch handle's red mark.
            p.box((x0 + w * (.8 if s > 0 else .2), reach - .0004, z0 + L * .3), (.012, .001, .05), 'tag', 0)


def opening(p, rects, reach, corner=.045):
    """GearBay: what is seen through the hole the game cuts into the skin (skin-openings.ts, by the marks GearCut<i>A/B): a lip
    round it, walls, roof, frames, lines. `rects`: [(x0, x1, z0, z1, depth)], the second one adjoins the first inboard."""
    for i, (x0, x1, z0, z1, d) in enumerate(rects):
        # The first one reaches into its neighbour, so that no rounded corner is left between them.
        lap = .1 if i == 0 and len(rects) > 1 else 0
        p.marks['GearCut%dA' % i] = (x0 - lap, reach, z0)
        p.marks['GearCut%dB' % i] = (x1, reach, z1)
    if len(rects) == 1:
        x0, x1, z0, z1, _ = rects[0]
        poly = [(x0, z0), (x1, z0), (x1, z1), (x0, z1)]
    else:
        (s0, s1, u0, u1, _), (w0, w1, v0, v1, _) = rects
        poly = [(w0, v0), (w1, v0), (w1, u0), (s1, u0), (s1, u1), (w1, u1), (w1, v1), (w0, v1)]
    line = fillet(poly + [poly[0]], corner, 4 if p.fine else 2)[:-1]
    step = .07 if p.fine else .3
    pts = []
    for a, b in zip(line, line[1:] + line[:1]):
        k = max(1, math.ceil(math.dist(a, b) / step))
        pts += [(a[0] + (b[0] - a[0]) * i / k, a[1] + (b[1] - a[1]) * i / k) for i in range(k)]
    n = len(pts)
    out = []
    for i in range(n):
        a, b = V((*pts[i - 1], 0)), V((*pts[(i + 1) % n], 0))
        t = (b - a).normalized()
        out.append((t.y, -t.x))
    row = lambda d, y: [V((x + ox * d, reach + y, z + oz * d)) for (x, z), (ox, oz) in zip(pts, out)]
    inward_ = lambda i: V((-out[i][0], 0, -out[i][1]))
    split = rects[1][1] if len(rects) > 1 else None
    depth_at = lambda x: rects[1][4] if split is not None and x <= split + 1e-4 else rects[0][4]
    near = lambda q: V((-out[min(range(n), key=lambda i: (pts[i][0] - q.x) ** 2 + (pts[i][1] - q.z) ** 2)][0], 0, -out[min(range(n), key=lambda i: (pts[i][0] - q.x) ** 2 + (pts[i][1] - q.z) ** 2)][1]))
    with p.node('GearBay'):
        down = lambda q: V((0, -1, 0))
        strip(p, row(.012, -.0018), row(.0, -.0018), 'cowl', down)
        if p.fine:
            strip(p, row(.013, -.0002), row(.012, -.0018), 'cowl', near and (lambda q: -near(q)))
            strip(p, row(0, -.0018), row(0, .03), 'bayPaint', near)
        levels = (.03, .034, .4, .8, 1) if p.fine else (-.0018, 1)
        rows = [[V((x, reach + (t if t < 0 else .03 if t == .03 else .034 if t == .034 else .034 + (depth_at(x) - .034) * t), z)) for x, z in pts] for t in levels]
        with p.tone(soot=lambda v: .12):
            for a, b in zip(rows, rows[1:]):
                strip(p, a, b, 'bayPaint', near)
            for k, (x0, x1, z0, z1, d) in enumerate(rects):
                p.add([V((x0 - .01, reach + d, z0 - .01)), V((x1 + .01, reach + d, z0 - .01)), V((x1 + .01, reach + d, z1 + .01)), V((x0 - .01, reach + d, z1 + .01))], [(0, 1, 2, 3)], 'bayPaint')
            if len(rects) > 1 and rects[1][4] > rects[0][4]:
                x, z0, z1 = split, rects[0][2], rects[0][3]
                a, b = reach + rects[0][4], reach + rects[1][4]
                strip(p, [V((x, a, z0)), V((x, a, z1))], [V((x, b, z0)), V((x, b, z1))], 'bayPaint', lambda q: V((-1, 0, 0)), closed=False)
        if not p.fine:
            return
        for k, (x0, x1, z0, z1, d) in enumerate(rects):
            y1 = reach + d
            long_z = z1 - z0 >= x1 - x0
            lo, hi, a, b = (z0, z1, x0, x1) if long_z else (x0, x1, z0, z1)
            put = (lambda u, y, v: (u, y, v)) if long_z else (lambda u, y, v: (v, y, u))
            count = max(2, round((hi - lo) / .24))
            for i in range(count):
                v = lo + (hi - lo) * (i + .5) / count
                p.box(put((a + b) / 2, y1 - .018, v), put(b - a, .036, .014), 'bayPaint', 0)
                p.box(put((a + b) / 2, y1 - .035, v), put(b - a, .004, .036), 'bayPaint', 0)
                for side in (-1, 1):
                    u = a if side < 0 else b
                    if len(rects) > 1 and not long_z is None and k == 0 and False:
                        continue
                    # Not across the mouth between slot and well.
                    if len(rects) > 1 and k == 1 and long_z and side > 0 and rects[0][2] - .02 < v < rects[0][3] + .02:
                        continue
                    p.box(put(u - side * .011, reach + .05 + (d - .05) / 2, v), put(.022, d - .06, .014), 'bayPaint', 0)
            # Hydraulic lines and a loom along the roof, clamped to the frames.
            for off, r, m in ((.16, .008, 'steel'), (.23, .008, 'steel'), (.80, .0065, 'kapton')):
                u = a + (b - a) * off
                p.pipe([V(put(u, y1 - .046, lo + .004)), V(put(u, y1 - .046, hi - .004))], r, m, 8, 0, ('outlet', 'outlet'))


SPECS = {
    # Kestrel: single-seat jet, 1.35 m body.
    'gearNoseLight': dict(R=.225, w=.16, track=0, axles=(0,), reach=.8, sink=.14, strut=.041, travel=.25, fold='forward', kind='nose'),
    'gearMainLight': dict(R=.31, w=.19, track=0, axles=(0,), reach=.75, sink=.16, strut=.050, travel=.25, fold='forward', kind='main', lift=.035),
    # Heron: twin legs, 0.7 m tyres ahead and 0.8 m under the wing, 1.3 m from axle to skin.
    'gearNoseTwin': dict(R=.35, w=.22, track=.45, axles=(0,), reach=1.3, sink=.22, strut=.068, travel=.36, fold='forward', kind='nose'),
    'gearMainTwinBody': dict(R=.40, w=.24, track=.45, axles=(0,), reach=1.3, sink=.2, strut=.081, travel=.36, fold='forward', kind='main', lift=.05),
    'gearMainTwin': dict(R=.40, w=.24, track=.45, axles=(0,), reach=1.3, sink=.2, strut=.081, travel=.36, fold='inward', kind='main', lift=.05),
    # Heavy lifter.
    'gearNoseHeavy': dict(R=.60, w=.40, track=.70, axles=(0,), reach=1.9, sink=.34, strut=.14, travel=.5, fold='forward', kind='nose', lift=.05),
    'gearBogie': dict(R=.6, w=.42, track=.98, axles=(1.32, 0, -1.32), reach=1.9, sink=.34, strut=.14, travel=.5, fold='inward', kind='bogie'),
    'gearBogieBody': dict(R=.74, w=.46, track=.94, axles=(1.32, -1.32), reach=1.9, sink=.34, strut=.155, travel=.5, fold='up', kind='bogie', lift=.14),
}
def raised(ident, level, spec):
    p, lift = gear(ident, level, **spec), spec.get('lift', 0)
    for points in (p.origins, p.marks):
        for name, (x, y, z) in list(points.items()):
            points[name] = (x, y + lift, z)
    return p


build_all({ident: (lambda i, l, s=s: raised(i, l, s)) for ident, s in SPECS.items()})
