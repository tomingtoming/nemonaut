"""People and what they look at: suited crew with gloves, boots, folds and a helmet whose visor has a clean edge, and
displays that show something. Shared by the cockpits, the capsule and the boats (generate_hero_command.py, ..._marine.py).
"""
from nemonaut_hero import *

V = Vector


def patch(p, rings, m, centre, closed=True, end=False, probe=0):
    """Skin through rings that need not be closed bodies; it faces away from `centre`. `end`: the last ring is a point."""
    a, b, c = V(rings[probe][0]), V(rings[probe][1]), V(rings[probe + 1][0])
    flip = (b - a).cross(c - a).dot(a - V(centre)) < 0
    p.loft(rings, m, (False, end), closed=closed, flip=flip)


def ring_at(q, x, y, a, b, n, power=2.0, wave=0.0):
    """Section round `q` in the plane of x and y: a superellipse of half axes a and b; `wave`: creases of the cloth."""
    out = []
    for i in range(n):
        t = TAU * i / n
        c, s = math.cos(t), math.sin(t)
        k = 1 + wave * math.sin(3 * t + 1.1) if wave else 1
        out.append(q + x * (a * k * math.copysign(abs(c) ** (2 / power), c)) + y * (b * k * math.copysign(abs(s) ** (2 / power), s)))
    return out


def limb(p, joints, radii, m, n=18, cuff=0.0):
    """A sleeve or a trouser leg over a bent joint: the cloth is pressed into deep folds on the inner side of the bend and
    drawn smooth over the outer one, slack folds run slantwise between them, and it bags over the end. `cuff`: how much
    wider the end is than the wrist in it."""
    a, b, c = (V(q) for q in joints)
    r0, r1, r2 = radii
    if not p.fine:
        path = smooth([a, b, c], .10, 1)
        total = length_of(path)
        knee = (b - a).length / ((b - a).length + (c - b).length)
        pts, rs = [], []
        for t in sorted({0, round(knee * .6, 3), round(knee, 3), 1}):
            q, _ = walk(path, min(total - 1e-4, max(1e-5, total * t)))
            pts.append(q)
            rs.append(r0 + (r1 - r0) * t / knee if t < knee else r1 + (r2 - r1) * (t - knee) / (1 - knee))
        p.taper(pts, rs, m, 8)
        return
    path = smooth([a, b, c], .11, 6)
    total = length_of(path)
    knee = (b - a).length / ((b - a).length + (c - b).length)
    inner = ((a - b).normalized() + (c - b).normalized())
    bent = min(1, inner.length / 1.2)  # 0 straight, 1 folded to a right angle or more
    inner = inner.normalized() if inner.length > 1e-3 else V((0, 0, 1))
    seed = (a.x * 7.3 + c.z * 5.1 + r0 * 40) % TAU
    marks = sorted({round(i / 26, 4) for i in range(27)} | {round(knee + d, 4) for d in (-.09, -.065, -.04, -.02, 0, .02, .04, .065, .09)})
    rings = []
    for t in marks:
        q, d = walk(path, min(total - 1e-4, max(1e-5, total * t)))
        x = (inner - d * inner.dot(d)).normalized()
        y = d.cross(x)
        r = r0 + (r1 - r0) * t / knee if t < knee else r1 + (r2 - r1) * (t - knee) / (1 - knee)
        near = math.exp(-((t - knee) / .10) ** 2)
        # Slack just over the end, gathered in at the very end.
        r *= 1 + (.16 + cuff) * math.exp(-((t - .93) / .055) ** 2)
        ring = []
        for i in range(n):
            g = TAU * i / n
            within = max(0, math.cos(g)) ** 1.5
            k = 1 + near * bent * (within * (.10 + .24 * math.sin((t - knee) * 105 + 1.6)) + .09 * max(0, -math.cos(g)))
            k += (1 - .8 * near) * (.062 * math.sin(t * 25 + 1.7 * math.sin(g + seed) + seed) * (.45 + .55 * math.cos(g - seed)) + .030 * math.sin(t * 58 - 2 * g + 2 * seed))
            ring.append(q + (x * math.cos(g) + y * math.sin(g)) * (r * k))
        rings.append(ring)
    p.loft(rings, m, (True, True))


def glove(p, wrist, way, palm, curl=.9, hand=1, m='graphite', cuff='steel'):
    """`way`: from the wrist to the knuckles; `palm`: where the palm looks; `curl` 0 flat ... 1 a fist round a grip."""
    way = V(way).normalized()
    palm = V(palm)
    palm = (palm - way * palm.dot(way)).normalized()
    side = way.cross(palm) * hand  # toward the thumb
    wrist = V(wrist)
    p.lathe([(-.022, .030), (-.022, .041, .004), (.006, .041, .004), (.012, .030)], cuff, p.seg(20) if p.fine else 6, (False, False), along(way, wrist))
    n = 14 if p.fine else 6
    rows = [(-.01, .027, .024), (.022, .034, .021), (.05, .041, .019), (.082, .042, .017), (.094, .038, .010)]
    p.loft([ring_at(wrist + way * d, side, palm, a, b, n, 2.6) for d, a, b in (rows if p.fine else rows[::2])], m)
    bend = lambda t: (way * math.cos(t) + palm * math.sin(t)).normalized()
    if not p.fine:
        q = wrist + way * .082
        e = q + bend(.8 * curl) * .035
        p.loft([ring_at(q, side, bend(math.pi / 2 + .4 * curl), .038, .014, 6), ring_at(e, side, bend(math.pi / 2 + curl), .036, .012, 6), ring_at(e + bend(1.9 * curl) * .035, side, bend(math.pi / 2 + 1.9 * curl), .03, .010, 6)], m)
        return
    for i in range(4):
        q = wrist + way * (.080 - .004 * abs(i - 1.3)) + side * ((1.5 - i) * .0205)
        long = (.036, .040, .037, .030)[i]
        pts, a = [q], 0
        for k in range(3):
            a += curl * (.55, .95, .75)[k]
            pts.append(pts[-1] + bend(a) * long * (1, .72, .58)[k])
        p.taper([pts[0], pts[0].lerp(pts[1], .5), pts[1], pts[2], pts[3]], [.0118, .0112, .0116, .0106, .0068], m, 8)
    # The thumb closes from the side.
    q = wrist + way * .028 + side * .030
    out = (way * .75 + side * .65).normalized()
    b = q + out * .034
    c = b + (way * .75 + palm * (.3 + .75 * curl) + side * .1).normalized() * .030
    d = c + (way * .5 + palm * (.2 + 1.1 * curl) - side * .35 * curl).normalized() * .024
    p.taper([q, b, c, d], [.0145, .0135, .0125, .0075], m, 8)


def boot(p, ankle, toe, up, m='graphite', sole='rubber'):
    """Laced boot; `ankle`: where the shin ends, .085 over the sole."""
    toe, up = V(toe).normalized(), V(up)
    up = (up - toe * up.dot(toe)).normalized()
    side = toe.cross(up)
    base = V(ankle) - up * .085
    n = 16 if p.fine else 8
    rows = [(-.076, .022, .030), (-.066, .036, .074), (-.03, .042, .104), (.012, .043, .106), (.045, .043, .086), (.085, .047, .066), (.125, .049, .055), (.16, .044, .048), (.183, .026, .032)]
    rows = rows if p.fine else rows[1::2] + rows[-1:]
    p.loft([ring_at(base + toe * d + up * (.016 + h / 2), side, up, w, h / 2, n, 2.6) for d, w, h in rows], m)
    p.lathe([(-.02, .047), (.03, .053, .006), (.055, .056, .008), (.062, .044)], m, p.seg(20) if p.fine else 6, (False, False), along(up, V(ankle) + up * .005))
    outline = [(-.080, .020), (-.066, .038), (.03, .041), (.09, .050), (.14, .050), (.178, .034), (.192, .012)]
    outline = outline + [(d, -w) for d, w in reversed(outline)]
    frame = Matrix((tuple(toe), tuple(side), tuple(up))).transposed().to_4x4()
    p.prism(outline, .022, sole, Matrix.Translation(base + up * .011) @ frame)
    if p.fine:
        for i in range(4):
            q = base + toe * (.052 + .017 * i) + up * (.100 - .0085 * i)
            p.box((0, 0, 0), (.05, .005, .004), 'strap', .001, Matrix.Translation(q) @ Matrix((tuple(side), tuple(toe), tuple(up))).transposed().to_4x4())


def helmet(p, head, way, up, shell='helmet', stripe='accent', size=(.128, .142, .146), mask=False):
    """Shell in polar coordinates about the way the visor looks, so that its opening is a true curve: a rim round it, the
    visor lying in the rim. `head`: the middle of the head; the neck ring belongs to the suit."""
    way, up = V(way).normalized(), V(up)
    up = (up - way * up.dot(way)).normalized()
    side = way.cross(up)
    head = V(head)
    sx, sy, sz = size
    n = 44 if p.fine else 12

    def at(alpha, phi, k=1.0):
        s = math.sin(alpha)
        return head + (side * (sx * s * math.cos(phi)) + way * (sy * math.cos(alpha)) + up * (sz * s * math.sin(phi))) * k
    # The opening: wide, flatter below.
    wide, high, low = math.radians(74), math.radians(40), math.radians(30 if not mask else 16)

    def rim(phi):
        c, s = abs(math.cos(phi)) / wide, abs(math.sin(phi)) / (high if math.sin(phi) > 0 else low)
        return (c ** 2.7 + s ** 2.7) ** (-1 / 2.7)
    phis = [TAU * i / n for i in range(n)]
    back = (0, .10, .22, .4, .6, .8, 1) if p.fine else (0, .35, .7, 1)
    shell_rings = [[at(rim(f) + .06 + (math.pi - rim(f) - .06) * t, f) for f in phis] for t in back]
    patch(p, shell_rings, shell, head, end=False)
    # Rim: rises from the shell, turns in over the visor.
    section = [(.075, 1.0), (.065, 1.028), (.012, 1.034), (-.008, 1.022), (-.012, .965)] if p.fine else [(.07, 1.0), (.0, 1.03), (-.01, .96)]
    rows = [[at(rim(f) + da, f, k) for f in phis] for da, k in section]
    patch(p, rows, 'anodBlack', head)
    patch(p, [[at(max(1e-3, (rim(f) - .004) * t), f, 1.004 - .012 * t) for f in phis] for t in ((1, .8, .55, .3, .12, 0) if p.fine else (1, .5, 0))], 'darkGlass', head)
    if not p.fine:
        return
    # Ear cups with their screws and a stripe over the crown.
    for s in (-1, 1):
        f = along(side * s, head + side * (s * sx * .93) - way * .03 - up * .012)
        p.lathe([(-.01, .046), (.012, .046, .005), (.017, .034, .003), (.019, .03), (.019, 0)], 'graphite', 22, (False, True), f)
        p.box((0, .021, 0), (.03, .004, .009), 'steel', .001, f)
    arc = [math.radians(a) for a in range(52, 172, 8)]
    q = lambda a, w: head + side * w + (way * (sy * math.cos(a)) + up * (sz * math.sin(a))) * (1.008 if abs(w) < .02 else 1.004)
    patch(p, [[q(a, w) for a in arc] for w in (-.019, 0, .019)], stripe, head, closed=False)


def bare_head(p, neck, way, up, skin='face', hair='hair', cap=None, headset=True, collar='shirt', shades=False):
    """A head without a helmet on its neck in an open collar: hair, eyes under their lids (`shades`: sun glasses, for those
    who fly toward the sun), a headset with its microphone. `neck`: where
    the collar lies; `cap`: None, 'officer' (white crown, dark band, peak) or 'watch' (a knitted cap)."""
    way, up = V(way).normalized(), V(up)
    up = (up - way * up.dot(way)).normalized()
    side = way.cross(up)
    c = V(neck) + up * .150
    at = lambda s, f, h: c + side * s + way * f + up * h
    n = 24 if p.fine else 8
    rows = [(-.117, .020, .018, .062), (-.108, .036, .034, .054), (-.085, .049, .056, .034), (-.055, .061, .076, .014), (-.02, .068, .088, .004), (.02, .073, .095, 0), (.055, .074, .096, -.002),
            (.085, .066, .084, -.004), (.105, .050, .064, -.006), (.118, .026, .034, -.006), (.122, .004, .005, -.006)]
    if not p.fine:
        rows = [rows[i] for i in (0, 2, 4, 6, 8, 10)]
    p.loft([ring_at(at(0, f, h), side, way, a, b, n, 2.1) for h, a, b, f in rows], skin)
    p.taper([at(0, -.018, -.175), at(0, -.012, -.11), at(0, -.004, -.06)], [.060, .054, .052], skin, n)
    # Collar, open at the front.
    p.lathe([(-.026, .080), (-.014, .078), (.012, .070), (.018, .062)], collar, p.seg(28) if p.fine else 8, (False, False), along(up - way * .25, V(neck) - way * .010))
    # Hair: a shell that lies behind the face and comes forward over the brow.
    shell = [(-.075, .052, .050, -.030), (-.04, .070, .072, -.026), (.0, .076, .080, -.024), (.04, .079, .088, -.018), (.075, .075, .092, -.006), (.10, .060, .076, -.004), (.118, .038, .048, -.005), (.129, .005, .006, -.006)]
    if not p.fine:
        shell = shell[::2] + shell[-1:]
    if cap == 'watch':
        shell = [(h, a - .002, b - .012, f - .012) for h, a, b, f in shell if h < .05]  # what the cap leaves of it
    p.loft([ring_at(at(0, f, h), side, way, a, b, n, 2.1) for h, a, b, f in shell], hair)
    frame = Matrix((tuple(side), tuple(up), tuple(way))).transposed().to_4x4()
    here = Matrix.Translation(c) @ frame
    if p.fine:
        p.taper([at(0, .086, .022), at(0, .100, -.006), at(0, .108, -.022), at(0, .092, -.034)], [.006, .0095, .0125, .007], skin, 10)
        # The mouth: two lips and the line between them; the chin under it.
        lips = 'faceDeep' if skin == 'face' else 'hair'
        p.taper([at(-.021, .080, -.060), at(-.008, .0885, -.0575), at(0, .0885, -.0590), at(.008, .0885, -.0575), at(.021, .080, -.060)], [.0012, .0034, .0030, .0034, .0012], lips, 8)
        p.taper([at(-.019, .080, -.062), at(0, .0885, -.0665), at(.019, .080, -.062)], [.0012, .0042, .0012], skin, 8)
        for s in (-1, 1):
            p.sphere(tuple(at(s * .074, -.006, -.004)), (.012, .022, .030), skin, 12, 8)
            if not shades:
                # An eye in its socket: the ball, the iris toward where the head looks, the lids, the brow over it.
                e = at(s * .031, .0805, .014)
                p.sphere(tuple(e), (.0120, .0095, .0095), 'ptfe', 14, 8)
                p.lathe([(.0070, .0052), (.0098, .0044), (.0104, 0)], 'anodBlack', 12, (False, True), along(way + side * (s * .06) - up * .08, e))
                for top, h, w in ((True, .0075, .0160), (False, -.0085, .0150)):
                    p.taper([e + side * (-s * .0165) - way * .001 + up * (h * .1), e + side * (-s * .008) + way * .0085 + up * h, e + side * (s * .007) + way * .0075 + up * h, e + side * (s * .0175) - way * .006 + up * (h * .1)], [.0022, .0046 if top else .0036, .0044 if top else .0034, .0020], skin, 8)
                p.taper([e + side * (-s * .017) + way * .0095 + up * .017, e + side * (s * .002) + way * .0115 + up * .0215, e + side * (s * .020) + way * .001 + up * .0165], [.0022, .0036, .0016], hair, 8)
                continue
            # Glasses: a lens each, a bridge, a bow back to the ear.
            f = here @ move(s * .033, .018, .0905) @ turn('Y', s * .20)
            p.prism([(-.024, .015), (-.026, .0), (-.017, -.019), (.010, -.021), (.024, -.006), (.024, .015)] if s > 0 else [(.024, .015), (.026, .0), (.017, -.019), (-.010, -.021), (-.024, -.006), (-.024, .015)][::-1], .004, 'darkGlass', f)
            p.tube(at(s * .058, .080, .028), at(s * .076, .0, .016), .0022, 'steel', 6)
        if shades:
            p.tube(at(-.010, .096, .028), at(.010, .096, .028), .0024, 'steel', 6)
    else:
        if shades:
            p.box((0, .018, .088), (.108, .030, .012), 'darkGlass', 0, here)
        else:
            for s in (-1, 1):
                p.box((s * .031, .020, .084), (.026, .014, .008), 'hair', 0, here)
    if cap == 'officer':
        g = along(up + way * .12, at(0, -.004, .052))
        p.lathe([(-.014, .088), (.020, .092)], 'navy', p.seg(36) if p.fine else 10, (False, False), g)
        p.lathe([(.018, .092), (.030, .108), (.044, .122, .008), (.056, .112), (.062, .0)], 'shirt', p.seg(36) if p.fine else 10, (False, True), g)
        rim = [[at(math.sin(a) * r * .86, math.cos(a) * r + .004, h) for a in [(-1 + 2 * i / 10) * 1.05 for i in range(11)]] for r, h in ((.088, .042), (.112, .030), (.128, .016))]
        p.loft(rim, 'hair', closed=False, flip=False)
        p.loft(rim, 'hair', closed=False, flip=True)
        if p.fine:
            p.lathe([(0, .012), (.004, .010, .001), (.005, 0)], 'yellow', 12, (False, True), along(way, at(0, .090, .064)))
    elif cap == 'watch':
        knit = [(.040, .080, .101, -.004), (.046, .085, .107, -.003), (.070, .084, .106, -.003), (.075, .079, .100, -.003), (.096, .070, .088, -.004), (.118, .050, .062, -.006), (.136, .020, .026, -.006), (.140, .003, .004, -.006)]
        p.loft([ring_at(at(0, f, h), side, way, a, b, n, 2.1) for h, a, b, f in (knit if p.fine else knit[1::2])], 'navy')
    if headset:
        for s in (-1, 1):
            g = along(side * s, at(s * .074, -.006, .0))
            p.lathe([(0, .030), (.004, .036, .003), (.020, .036, .005), (.026, .024), (.027, 0)], 'anodBlack', p.seg(24) if p.fine else 6, (True, True), g)
        r = .140 if cap else .134
        band = [at(math.sin(a) * .094, -.010, math.cos(a) * r) for a in [(-1 + 2 * i / 14) * 1.48 for i in range(15 if p.fine else 1)]] if p.fine else [at(-.09, -.01, .01), at(-.06, -.01, .11), at(.06, -.01, .11), at(.09, -.01, .01)]
        p.pipe(band, .0062, 'anodBlack', 8 if p.fine else 4, 0, ('in', 'in'))
        if p.fine:
            p.pipe([at(-.092, .010, -.014), at(-.086, .070, -.050), at(-.034, .104, -.066)], .0026, 'steel', 6, .02, ('in', 'in'))
            p.sphere(tuple(at(-.028, .105, -.066)), (.010, .008, .008), 'rubber', 10, 6)


def harness(p, front, points, width=.044, m='strap'):
    """Webbing on the chest: `points` are (place, normal) pairs lying on the suit."""
    left, right = [], []
    for i, (q, n) in enumerate(points):
        t = (points[min(i + 1, len(points) - 1)][0] - points[max(i - 1, 0)][0]).normalized()
        s = t.cross(n).normalized() * width / 2
        left.append((q - s, n))
        right.append((q + s, n))
    row = lambda run, off: [q + n * off for q, n in run]
    k = len(points)
    patch(p, [row(left, -.004), row(left, .009), row(right, .009), row(right, -.004)], m, points[0][0] - points[0][1] * .5, closed=False, probe=1)


def shoulder_cap(p, points, m):
    """The yoke of a suit over one shoulder: thick over the joint, thin toward the neck."""
    path = smooth(points, .06, 4)
    total = length_of(path)
    k = 9
    run = [walk(path, min(total - 1e-4, max(1e-5, total * i / k)))[0] for i in range(k + 1)]
    p.taper(run, [.030 + .038 * math.sin(math.pi / 2 * min(1, 1.6 * i / k)) - .026 * max(0, i / k - .6) / .4 for i in range(k + 1)], m, 18)


def crew(p, pelvis, neck, front, arms, legs, suit='suit', trim='accent', look=None, open_face=False, strapped=True, gloves='graphite', boots='graphite', curl=.9, head=None):
    """One of the crew. `pelvis` and `neck`: the ends of the spine; `front`: where the chest looks. `arms`: two of
    (elbow, wrist, way of the hand, where the palm looks), port (-X) first; `legs`: two of (knee, ankle, way of the toe)
    or None where nobody sees them; `look`: where the helmet looks. `head`: no helmet but these arguments of bare_head(); `wear` among
    them: 'tie' (epaulettes and a tie on the shirt) or None."""
    pelvis, neck = V(pelvis), V(neck)
    spine = (neck - pelvis)
    tall = spine.length
    up = spine.normalized()
    front = V(front)
    front = (front - up * front.dot(up)).normalized()
    side = front.cross(up)
    if side.x < 0:
        side = -side
    n = 26 if p.fine else 10
    # Seat, waist, ribs, shoulders, collar: (height, half width, half depth, squareness, how far forward).
    rows = [(-.09, .125, .085, 2.2, .01), (-.05, .168, .120, 2.4, .012), (.06, .172, .124, 2.4, .010), (.16, .158, .112, 2.3, .008), (.21, .160, .113, 2.3, .008), (.27, .158, .114, 2.3, .010),
            (.44, .176, .126, 2.5, .012), (.62, .186, .130, 2.6, .010), (.76, .188, .118, 2.6, .002), (.86, .166, .098, 2.4, -.004), (.93, .118, .082, 2.2, -.004), (.985, .082, .078, 2, 0)]
    if not p.fine:
        rows = [rows[i] for i in (0, 1, 3, 6, 8, 9, 11)]
    if p.fine:
        # The cloth: folds across the lap and over the belt, slanting ones from the arm pits to the waist, a crease down the back.
        sections = []
        for lo, hi in zip(rows, rows[1:]):
            k = max(1, round((hi[0] - lo[0]) / .035))
            sections += [tuple(u + (v - u) * i / k for u, v in zip(lo, hi)) for i in range(k)]
        body = []
        for h, a, b, w, d in sections + [rows[-1]]:
            ring = ring_at(pelvis + up * (h * tall) + front * d, side, front, a, b, n, w)
            c = pelvis + up * (h * tall) + front * d
            lap, chest = math.exp(-((h - .17) / .11) ** 2), math.exp(-((h - .60) / .20) ** 2)
            for i, q in enumerate(ring):
                g = TAU * i / n  # 0 to the side, a quarter turn to the front
                flank = abs(math.cos(g))
                k = lap * .050 * math.sin(h * 62 + 1.4 * math.sin(2 * g + .6)) + chest * .045 * flank * math.sin(h * 30 - 5 * abs(math.sin(g)) + (0 if math.cos(g) > 0 else 1.3))
                body.append(c + (q - c) * (1 + k * (1.25 if math.sin(g) < 0 else 1)))
        p.loft([body[i:i + n] for i in range(0, len(body), n)], suit)
        # A belt of the same cloth, drawn in.
        if head is None or not (head or {}).get('wear'):
            p.loft([ring_at(pelvis + up * (h * tall) + front * .009, side, front, .164 * k, .117 * k, n, 2.3) for h, k in ((.186, .97), (.190, 1.035), (.226, 1.035), (.230, .97))], 'strap', (False, False))
    else:
        p.loft([ring_at(pelvis + up * (h * tall) + front * d, side, front, a, b, n, w) for h, a, b, w, d in rows], suit)

    def on(h, x):
        """The chest's surface at a height (share of the spine) and a distance from the middle; its normal."""
        for lo, hi in zip(rows, rows[1:]):
            if lo[0] <= h <= hi[0]:
                break
        t = (h - lo[0]) / (hi[0] - lo[0])
        a, b, w, d = (lo[i] + (hi[i] - lo[i]) * t for i in range(1, 5))
        x = max(-.97 * a, min(.97 * a, x))
        y = b * (1 - (abs(x) / a) ** w) ** (1 / w)
        nn = (side * (math.copysign(abs(x / a) ** (w - 1), x) / a) + front * ((y / b) ** (w - 1) / b)).normalized()
        return pelvis + up * (h * tall) + front * (d + y) + side * x, nn
    way = V(look).normalized() if look is not None else front
    helm, head = head, neck + up * .150 + front * .012
    if helm is None:
        # Neck ring, then the helmet.
        p.lathe([(-.022, .082), (-.022, .101, .004), (.004, .104, .004), (.018, .100, .003), (.030, .088), (.030, .05)], 'aluminium', p.seg(40) if p.fine else 10, (False, False), along(up, neck))
        helmet(p, head, way, up, stripe=trim, mask=open_face)
    else:
        helm = dict(helm)
        wear_ = helm.pop('wear', None)
        gloves = helm.get('skin', 'face')
        bare_head(p, neck, way, up, collar=suit, **helm)
    if p.fine and open_face:
        # Oxygen mask with its hose.
        m = head + way * .125 - up * .052
        p.sphere(tuple(m), (.045, .045, .046), 'anodBlack', 16, 10)
        p.lathe([(0, .02), (.018, .02, .003), (.018, 0)], 'graphite', 14, (False, True), along(way - up * .5, m + way * .03 - up * .018))
        q, nn = on(.5, .10)
        p.pipe([m - up * .03 + way * .015, m - up * .10 + way * .05 + side * .03, on(.8, .07)[0] + front * .05, q + nn * .004], .0135, 'rubber', 8, .05, ('in', 'in'))
    for s, arm in zip((-1, 1), arms):
        if arm is None:
            continue
        elbow, wrist, hand_way, palm = arm[:4]
        grip = arm[4] if len(arm) > 4 else curl
        shoulder = pelvis + up * (.80 * tall) + side * (s * .150)
        joint = pelvis + up * (.79 * tall) + side * (s * .196)
        if p.fine:
            # The shoulder: from the root of the neck out over the joint and down into the sleeve, one rounded slope.
            reach = (V(elbow) - joint).normalized()
            shoulder_cap(p, [pelvis + up * (.915 * tall) + side * (s * .070) - front * .006, pelvis + up * (.855 * tall) + side * (s * .150), joint + side * (s * .004), joint + reach * .085], suit)
        else:
            p.sphere(tuple(joint), (.068, .068, .068), suit, 8, 6)
        limb(p, (joint, elbow, wrist), (.063, .051, .037), suit)
        # Chirality: seen from the wrist with the palm down the thumb of the right hand is to the left.
        glove(p, wrist, hand_way, palm, grip, s, gloves, 'steel' if helm is None else suit)
        if p.fine and helm is None:
            q = joint.lerp(V(elbow), .33)
            d = (V(elbow) - joint).normalized()
            o = side * s
            o = (o - d * o.dot(d)).normalized()
            p.box((0, 0, 0), (.056, .05, .006), trim, .002, Matrix.Translation(q + o * .061) @ Matrix((tuple(d), tuple(o.cross(d)), tuple(o))).transposed().to_4x4())
    for s, leg in zip((-1, 1), legs):
        if leg is None:
            continue
        knee, ankle, toe = leg
        hip = pelvis + up * (.02 * tall) + side * (s * .088) + front * .02
        limb(p, (hip, knee, ankle), (.092, .068, .050), suit, 18, .10)
        shin = (V(knee) - V(ankle)).normalized()
        boot(p, ankle, toe, shin, boots)
        if p.fine:
            # Knee pad and thigh pocket.
            q = hip.lerp(V(knee), .55)
            d = (V(knee) - hip).normalized()
            o = side * s
            o = (o - d * o.dot(d)).normalized()
            p.box((0, 0, 0), (.13, .10, .016), suit, .006, Matrix.Translation(q + o * .070) @ Matrix((tuple(d), tuple(o.cross(d)), tuple(o))).transposed().to_4x4())
            p.box((0, 0, 0), (.012, .10, .02), 'strap', .002, Matrix.Translation(q - d * .045 + o * .072) @ Matrix((tuple(d), tuple(o.cross(d)), tuple(o))).transposed().to_4x4())
    if not p.fine:
        return
    if strapped:
        for s in (-1, 1):
            harness(p, front, [on(h, s * x) for h, x in ((.90, .099), (.86, .097), (.80, .094), (.70, .086), (.58, .074), (.46, .058), (.34, .040), (.24, .020))])
            harness(p, front, [on(h, s * x) for h, x in ((.10, .165), (.12, .145), (.15, .11), (.18, .07), (.20, .02))], .046)
        q, nn = on(.21, 0)
        p.lathe([(-.004, .036), (.012, .036, .004), (.016, .024, .002), (.016, 0)], 'steel', 20, (False, True), along(nn, q))
    if helm is not None and wear_ == 'tie':
        harness(p, front, [on(h, 0) for h in (.93, .86, .76, .66, .56, .46, .36, .30)], .044, 'navy')
        for s in (-1, 1):
            q, nn = on(.90, s * .10)
            f = Matrix.Translation(pelvis + up * (.90 * tall) + side * (s * .118) + up * .012) @ Matrix((tuple(side), tuple(up), tuple(front))).transposed().to_4x4() @ turn('Z', -s * .42)
            p.box((0, 0, 0), (.088, .010, .040), 'navy', .003, f)
            for i in range(3):
                p.box((s * (.012 + i * .012), .0055, 0), (.005, .002, .040), 'yellow', 0, f)
        q, nn = on(.69, .10)
        p.box((0, 0, 0), (.050, .014, .004), 'steel', .001, Matrix.Translation(q + nn * .001) @ Matrix((tuple(side), tuple(up), tuple(front))).transposed().to_4x4())
        return
    # Name tag, mission patch, the zip.
    for x, h, w, t, m in ((.146, .69, .060, .022, 'white'), (-.146, .68, .042, .042, trim)):
        q, nn = on(h, x)
        y = (up - nn * up.dot(nn)).normalized()
        p.box((0, 0, 0), (w, t, .005), m, .0015, Matrix.Translation(q + nn * .004) @ Matrix((tuple(y.cross(nn)), tuple(y), tuple(nn))).transposed().to_4x4())
    harness(p, front, [on(h, 0) for h in (.95, .9, .8, .7, .6, .5, .4, .3)], .012, 'graphite')


# ---------------------------------------------------------------- displays
def display(p, frame, w, h, kind='flight', bezel='anodBlack', seed=1):
    """A lit display in its frame: `frame` has the glass in its XY plane, Y up, Z toward the eye. Kinds: flight (horizon,
    tapes), map (rings, track, contacts), systems (bars and rows of text), text."""
    b = .012
    with p.at(frame):
        p.box((0, 0, -.006), (w + 2 * b, h + 2 * b, .020), bezel, .004)
        z = .0045
        p.box((0, 0, z), (w, h, .001), 'darkGlass', 0)
        rng = random.Random(seed)
        z += .0009

        def mark(x, y, a, c, m='screen'):
            q = [(x - a / 2, y - c / 2, z), (x + a / 2, y - c / 2, z), (x + a / 2, y + c / 2, z), (x - a / 2, y + c / 2, z)]
            p.add(q, [(0, 1, 2, 3)], m)

        def circle(x, y, r, m='screen', t=.0016, k=28):
            ring = [[V((x + q * math.cos(TAU * i / k), y + q * math.sin(TAU * i / k), z)) for i in range(k)] for q in (r - t, r)]
            p.loft(ring, m, (False, False), flip=True)
        t = max(.0016, .012 * h)
        if not p.fine:
            mark(0, 0, w * .7, t * 1.6)
            mark(-w * .32, 0, t * 1.6, h * .6)
            mark(w * .25, -h * .28, w * .3, t * 1.6, 'lampAmber')
            return
        # Header and footer lines are on all of them.
        for i in range(4):
            mark(w * (-.36 + .24 * i), h * .44, w * rng.uniform(.10, .17), t * 1.3)
        if kind == 'flight':
            mark(0, 0, w * .52, t)
            for i in (-2, -1, 1, 2):
                mark(-w * .07, i * h * .115, w * .1, t * .7)
                mark(w * .07, i * h * .115, w * .1, t * .7)
            for s in (-1, 1):
                mark(s * w * .36, 0, t, h * .66)
                for i in range(9):
                    mark(s * w * (.385 if i % 2 else .395), (i - 4) * h * .078, w * (.03 if i % 2 else .055), t * .8)
                mark(s * w * .13, 0, w * .09, t * 2, 'lampAmber')
            mark(0, 0, t * 2, t * 2, 'lampAmber')
            mark(0, -h * .42, w * .6, t)
        elif kind == 'map':
            r = min(w, h) * .39
            for q in (1, .66, .33):
                circle(0, -h * .03, r * q)
            mark(0, -h * .03, 2 * r, t * .6)
            mark(0, -h * .03, t * .6, 2 * r)
            for i in range(7):
                a, q = rng.uniform(0, TAU), r * rng.uniform(.25, .95)
                mark(q * math.cos(a), -h * .03 + q * math.sin(a), t * 3, t * 3, 'lampAmber' if i < 3 else 'screen')
        elif kind == 'systems':
            for i in range(6):
                x = w * (-.38 + .1 * i)
                v = rng.uniform(.25, .8)
                mark(x, h * (-.36 + v * .32), w * .05, h * v * .64, 'lampAmber' if i == 4 else 'screen')
                mark(x, -h * .38, w * .07, t)
            for i in range(7):
                a = rng.uniform(.08, .2) * w
                mark(w * .24 + a / 2, h * (.3 - .1 * i), a, t * 1.5, 'lampAmber' if i == 2 else 'screen')
        else:
            for i in range(9):
                x = -w * .43
                for _ in range(rng.randint(2, 4)):
                    a = rng.uniform(.07, .2) * w
                    mark(x + a / 2, h * (.32 - .09 * i), a, t * 1.5, 'lampAmber' if rng.random() < .12 else 'screen')
                    x += a + .03 * w
