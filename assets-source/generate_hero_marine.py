"""Ships and submarines. Run with  blender --background --python assets-source/generate_hero_marine.py
Parts of a deck stand on -Z with +Y forward (as a ship lies); they are modelled with Y up and Z aft inside `deck(p)`.
  bowResearch, bowSonar    noses of a 2.5 m submarine: an acrylic sphere with its crew; a sonar dome over torpedo doors
  sailLarge                conning tower with masts and planes
  screwLarge, screwShrouded, rudderSpade
  wheelhouse, shipMast, funnel, railing, anchorPocket, windlass, deckCrane, rescueBoat
"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from nemonaut_hero import *
from nemonaut_crew import crew, display

reset_scene()
V = Vector


# ---------------------------------------------------------------- helpers
def deck(p):
    """Frame in which Y is up, X to starboard, Z aft."""
    return p.at(turn('X', math.pi / 2))


def frame_between(origin, y_dir, z_hint):
    y = V(y_dir).normalized()
    z = V(z_hint)
    z = z - y * z.dot(y)
    z = z.normalized() if z.length > 1e-6 else y.orthogonal().normalized()
    x = y.cross(z)
    return Matrix.Translation(origin) @ Matrix((tuple(x), tuple(y), tuple(z))).transposed().to_4x4()


def seam_line(p, surface, uv, width=.005, m='void', off=.0006, step=.08):
    if not p.fine:
        return
    fine = [uv[0]]
    for a, b in zip(uv, uv[1:]):
        k = max(1, math.ceil((surface(*b) - surface(*a)).length / step))
        fine += [(a[0] + (b[0] - a[0]) * i / k, a[1] + (b[1] - a[1]) * i / k) for i in range(1, k + 1)]
    run = [surface_frame(surface, u, v)[:2] for u, v in fine]
    left, right = [], []
    for i, (q, n) in enumerate(run):
        t = (run[min(i + 1, len(run) - 1)][0] - run[max(i - 1, 0)][0]).normalized()
        side = t.cross(n).normalized() * width / 2
        left.append(q - side + n * off)
        right.append(q + side + n * off)
    k = len(run)
    p.add(left + right, [(i, i + 1, k + i + 1, k + i) for i in range(k - 1)], m, flip=True)


def hatch(p, s, u, v, w, h, corner=.03, width=.006, bolts=0):
    if not p.fine:
        return
    _, _, su, sv = surface_frame(s, u, v)
    out = [(u + a / su, v + b / sv) for a, b in rounded_rect(w, h, corner, 4)]
    seam_line(p, s, out + [out[0]], width)
    for i in range(bolts):
        a, b = out[int(i * len(out) / bolts)]
        q, n, _, _ = surface_frame(s, u + (a - u) * .93, v + (b - v) * .93)
        p.bolt(along(n, q), .006)


def slot(p, s, u, v, w, h, m='void', rim=None):
    """An opening cut into a hull: dark, flush, following the skin (`w` round it, `h` along it), in a bright rim."""
    if not p.fine:
        return
    if rim:
        seam_line(p, s, [(u, v + h * t) for t in (-.56, -.25, .25, .56)], w * 1.22, rim, .0003)
    seam_line(p, s, [(u, v + h * t) for t in (-.5, -.25, 0, .25, .5)], w, m, .0009)


def on_skin(s, u, v):
    """Frame on a skin that leans with it: Y along the hull, Z out."""
    q, nn, _, _ = surface_frame(s, u, v)
    return frame_between(q, s(u, v + .01) - s(u, v - .01), nn)


def quad(p, a, b, c, d, m, want=None):
    """One quad; faces the side `want` points to."""
    q = [V(v) for v in (a, b, c, d)]
    n = (q[1] - q[0]).cross(q[2] - q[0])
    p.add(q, [(0, 1, 2, 3)], m, flip=want is not None and n.dot(V(want)) < 0)


def wall(p, low, high, m, mid):
    """Wall between two polylines of equal length (bottom, top), facing away from the point `mid`."""
    n = len(low)
    for i in range(n - 1):
        c = (V(low[i]) + V(high[i + 1])) / 2
        quad(p, low[i], low[i + 1], high[i + 1], high[i], m, V((c.x - mid[0], 0, c.z - mid[2])))


def slab(p, outline, y0, y1, m, edge=.0):
    """Horizontal plate over a plan outline [(x, z)], its rim chamfered."""
    c = V((sum(q[0] for q in outline) / len(outline), 0, sum(q[1] for q in outline) / len(outline)))

    def row(s, y):
        return [V((c.x + (x - c.x) * s, y, c.z + (z - c.z) * s)) for x, z in outline]
    k = 1 - edge / max(abs(x - c.x) for x, _ in outline) if edge else 1
    p.loft([row(k, y0), row(1, y0 + edge), row(1, y1 - edge), row(k, y1)] if edge else [row(1, y0), row(1, y1)], m)


def tube(p, pts, r, m, n=10, bend=0.0, bears=False):
    """Tube whose ends the caller has put inside something."""
    if bears and not p.fine:
        r = max(r, .0087 * min(p.size[0], 2.5))
    return p.pipe(pts, r, m, n, bend, 'outlet')


def round_at(a, r, y=0.0):
    return V((r * math.cos(a), y, r * math.sin(a)))


def rail_run(p, pts, height, m='gloss', rails=3, r=.017, post=.02, feet=True, spacing=1.0):
    """Guard rail along points on a deck (Y up): posts on bolted feet, a thicker handrail."""
    pts = [V(q) for q in pts]
    for k in range(rails):
        y = height * (1 - .3 * k)
        tube(p, [q + V((0, y, 0)) for q in pts], r * (1.15 if k == 0 else .72), m, 10 if k == 0 else 8, .1 if len(pts) > 2 else 0)
    total = length_of(pts)
    count = max(1, round(total / spacing))
    for i in range(count + 1):
        q, _ = walk(pts, min(total - 1e-4, max(1e-4, total * i / count)))
        p.lathe([(0, post), (height, post * .8)], m, p.seg(12), (False, True), move(*q))
        if feet:
            p.lathe([(0, .045), (.008, .045, .002), (.008, .024), (.03, post)], 'galvanised', p.seg(16), (False, False), move(*q))
            p.bolts(.034, .008, 4, 'galvanised', .006, at=move(*q), phase=.78)


def person(p, at_, suit='suit', seated=True, trim='accent', head=None, pose='steer'):
    """A crew member facing -Z (forward) in a frame with Y up; `at_`: the seat's top or the feet. Seated ones `steer` (a stick
    in the right hand) or `reach`: lean forward to a screen, a word to the one beside them."""
    with p.at(at_):
        if seated and pose == 'reach':
            crew(p, (0, .095, .035), (-.012, .505, -.045), (.10, .12, -1),
                 [((-.292, .285, -.175), (-.185, .235, -.405), (.18, .02, -1), (.15, -1, -.05), .35), ((.262, .20, -.075), (.135, .125, -.255), (-.30, -.12, -1), (.0, -1, .12), .3)],
                 [((-.125, .115, -.40), (-.150, -.445, -.30), (-.10, 0, -1)), ((.105, .120, -.40), (.135, -.445, -.455), (.12, 0, -1))], suit, trim, (-.62, -.10, -1), head=head)
            return
        if seated:
            crew(p, (0, .095, .035), (0, .515, .055), (0, .05, -1),
                 [((-.262, .24, -.045), (-.155, .185, -.255), (.12, -.10, -1), (.05, -1, .05)), ((.275, .23, -.07), (.215, .16, -.315), (-.05, .02, -1), (-1, -.15, 0))],
                 [((-.115, .115, -.40), (-.125, -.445, -.385), (-.08, 0, -1)), ((.115, .115, -.40), (.125, -.445, -.385), (.08, 0, -1))], suit, trim, (0, -.05, -1), head=head)
            # What the right hand holds.
            p.taper([V((.158, .02, -.385)), V((.158, .14, -.385)), V((.158, .235, -.40))], [.016, .015, .019], 'anodBlack', 10 if p.fine else 5)
        else:
            crew(p, (0, .93, .02), (0, 1.385, .0), (0, 0, -1),
                 [((-.285, 1.08, .0), (-.185, 1.03, -.235), (.02, .05, -1), (.95, -.3, 0)), ((.285, 1.08, .0), (.185, 1.03, -.235), (-.02, .05, -1), (-.95, -.3, 0))],
                 [((-.11, .50, -.01), (-.12, .085, .03), (-.12, 0, -1)), ((.11, .50, -.01), (.12, .085, .03), (.12, 0, -1))], suit, trim, (0, -.04, -1), False, False, head=head)


def swivel_chair(p, at_):
    with p.at(at_):
        p.lathe([(0, .2), (.02, .2, .004), (.03, .05), (.42, .045), (.44, .12)], 'anodBlack', p.seg(20), (False, True))
        p.box((0, .49, 0), (.46, .1, .46), 'rubber', .04)
        p.box((0, .83, .24), (.44, .62, .09), 'rubber', .04)
        for s in (-1, 1):
            p.box((s * .26, .68, .02), (.05, .04, .34), 'anodBlack', .012)


def lamp(p, at_, r, colour, m='gloss'):
    """Lantern: foot, lit glass between two plates, guard bars."""
    with p.at(at_):
        p.lathe([(0, r * 1.1), (r * .25, r * 1.1, r * .08), (r * .3, r * .95)], m, p.seg(20), (True, False))
        p.lathe([(r * .3, r * .8), (r * 1.7, r * .8)], colour, p.seg(20), (False, False))
        p.lathe([(r * 1.7, r * .95), (r * 1.75, r * 1.05, r * .06), (r * 1.95, r * .9), (r * 2.1, r * .4), (r * 2.12, 0)], m, p.seg(20), (True, True))
        if p.fine:
            for a in angles(4, .4):
                tube(p, [round_at(a, r * .98, r * .28), round_at(a, r * .98, r * 1.75)], r * .06, m, 6)


# ---------------------------------------------------------------- submarine noses, 2.5 m
def bow_research(ident='bowResearch', level=0):
    """Two people in a sphere of clear acrylic, 2.1 m across, held in a hoop with its bolted clamp; behind it the hull's shoulder
    with lamps, two manipulators folded under the chin, a sample basket and thruster tunnels. Y forward, Z up."""
    p = Hero(ident, (2.5, 3.0, 2.5), None, level)
    R, y0, y1 = 1.25, -1.5, 1.5
    n = p.seg(96) if p.fine else 32
    rs = 1.06
    cy = y1 - rs
    hoop = cy - .30
    rh = math.sqrt(rs * rs - .30 * .30)
    prof = [(y0 + .003, R), (-.75, R), (-.45, R - .012), (-.2, R - .05), (hoop - .06, rh + .13)]
    p.lathe([(y0, R - .003), (y0 + .003, R)], 'cowl', n, (True, False))
    shoulder = [(r[0][0], r[0][1]) for r in fair([[(y, r, 0)] for y, r in prof], .12)]
    p.lathe(shoulder, 'cowl', n, (False, False))
    s = Rev(shoulder)
    # Hoop: clamp ring with its bolts, seal, the lip that holds the sphere.
    p.lathe([(hoop - .06, rh + .13), (hoop - .05, rh + .145, .006), (hoop + .05, rh + .145, .006), (hoop + .06, rh + .10), (hoop + .08, rh + .06, .004), (hoop + .085, rh + .012)], 'titanium', n, (False, False))
    p.bolts(rh + .122, hoop + .052, 48, 'steel', .014)
    p.lathe([(hoop + .06, rh + .02), (hoop + .10, math.sqrt(rs ** 2 - (hoop + .10 - cy) ** 2) + .004)], 'rubber', n, (False, False))
    k = 22 if p.fine else 8
    a0 = math.asin((hoop - cy) / rs)
    dome = lambda r: [(cy + r * math.sin(a0 + (math.pi / 2 - a0) * i / k), r * math.cos(a0 + (math.pi / 2 - a0) * i / k)) for i in range(k)] + [(cy + r, 0)]
    p.lathe(dome(rs), 'dome', n, (False, True))
    # The acrylic is six centimetres thick: its bevelled edge shows in the hoop, pale and bright.
    ye = hoop + .115
    at_r = lambda r: math.sqrt(r * r - (ye - cy) ** 2)
    p.lathe([(ye - .02, at_r(rs) - .003), (ye, at_r(rs) - .012), (ye, at_r(rs) - .062), (ye - .03, at_r(rs) - .072)], 'ptfe', n, (False, False))
    p.lathe([(ye - .03, at_r(rs) - .072), (ye - .03, at_r(rs) - .095), (hoop - .02, at_r(rs) - .10)], 'graphite', n, (False, False))
    # Cabin: rear shell, deck, two seats, a console.
    p.lathe([(cy - .72, 0), (cy - .7, .5), (cy - .5, .86), (hoop + .05, rh - .01)], 'cabinLit', p.seg(48), (False, False), flip=True)
    with p.at(move(0, cy, 0) @ turn('X', math.pi / 2)):
        # Here Y is up, Z aft.
        slab(p, [(.70 * math.cos(a), .70 * math.sin(a)) for a in angles(p.seg(28))], -.68, -.63, 'deckGrey', .01)
        for sx in (-1, 1):
            swivel_chair(p, move(sx * .34, -.64, .18))
            person(p, move(sx * .34, -.10, .12), 'navy' if sx < 0 else 'overall', True, 'yellow' if sx < 0 else 'white',
                   dict(cap='watch' if sx > 0 else None, skin='faceDeep' if sx < 0 else 'face'), 'reach' if sx > 0 else 'steer')
        p.box((0, -.25, -.52), (.95, .1, .22), 'anodBlack', .02, turn('X', -.0))
        for x in (-.32, 0, .32):
            p.box((x, -.185, -.545), (.25, .06, .14), 'anodBlack', .012)
            display(p, move(x, -.125, -.535) @ turn('X', -math.pi / 2 + .75), .23, .15, {-.32: 'map', 0: 'flight', .32: 'systems'}[x])
        for sx in (-1, 1):
            p.box((sx * .68, -.18, .0), (.1, .26, .5), 'graphite', .02)
            for i in range(4) if p.fine else ():
                p.box((sx * .628, -.1, -.16 + i * .1), (.004, .05, .06), 'screen' if i % 2 else 'lampAmber', 0)
        tube(p, [(0, -.65, -.4), (0, -.27, -.5)], .03, 'anodBlack', 10)
        # The manned end: the hatch to the hull behind the two, cabinets with their lit panels, gas bottles, pipes, lamps.
        back = move(0, .30, .665) @ turn('X', -math.pi / 2)  # its +Y looks forward
        p.lathe([(-.02, .33), (.02, .33, .006), (.03, .31), (.03, .285)], 'aluminium', p.seg(48), (False, False), back)
        p.lathe([(.01, .286), (.035, .27, .006), (.05, .20), (.055, 0)], 'white', p.seg(48), (False, True), back)
        if p.fine:
            p.torus(.13, .012, .10, 'yellow', 32, 8, at=back)
            for a in angles(4, .4):
                p.pipe([back @ V((0, .10, 0)), back @ V((.13 * math.cos(a), .10, .13 * math.sin(a)))], .008, 'yellow', 8, 0, ('in', 'in'))
            p.cyl((0, .075, 0), .024, .07, 'steel', 16, .003, 'Y', back)
            for a in angles(8):
                p.box((0, 0, 0), (.05, .03, .06), 'steel', .004, back @ polar(a, .305, .04))
        for sx in (-1, 1):
            with p.at(move(sx * .60, .06, .47) @ turn('Y', sx * -.62)):
                p.box((0, 0, 0), (.34, .78, .20), 'interior', .012 if p.fine else 0)
                for i, (y, h) in enumerate(((.25, .22), (0, .22), (-.25, .22))):
                    p.box((0, y, -.103), (.30, h, .012), 'graphite', .004 if p.fine else 0)
                    if i == (0 if sx < 0 else 1):
                        display(p, move(0, y, -.112) @ turn('Y', math.pi), .22, .14, 'systems' if sx < 0 else 'map')
                    elif p.fine:
                        for j in range(4):
                            f = move(-.105 + j * .07, y + .04, -.110) @ turn('X', -math.pi / 2)
                            p.lathe([(0, .027), (.012, .027, .002), (.012, .022)], 'aluminium', 18, (False, False), f)
                            p.lathe([(.008, .023), (.008, 0)], 'white', 16, (False, True), f)
                            p.box((-.105 + j * .07, y - .05, -.114), (.022, .022, .014), ('screen', 'lampAmber', 'interior', 'interior')[(i + j) % 4], .002)
            # Bottles of oxygen under the cabinets, in their straps.
            for t in (0, 1):
                f = move(sx * (.50 + .15 * t), -.42, .52 - .14 * t)
                p.lathe([(-.20, 0), (-.19, .045), (-.16, .064), (.13, .064), (.17, .040), (.19, .018), (.22, .018), (.22, 0)], 'white' if t else 'rescue', p.seg(24), (True, True), f)
                if p.fine:
                    for y in (-.1, .08):
                        p.lathe([(y - .012, .0655), (y + .012, .0655)], 'steel', 24, (False, False), f)
            if p.fine:
                p.pipe([V((sx * .40, -.60, .62)), V((sx * .40, .62, .56)), V((sx * .16, .80, .34))], .014, 'steel', 10, .08, ('outlet', 'outlet'), clamps=.3)
        # Overhead: a rail with switches and two lamps on the crew.
        p.box((0, .80, .10), (.56, .05, .20), 'graphite', .012 if p.fine else 0)
        for sx in (-1, 1):
            p.lathe([(0, .055), (-.03, .055, .004), (-.03, .045)], 'anodBlack', p.seg(24), (False, False), move(sx * .17, .775, .10))
            p.lathe([(-.026, .046), (-.026, 0)], 'lampWhite', p.seg(20), (False, True), move(sx * .17, .775, .10), flip=True)
    # Lamps round the hoop.
    for a in (.42, -.42, .95, -.95, 2.2, -2.2):
        q = V((math.sin(a) * 1.165, hoop + .02, math.cos(a) * 1.165))
        f = move(*q)
        p.lathe([(-.13, .025), (-.12, .055, .006), (.03, .062, .004), (.045, .062), (.045, .05)], 'anodBlack', p.seg(24), (True, False), f)
        p.lathe([(.04, .05), (.043, 0)], 'lampWhite', p.seg(24), (False, True), f)
    # Manipulators folded under the chin, their claws forward; the basket between.
    for sx in (-1, 1):
        pts = [V((sx * .62, -.35, -1.03)), V((sx * .62, .12, -1.06)), V((sx * .46, .62, -1.06)), V((sx * .40, .92, -1.0))]
        for i, (u, w, r) in enumerate(zip(pts, pts[1:], (.055, .046, .036))):
            tube(p, [u, w], r, ('yellow', 'yellow', 'titanium')[i], 16)
            p.sphere(tuple(w), (r * 1.5,) * 3, 'titanium', p.seg(18), p.seg(10))
            if p.fine:
                o = V((0, 0, .075 - .01 * i))
                tube(p, [u.lerp(w, .2) + o, u.lerp(w, .8) + o], r * .4, 'chrome', 10)
                tube(p, [u.lerp(w, .1) + o, u.lerp(w, .55) + o], r * .62, 'anodBlack', 12)
                for t in (.12, .82):
                    p.box(tuple(u.lerp(w, t) + o * .5), (r * .5, r * .7, o.z), 'titanium', .003)
        p.sphere(tuple(pts[0]), (.09, .09, .09), 'titanium', p.seg(18), p.seg(10))
        for t in (-1, 1):
            c = pts[3]
            p.taper([c, c + V((t * .06, .07, 0)), c + V((t * .012, .17, 0))], [.022, .02, .008], 'titanium', 8)
    if p.fine:
        for z in (-1.12, -1.2):
            tube(p, [(-.33, .05, z), (-.33, .75, z), (.33, .75, z), (.33, .05, z), (-.33, .05, z)], .012, 'galvanised', 8, .05)
        for i in range(8):
            tube(p, [(-.33, .08 + i * .09, -1.2), (.33, .08 + i * .09, -1.2)], .005, 'galvanised', 5)
        for x in (-.33, .33):
            for y in (.1, .72):
                tube(p, [(x, y, -1.2), (x, y, -1.0)], .009, 'galvanised', 6)
        for y in (-1.1, -.6):
            seam_line(p, s, [(TAU * i / 72, y) for i in range(73)], .006)
        for a in (math.pi / 4, 3 * math.pi / 4, 5 * math.pi / 4, 7 * math.pi / 4):
            seam_line(p, s, [(a, -1.49), (a, -.6)], .005)
        for sx in (0, 1):
            put = lambda a: a if sx == 0 else math.pi - a
            hatch(p, s, put(.45), -1.05, .5, .55, .06, .007, 14)
            hatch(p, s, put(-.32), -1.15, .32, .3, .05, .006, 8)
            for i in range(5):
                a, w = put(-.95), .11 / s.r(-1.35 + i * .1)
                seam_line(p, s, [(a - w, -1.35 + i * .1), (a, -1.35 + i * .1), (a + w, -1.35 + i * .1)], .035, 'void', .0009, .03)
    # Side thruster tunnels: a ring let into the hull's curve, bars across the dark of the tunnel.
    for sx in (0, 1):
        u0, v0 = (-.3 if sx == 0 else math.pi + .3), -.72
        _, _, su, sv = surface_frame(s, u0, v0)

        def on(r, a, up):
            q, nn, _, _ = surface_frame(s, u0 + r * math.cos(a) / su, v0 + r * math.sin(a) / sv)
            return q + nn * up

        m = p.seg(40)
        ring = lambda r, up: [on(r, TAU * i / m, up) for i in range(m)]
        rows = [ring(.245, -.004), ring(.240, .008), ring(.205, .009), ring(.2, .002)]
        dark = [ring(.2 - .028 * i, .002) for i in range(7)] + [ring(.004, .002)]
        if (rows[2][1] - rows[2][0]).cross(rows[1][0] - rows[2][0]).dot(on(0, 0, 1) - on(0, 0, 0)) > 0:
            rows, dark = [r[::-1] for r in rows], [r[::-1] for r in dark]
        p.loft(rows, 'titanium', (False, False))
        p.loft(dark, 'void', (False, True))
        for i in range(-1, 2):
            w = math.sqrt(.2 ** 2 - (i * .1) ** 2)
            seam_line(p, s, [(u0 + t * w / su, v0 + i * .1 / sv) for t in (-1, -.5, 0, .5, 1)], .016, 'steel', .005)
    return p


def bow_sonar(ident='bowSonar', level=0):
    """Military nose: an ellipsoid 1.4 diameters long, a sonar dome of another material ahead of a clean line, four torpedo
    doors flush in it, flood slots in ordered rows, tiles staggered on the after part, a ringed hatch."""
    p = Hero(ident, (2.5, 3.6, 2.5), None, level)
    R, y0, y1 = 1.25, -1.8, 1.8
    n = 96 if p.fine else 32
    L = y1 + .9
    k = 22 if p.fine else 9
    prof = [(y0, R - .003), (y0 + .003, R), (-1.35, R), (-.9, R)]
    prof += [(-.9 + L * math.sin(math.pi / 2 * i / k), R * math.cos(math.pi / 2 * i / k) ** .92) for i in range(1, k)] + [(y1, 0)]
    s = Rev([q for q in prof if q[1] > .01] + [(y1 - .0005, .02)])
    split = .15
    p.lathe([q for q in prof if q[0] < split] + [(split, s.r(split))], 'cowl', n, (True, False))
    p.lathe([(split, s.r(split))] + [q for q in prof if q[0] > split], 'graphite', n, (False, True))
    if not p.fine:
        return p
    line = lambda y, w=.008, m='void': seam_line(p, s, [(TAU * i / 96, y) for i in range(97)], w, m)
    line(split, .014, 'void')
    line(split - .09, .006)
    for a in angles(48):
        q, nn, _, _ = surface_frame(s, a, split - .045)
        p.bolt(along(nn, q), .008)
    for sx in (0, 1):
        put = lambda a: a if sx == 0 else math.pi - a
        for z in (.32, -.28):
            y = .62
            a = put(math.asin(z / s.r(y)))
            seam_line(p, s, [(a + .20 * math.cos(TAU * i / 40) / s.r(y), y + .30 * math.sin(TAU * i / 40)) for i in range(41)], .010, 'void')
            q, nn, _, _ = surface_frame(s, a, y - .34)
            p.box((0, 0, 0), (.05, .02, .006), 'steel', .001, frame_between(q, (0, 1, 0), nn))
        for row in (0, 1):
            for i in range(7):
                slot(p, s, put(-.85 - .16 * row), -1.62 + i * .17, .05, .11, rim='graphite')
        c = put(.12)
        seam_line(p, s, [(c + a, y) for a, y in ((-.07, -1.6), (-.07, -.2), (.07, -.2), (.07, -1.6), (-.07, -1.6))], .007)
    for i, y in enumerate((-1.45, -1.1, -.75, -.4)):
        line(y, .004)
        for a in angles(16, (i % 2) * TAU / 32):
            seam_line(p, s, [(a, y), (a, y + .35)], .004)
    q, nn, _, _ = surface_frame(s, math.pi / 2, -1.2)
    f = along(nn, q - nn * .0013)
    p.lathe([(-.03, .36), (.0015, .36), (.0015, .33), (-.03, .33)], 'white', 48, (False, False), f)
    p.lathe([(-.03, .31), (.0005, .31), (.0005, 0)], 'graphite', 48, (False, True), f)
    p.lathe([(-.01, .05), (.0012, .045), (.0012, 0)], 'steel', 20, (False, True), f)
    return p


# ---------------------------------------------------------------- sail
def sail_large(ident='sailLarge', level=0):
    """Tower 4 m long, 2.4 m high over the deck, faired into it; a bridge let into its roof, windows in its nose, five masts of
    different kinds, two raised; diving planes with rounded tips."""
    p = Hero(ident, (3.2, 4.0, 3.5), None, level)
    base = -1.75
    H = 2.4
    count = 14 if p.fine else 7
    sec = aerofoil(count, .02)
    front = lambda z: 1.835 - .10 * (z - .36) / 2.04
    aft = lambda z: -1.82 + .16 * (z - .36) / 2.04

    def ring(z, w, yf, yb):
        return [V((t * w, yf - c * (yf - yb), base + z)) for c, t in sec]
    foot = [(0, 1.24, 2.0, -2.0), (.03, 1.12, 1.95, -1.95), (.1, 1.01, 1.90, -1.90), (.2, .94, 1.86, -1.85), (.36, .9, front(.36), aft(.36))] if p.fine else [(0, 1.2, 2.0, -2.0), (.25, .92, 1.85, -1.84)]
    rows = [ring(*r) for r in foot] + [ring(z, .9, front(z), aft(z)) for z in ((.9, 1.5, 2.05, 2.24) if p.fine else (2.24,))]
    rows += [ring(2.33, .84, 1.72, -1.63), ring(2.385, .70, 1.62, -1.5), ring(2.4, .5, 1.45, -1.3)] if p.fine else [ring(2.4, .74, 1.6, -1.5)]
    p.loft(rows, 'cowl', (True, True))

    def skin(side):
        """Its side from .36 to 2.24 m up: (share of the chord, height)."""
        line = [(c, t) for c, t in sec if t >= 0]
        half = Rev([(c, t) for c, t in line])
        sh = Sheet(lambda c, z: V((side * half.r(max(0, c)) * .9, front(z) - c * (front(z) - aft(z)), base + z)), 1)
        if surface_frame(sh, .3, 1.2)[1].x * side < 0:
            sh.sign = -1
        return sh
    top = base + H
    up = turn('X', math.pi / 2)
    # Bridge: a coaming on the roof, a dark well, the windscreen.
    p.lathe([(-.04, .33), (.03, .31, .01), (.03, .26), (-.0, .25)], 'graphite', p.seg(40), (False, False), move(0, .85, top) @ up @ Matrix.Diagonal((.72, 1, 1.35, 1)))
    p.lathe([(.004, .255), (.004, 0)], 'void', p.seg(40), (False, True), move(0, .85, top) @ up @ Matrix.Diagonal((.72, 1, 1.35, 1)))
    if p.fine:
        for x in (-.12, 0, .12):
            p.box((x, 1.17 - abs(x) * .5, top + .11), (.112, .008, .17), 'glass', 0)
        for x in (-.18, -.06, .06, .18):
            p.box((x, 1.17 - abs(x) * .5, top + .1), (.01, .014, .2), 'steel', .001)
        for side in (-1, 1):
            sh = skin(side)
            for c in (.02, .055, .1):
                q, nn, _, _ = surface_frame(sh, c, 2.02)
                f = frame_between(q, (0, 0, 1), nn)
                # A dark frame, flush, and as much glass as goes in it: pale rims round small panes read as letters.
                p.box((0, 0, -.003), (.15, .235, .012), 'graphite', .004, f)
                p.box((0, 0, .003), (.122, .205, .004), 'darkGlass', 0, f)
            for z in (.62, 1.3, 1.95):
                seam_line(p, sh, [(c, z) for c in [(.14 if z > 1.9 else .03) + (.97 - (.14 if z > 1.9 else .03)) * (i / 24) ** 1.5 for i in range(25)]], .005)
            for c in (.18, .36, .55, .76):
                seam_line(p, sh, [(c, .4), (c, 2.2)], .005)
            hatch(p, sh, .62, 1.0, .62, 1.05, .16, .009)
            q, nn, _, _ = surface_frame(sh, .69, 1.0)
            p.box((0, 0, .012), (.1, .02, .026), 'steel', .004, frame_between(q, (0, 0, 1), nn))
            for i in range(6):
                q, nn, _, _ = surface_frame(sh, .82, .55 + i * .27)
                p.box((0, 0, .002), (.24, .03, .012), 'steel', .003, frame_between(q, (0, 0, 1), nn))
            for i in range(9):
                q, nn, _, _ = surface_frame(sh, .1 + i * .085, .47)
                p.box((0, 0, 0), (.16, .045, .004), 'void', 0, frame_between(q, (0, 0, 1), nn))
    # Masts: attack scope, optronic, snorkel, radar, whip.
    for y, r, h, kind in ((.35, .035, .95, 'scope'), (.05, .06, 1.1, 'optronic'), (-.32, .085, .42, 'snorkel'), (-.68, .045, .72, 'radar'), (-1.0, .012, 1.0, 'whip')):
        with p.at(move(0, y, top - .02) @ up):
            p.lathe([(0, r * 1.9 + .02), (.032, r * 1.9 + .02, .003), (.05, r * 1.5), (.05, r)], 'steel', p.seg(24), (False, False))
            wide = Matrix.Diagonal((.75, 1, 1.5, 1))
            if kind == 'snorkel':
                p.lathe([(0, r), (h * .8, r)], 'graphite', p.seg(28), (False, False), wide)
                p.lathe([(h * .8, r), (h * .82, r * 1.25, .004), (h, r * 1.2, .01), (h, 0)], 'graphite', p.seg(28), (False, True), wide)
            elif kind == 'whip':
                p.lathe([(0, r * 1.8), (.18, r * 1.5), (.2, r * .6), (h, r * .3)], 'graphite', 8, (False, True))
            else:
                p.lathe([(0, r * 1.35), (h * .45, r * 1.35), (h * .46, r), (h * .86, r)], 'graphite' if kind == 'optronic' else 'steel', p.seg(24), (False, False))
                if kind == 'scope':
                    p.lathe([(h * .86, r), (h * .88, r * .7), (h * .97, r * .7), (h, r * .5), (h, 0)], 'graphite', p.seg(20), (False, True))
                    p.box((0, h * .93, -r * .7), (r * .8, r * 1.1, .006), 'darkGlass', 0)
                elif kind == 'optronic':
                    p.lathe([(h * .84, r), (h * .86, r * 1.35, .005), (h * .97, r * 1.35, .02), (h + .02, r * .8), (h + .02, 0)], 'graphite', p.seg(28), (False, True))
                    p.box((0, h * .92, -r * 1.32), (r * 1.1, r * 1.0, .01), 'darkGlass', .002)
                else:
                    p.lathe([(h * .84, r), (h * .88, r * 1.2, .004), (h * .9, r * .8)], 'steel', p.seg(20), (False, True))
                    p.box((0, h * .95, 0), (.55, .09, .07), 'white', .02)
    # Planes on turned roots.
    for side in (-1, 1):
        rings = []
        for t in (0, .04, .5, .9, .95, .985, 1) if p.fine else (0, .9, 1):
            tip = 1 if t < .9 else math.sqrt(max(.04, 1 - ((t - .9) / .102) ** 2))
            c, th = (1.05 - .3 * t) * tip, .14 * (1 - .35 * t) * tip
            rings.append([V((side * (.42 + 1.18 * t), .78 - .14 * t + c * (.42 - u), base + 1.45 + w * th)) for u, w in aerofoil(9 if p.fine else 4, .05)])
        p.loft(rings, 'cowl')
        p.lathe([(-.05, .24), (.03, .235, .004), (.05, .21), (.05, 0)], 'graphite', p.seg(36), (False, True), move(side * .425, .80, base + 1.45) @ turn('Z', -side * math.pi / 2))
    lamp(p, move(0, 1.42, top - .02) @ up, .035, 'lampWhite', 'graphite')
    return p


# ---------------------------------------------------------------- screws and rudder
def blade_set(p, blades, R, hub, pitch, skew, chord, m='bronze', rake=.0):
    """Skewed blades of true helical pitch: `pitch` metres a turn, `skew` radians at the tip, `chord` (root, widest, tip)."""
    def chord_at(t):
        if t < .65:
            return chord[0] + (chord[1] - chord[0]) * math.sin(t / .65 * math.pi / 2)
        return chord[1] + (chord[2] - chord[1]) * ((t - .65) / .35) ** 2.4
    stations = [0, .08, .2, .35, .5, .65, .78, .88, .95, 1] if p.fine else [0, .3, .65, .9, 1]
    sec = aerofoil(8 if p.fine else 3, .08)
    for a0 in angles(blades):
        rings = []
        for t in stations:
            r = hub * .92 + (R - hub * .92) * t
            c = chord_at(t)
            beta = math.atan2(pitch, TAU * r)
            th = c * (.17 * (1 - t) ** 1.5 + .035)
            ring = []
            for u, w in sec:
                x, nrm = (.5 - u) * c, w * th + .05 * c * (1 - (2 * u - 1) ** 2)
                s_ = x * math.cos(beta) - nrm * math.sin(beta)
                a = a0 + skew * t ** 1.8 + s_ / r
                ring.append(V((r * math.cos(a), x * math.sin(beta) + nrm * math.cos(beta) - rake * t, r * math.sin(a))))
            rings.append(ring)
        p.loft(rings, m)


def screw_large(ident='screwLarge', level=0):
    """1.6 m screw, five skewed blades, at the end of a shaft that goes up into the hull, in an A-bracket. Origin at the disc,
    thrust along +Y; the hull lies ahead and above (+Z)."""
    R, hub = .8, .155
    p = Hero(ident, (1.6, .56, 1.6), 'ReachShaft', level)
    n = p.seg(48)
    with p.node('ScrewBlades'):
        blade_set(p, 5, R, hub, 1.35, -.62, (.30, .46, .10), rake=.05)
        p.lathe([(-.28, 0), (-.275, .045, .01), (-.2, .115), (-.12, hub), (.14, hub * 1.02), (.17, hub * .97), (.17, 0)], 'bronze', n, (True, True))
        p.bolts(.115, .1705, 8, 'steel', .013)
        # Specks on the swept cylinder: the size is that of any position of the blades.
        for c in ((R, 0, 0), (-R, 0, 0), (0, 0, R), (0, 0, -R)):
            p.box([v - math.copysign(.0004, v) if v else 0 for v in c], (.0008,) * 3, 'bronze', 0)
        p.box((0, .2796, 0), (.0008,) * 3, 'bronze', 0)
    # Rope guard, bearing with its bracket, shaft, zinc rings, stern tube.
    p.lathe([(.18, hub * .95), (.2, hub, .004), (.46, hub * 1.02), (.56, .17), (.60, .185, .01), (1.06, .185, .01), (1.10, .165), (1.2, .1)], 'cowl', n, (True, False))
    p.lathe([(1.08, .078), (3.0, .078)], 'steel', p.seg(28), (False, False))
    for y in (1.35, 1.75) if p.fine else ():
        p.lathe([(y - .05, .079), (y - .045, .1, .006), (y + .045, .1, .006), (y + .05, .079)], 'galvanised', p.seg(28), (False, False))
    for s in (-1, 1):
        a, b = V((s * .12, .83, .10)), V((s * .62, .95, 1.25))
        rings = []
        for t in (0, .06, .5, .94, 1) if p.fine else (0, 1):
            c = .34 * (1 + .35 * abs(2 * t - 1) ** 6)
            q = a.lerp(b, t)
            rings.append([q + V((w * .075, c * (.5 - u), 0)) for u, w in aerofoil(8 if p.fine else 3, .08)])
        p.loft(rings, 'cowl')
        p.box((b.x, b.y, b.z + .01), (.3, .52, .03), 'cowl', .008)
        if p.fine:
            for dx in (-.11, .11):
                for dy in (-.2, -.07, .07, .2):
                    p.bolt(move(b.x + dx, b.y + dy, b.z - .005) @ turn('X', -math.pi / 2), .013)
    p.lathe([(2.5, .12), (2.52, .15, .006), (2.7, .16), (3.0, .2)], 'cowl', p.seg(36), (False, False))
    return p


def screw_shrouded(ident='screwShrouded', level=0):
    """1.4 m pump-jet for the end of a submarine's tail: a ring wing on seven stators, seven skewed blades in it."""
    p = Hero(ident, (1.6, .8, 1.6), None, level)
    n = 64 if p.fine else 32
    hub = .2
    ring = [(.4 - .72 * u, .735 + w * .125 + .02 * (1 - u) ** 2) for u, w in aerofoil(12 if p.fine else 5, .04)]
    k = .8 / max(r for _, r in ring)
    ring = [(y, r * k) for y, r in ring]
    p.lathe(ring + [ring[0]], 'cowl', n)
    p.lathe([(.0, hub), (.15, hub * 1.08), (.4, .27), (.4, 0)], 'cowl', p.seg(56), (True, True))
    for a in angles(7):
        p.loft([[round_at(a + (w * .035 + .12 * (u - .5) ** 2) / r, r, .34 - .26 * u) for u, w in aerofoil(6 if p.fine else 3, .1)] for r in (.18, .45, .74)], 'cowl')
    with p.node('ScrewBlades'):
        with p.at(move(0, -.12, 0)):
            blade_set(p, 7, .675, hub, .95, -.7, (.17, .24, .19))
        p.lathe([(-.40, 0), (-.395, .03, .008), (-.33, .1), (-.24, .165), (-.18, hub * .985), (-.005, hub * .985), (-.005, 0)], 'bronze', p.seg(48), (True, True))
    return p


def rudder_spade(ident='rudderSpade', level=0):
    """Balanced spade rudder: span 1.6 m along X (its head at -X, under the hull), chord 1.2 m along Y, leading edge forward."""
    p = Hero(ident, (1.6, 1.2, .2), None, level)
    count = 12 if p.fine else 5
    rings = []
    for t in (0, .5, .95, .985, 1) if p.fine else (0, 1):
        tip = 1 if t < .96 else .985 if t < .99 else .93
        c, y0 = (1.2 - .22 * t) * tip, .6 - .14 * t
        rings.append([V((-.8 + 1.6 * t, y0 - c * u, w * .2 * (1 - .25 * t) * (1 if t < .96 else .8 if t < .99 else .4))) for u, w in aerofoil(count, .035)])
    p.loft(rings, 'cowl')
    if p.fine:
        for s in (-1, 1):
            for x, y in ((-.35, .12), (.3, .1)):
                p.box((x, y, s * .078), (.24, .07, .03), 'galvanised', .012)
    with p.node('ReachStock'):
        f = move(0, .26, 0) @ turn('Z', math.pi / 2)  # Y of the frame points to -X, into the hull
        p.lathe([(.78, .075), (1.6, .075)], 'steel', p.seg(28), (False, False), f)
        p.lathe([(.81, .14), (.83, .15, .006), (.90, .16), (1.1, .24, .006), (1.13, .24)], 'cowl', p.seg(36), (True, False), f)
    return p


def stern_sub(ident='sternSub', level=0):
    """Tail of a submarine: from the hull's 2.5 m to the 0.82 m of a pump-jet in one curve that leaves the hull without a corner;
    flood slots, frames of the ballast tank, a round hatch, zinc anodes, a stern light on the upper side. +Z is up."""
    p = Hero(ident, (2.5, 3.5, 2.5), None, level)
    R, r1, h = 1.25, .41, 1.75
    n = 96 if p.fine else 32
    k = 20 if p.fine else 7
    prof = [(-h, r1)]
    for i in range(1, k):
        t = i / k  # from the narrow end; straight there, level where it meets the hull
        prof.append((-h + 2 * h * t, r1 + (R - r1) * (1.42 * t - .42 * t ** 3.4)))
    prof += [(h - .003, R), (h, R - .003)]
    p.lathe(prof, 'cowl', n, (True, True))
    if not p.fine:
        return p
    s = Rev(prof[:-1])
    for y, w, m in ((-1.62, .008, 'void'), (-.75, .005, 'void'), (.1, .005, 'void'), (.95, .005, 'void')):
        seam_line(p, s, [(TAU * i / 96, y) for i in range(97)], w, m)
    for a in angles(8, TAU / 16):
        seam_line(p, s, [(a, y) for y in (-.75, -.3, .1)], .004)
        seam_line(p, s, [(a + TAU / 16, y) for y in (.1, .5, .95)], .004)
    for a in angles(24):
        q, nn, _, _ = surface_frame(s, a, -1.66)
        p.bolt(along(nn, q), .008)
    for sx in (0, 1):
        put = lambda a: a if sx == 0 else math.pi - a
        for row in (0, 1):
            for i in range(6):
                slot(p, s, put(-.95 - .2 * row), .25 + i * .2, .05, .11, rim='graphite')
        for y in (-1.25, -.95):
            p.box((0, 0, .012), (.07, .2, .028), 'galvanised', .011, on_skin(s, put(.0), y))
    q, nn, _, _ = surface_frame(s, math.pi / 2, .40)
    # The hatch: a coaming cut to the hull's curve carries a level seat; on it a domed lid with a hinge, two dogs, a hand wheel.
    f = along(nn, q)
    _, _, su, sv = surface_frame(s, math.pi / 2, .40)
    flat = .052

    def foot(r, a, up):
        """On the hull at `r` from the middle, `up` over its skin."""
        d = f.to_3x3() @ V((math.cos(a) * r, 0, math.sin(a) * r))
        e = 1e-3
        du, dv = s(math.pi / 2 + e, .40) - q, s(math.pi / 2, .40 + e) - q
        w, n_, _, _ = surface_frame(s, math.pi / 2 + d.dot(du.normalized()) / su, .40 + d.dot(dv.normalized()) / sv)
        return w + n_ * up

    def level(r, a, y):
        return f @ V((math.cos(a) * r, y, math.sin(a) * r))

    ring = [TAU * i / 48 for i in range(48)]
    low = lambda r, up: [foot(r, a, up) for a in ring]
    high = lambda r, y: [level(r, a, y) for a in ring]
    mix = lambda r, t: [foot(r, a, .012).lerp(level(r, a, flat), t) for a in ring]
    coaming = [low(.445, -.006), low(.445, .008), low(.438, .011), low(.385, .012), mix(.362, .16), mix(.347, .5), mix(.342, .88), high(.334, flat), high(.27, flat)]
    if (coaming[4][1] - coaming[4][0]).cross(coaming[6][0] - coaming[4][0]).dot(coaming[4][0] - q) < 0:
        coaming = [r_[::-1] for r_ in coaming]
    p.loft(coaming, 'cowl', (False, False))
    for a in angles(16, TAU / 32):
        o = foot(.412, a, .011)
        p.bolt(along(nn, o), .007)
    p.lathe([(flat - .004, .30), (flat + .004, .30)], 'rubber', 48, (False, False), f)
    p.lathe([(flat + .003, .312, .004), (flat + .026, .312, .008), (flat + .034, .285), (flat + .058, .16), (flat + .064, 0)], 'graphite', 48, (True, True), f)
    p.lathe([(flat + .06, .035), (flat + .092, .03, .004), (flat + .092, 0)], 'steel', 20, (False, True), f)
    p.torus(.10, .010, flat + .092, 'yellow', 36, 8, f)
    for i in range(3):
        a = TAU * i / 3
        tube(p, [f @ V((0, flat + .086, 0)), f @ V((math.cos(a) * .10, flat + .092, math.sin(a) * .10))], .006, 'yellow', 8)
    for a in (0, math.pi / 2, math.pi):
        p.box((0, 0, 0), (.05, .03, .07), 'steel', .006, f @ turn('Y', -a) @ move(.318, flat + .022, 0))
    p.box((0, 0, 0), (.10, .05, .16), 'graphite', .01, f @ turn('Y', math.pi / 2) @ move(.33, flat + .012, 0))
    q, nn, _, _ = surface_frame(s, math.pi / 2, -.55)
    g = along(nn, q)
    p.lathe([(-.02, .06), (.02, .055, .006), (.05, .035)], 'graphite', 24, (False, False), g)
    p.lathe([(.05, .034), (.075, .03), (.09, .018), (.094, 0)], 'lampWhite', 24, (False, True), g)
    return p


def stern_plane(ident='sternPlane', level=0):
    """One of the four planes of a submarine's X tail, all-moving: span 1.1 m along X (root at -X), chord 1 m along Y. It turns
    on a stock in a round boss that reaches into the hull's cone; a rounded tip, a zinc anode, lifting eye."""
    p = Hero(ident, (1.1, 1.0, .16), None, level)
    count = 12 if p.fine else 5
    rings = []
    for t in (0, .5, .92, .965, .99, 1) if p.fine else (0, .92, 1):
        tip = {.965: .985, .99: .95, 1: .87}.get(t, 1)
        c = (1.0 - .32 * t) * tip
        y0 = .5 - .30 * t - (1.0 - .32 * t) * (1 - tip) * .4
        thin = {.965: .8, .99: .5, 1: .12}.get(t, 1)
        rings.append([V((-.55 + 1.1 * t, y0 - c * u, w * .16 * (1 - .32 * t) * thin)) for u, w in aerofoil(count, .03)])
    p.loft(rings, 'cowl')
    if p.fine:
        for s in (-1, 1):
            p.box((-.05, -.02, s * .066), (.22, .06, .026), 'galvanised', .011)
    with p.node('ReachStock'):
        f = move(0, .2, 0) @ turn('Z', math.pi / 2)
        p.lathe([(.535, .10), (.55, .105, .004), (.575, .17, .008), (.60, .21, .01), (.95, .22)], 'graphite', p.seg(44), (True, False), f)
        if p.fine:
            p.bolts(.19, -.592, 10, 'steel', .009, up=1, at=move(0, .2, 0) @ turn('Z', -math.pi / 2))
    return p


# ---------------------------------------------------------------- superstructure
def wheelhouse(ident='wheelhouse', level=0):
    """3.2 m wide, 2.6 m long, 2.4 m high: windows raked forward in one dark band, a door each side, wipers, a roof with its
    visor and side lanterns; inside a console, a chair and a helmsman at the wheel."""
    p = Hero(ident, (3.2, 2.6, 2.4), None, level)
    wx, zf, za, cham = 1.42, -.92, 1.18, .42  # half width, front and aft wall at the sill (Z aft), cut corners
    floor = -1.2
    sill, head, roof = floor + 1.02, floor + 1.93, floor + 2.16
    mid = (0, 0, .1)

    def plan(push, wide=0.0):
        f, w = zf - push, wx + wide
        return [(-w, za), (-w, f + cham), (-w + cham, f), (w - cham, f), (w, f + cham), (w, za)]
    P = lambda pts, y: [V((x, y, z)) for x, z in pts]
    with deck(p):
        base, lean = plan(0), plan(.3, .03)
        wall(p, P(base, floor), P(base, sill), 'cowl', mid)
        wall(p, P(plan(.02, .02), sill - .07), P(plan(.02, .02), sill - .01), 'graphite', mid)
        slab(p, [(x * .985, mid[2] + (z - mid[2]) * .985) for x, z in base], floor + .01, floor + .11, 'deckGrey')
        for (y, w0, w1, h) in ((floor, wx, wx + .03, head),):
            quad(p, (w0, y, za), (-w0, y, za), (-w1, h, za), (w1, h, za), 'cowl', (0, 0, 1))
            quad(p, (w0, y, za - .04), (-w0, y, za - .04), (-w1, h, za - .04), (w1, h, za - .04), 'cabinLit', (0, 0, -1))
            quad(p, (-1.38, head - .01, za), (1.38, head - .01, za), (1.05, head - .01, -1.1), (-1.05, head - .01, -1.1), 'cabinLit', (0, -1, 0))
            p.box((0, head - .02, .1), (.5, .02, .12), 'lampWhite', 0)
        inner = lambda pts: [(x * .975, mid[2] + (z - mid[2]) * .975) for x, z in pts]
        for i in range(5):
            a, b, c, d = P(inner(base), floor)[i], P(inner(base), floor)[i + 1], P(inner(base), sill)[i + 1], P(inner(base), sill)[i]
            quad(p, a, b, c, d, 'cabinLit', V((-(a.x + b.x), 0, .2 - (a.z + b.z))))
        # Window band: panes between mullions, leaning out at the head.
        for i, count in enumerate((3, 1, 3, 1, 3)):
            a0, a1, b0, b1 = P(base, sill)[i], P(base, sill)[i + 1], P(lean, head)[i], P(lean, head)[i + 1]
            out = (a1 - a0).cross(b0 - a0).normalized()
            if out.dot((a0 + a1) / 2 - V(mid)) < 0:
                out = -out
            for j in range(count):
                u0, u1 = j / count, (j + 1) / count
                c = [a0.lerp(a1, u0), a0.lerp(a1, u1), b0.lerp(b1, u1), b0.lerp(b1, u0)]
                m_ = sum(c, V()) / 4
                # The opening: a frame 45 mm wide whatever the pane's size.
                w_, h_ = (c[1] - c[0]).length, (c[3] - c[0]).length
                ex, ey = (c[1] - c[0]).normalized(), (c[3] - c[0]).normalized()
                fr = [c[0] + ex * .045 + ey * .05, c[1] - ex * .045 + ey * .05, c[2] - ex * .045 - ey * .05, c[3] + ex * .045 - ey * .05]
                g = [q - out * .022 for q in fr]
                quad(p, *g, 'glass', out)
                for k in range(4):
                    k2 = (k + 1) % 4
                    quad(p, c[k], c[k2], fr[k2], fr[k], 'graphite', out)
                    quad(p, fr[k], fr[k2], g[k2], g[k], 'rubber', m_ - (fr[k] + fr[k2]) / 2)
                    quad(p, c[k] - out * .05, c[k2] - out * .05, fr[k2] - out * .05, fr[k] - out * .05, 'interior', -out)
                    quad(p, g[k], g[k2], fr[k2] - out * .05, fr[k] - out * .05, 'interior', m_ - (fr[k] + fr[k2]) / 2)
                if p.fine and i in (1, 2, 3):
                    t_ = (fr[2] + fr[3]) / 2 + ey * .02 + out * .012
                    e = m_ + out * .008
                    p.box((0, 0, 0), (.08, .045, .03), 'anodBlack', .006, frame_between(t_, ey, out))
                    tube(p, [t_ + out * .008, e], .005, 'anodBlack', 6)
                    side_ = (ex * .22 - ey * .2) if w_ > .5 else (ex * .1 - ey * .24)
                    tube(p, [e - side_, e + side_], .006, 'rubber', 5)
        wall(p, P(lean, head), P(lean, roof), 'cowl', mid)
        quad(p, (wx + .03, head, za), (-wx - .03, head, za), (-wx - .03, roof, za), (wx + .03, roof, za), 'cowl', (0, 0, 1))
        eave = [(-1.6, 1.3), (-1.6, -.78), (-1.12, -1.3), (1.12, -1.3), (1.6, -.78), (1.6, 1.3)]
        slab(p, eave, roof - .01, roof + .07, 'cowl', .015)
        slab(p, [(x * .9, z * .9) for x, z in eave], roof + .06, roof + .078, 'deckGrey')
        for s in (-1, 1):
            p.box((s * (wx + .012), floor + 1.0, .74), (.03, 1.75, .7), 'cowl', .012)
            p.box((s * (wx + .03), floor + 1.42, .74), (.012, .5, .42), 'graphite', .004)
            p.box((s * (wx + .037), floor + 1.42, .74), (.004, .42, .34), 'darkGlass', 0)
            if p.fine:
                x0, x1 = s * (wx + .02), s * (wx + .08)
                tube(p, [(x0, floor + .85, .46), (x1, floor + .87, .46), (x1, floor + 1.1, .46), (x0, floor + 1.12, .46)], .01, 'steel', 8, .02)
                for y in (.45, 1.5):
                    p.cyl((s * (wx + .035), floor + y, 1.09), .015, .1, 'steel', 10, .002)
                tube(p, [(x0 - s * .03, floor + .92, -.32), (x1, floor + .92, -.32), (x1, floor + .92, .28), (x0 - s * .03, floor + .92, .28)], .014, 'steel', 8, .04)
        # Aft wall: two windows and a life ring; the middle is free for a ladder.
        for s in (-1, 1):
            p.box((s * .9, floor + 1.5, za + .008), (.62, .56, .03), 'graphite', .01 if p.fine else 0)
            p.box((s * .9, floor + 1.5, za + .024), (.52, .46, .004), 'darkGlass', 0)
        ring_ = move(.9, floor + .72, za + .045)
        p.torus(.24, .055, 0, 'tubeOrange', p.seg(36), 12 if p.fine else 6, ring_ @ turn('X', math.pi / 2))
        for a in angles(4, .785) if p.fine else ():
            p.lathe([(-.03, .05), (-.03, .058), (.03, .058), (.03, .05)], 'white', 14, (False, False), along(V((-math.sin(a), math.cos(a), 0)), V((.9 + .24 * math.cos(a), floor + .72 + .24 * math.sin(a), za + .045))))
        # Inside.
        p.box((0, floor + .56, -.55), (2.1, .9, .42), 'graphite', .03)
        p.box((0, floor + 1.02, -.57), (2.1, .05, .5), 'anodBlack', .015)
        for x in (-.78, -.32, .32, .78):
            f = move(x, floor + 1.16, -.66) @ turn('X', -.35)
            display(p, f @ move(0, 0, .008), .33, .2, {-.78: 'systems', -.32: 'map', .32: 'flight', .78: 'text'}[x])
        f = move(0, floor + 1.08, -.24) @ turn('X', math.pi / 2 - .35)
        p.torus(.2, .013, 0, 'steel', p.seg(36), 8, f)
        p.lathe([(-.12, .025), (.01, .03, .004), (.01, 0)], 'steel', 14, (False, True), f)
        for a in angles(3, .5) if p.fine else ():
            tube(p, [f @ V((0, 0, 0)), f @ round_at(a, .2)], .008, 'steel', 6)
        swivel_chair(p, move(.85, floor + .11, .15))
        person(p, move(0, floor + .11, .12), 'navy', False, 'yellow', dict(cap='officer', headset=False))
        # Roof: a grab rail, side lanterns against their screens.
        if p.fine:
            rail_run(p, [(-1.4, roof + .078, -.55), (-1.4, roof + .078, 1.1), (1.4, roof + .078, 1.1), (1.4, roof + .078, -.55)], .148, 'gloss', 1, .012, .012, False, .85)
        for s in (-1, 1):
            p.box((s * 1.5, roof + .13, -.40), (.03, .13, .3), 'anodBlack', .004)
            lamp(p, move(s * 1.55, roof + .068, -.42), .032, 'lampGreen' if s > 0 else 'lampRed', 'anodBlack')
        p.box((0, roof + .2395, 0), (.004, .001, .004), 'gloss', 0)
    return p


def strut(p, a, b, r0, r1, m='gloss', n=22):
    a, b = V(a), V(b)
    p.lathe([(0, r0), ((b - a).length, r1)], m, p.seg(n), (False, True), along(b - a, a))


def foot_plate(p, at_, r, bolts=6):
    with p.at(at_):
        p.lathe([(0, r), (.012, r, .003), (.012, r * .5), (.05, r * .45)], 'galvanised', p.seg(24), (False, False))
        p.bolts(r * .78, .012, bolts, 'galvanised', .008)


def ship_mast(ident='shipMast', level=0):
    """3 m mast: a raked main post with two stays, the radar on its bracket, a yard with lanterns and horns, dome, whips."""
    p = Hero(ident, (1.775, 1.308, 3.022), None, level)
    p.settle = True
    y0 = -1.5
    with deck(p):
        strut(p, (0, y0, .2), (0, y0 + 2.55, .42), .085, .055)
        foot_plate(p, move(0, y0, .2), .16, 8)
        for s in (-1, 1):
            strut(p, (s * .42, y0, -.54), (0, y0 + 1.72, .33), .045, .035)
            foot_plate(p, move(s * .42, y0, -.54), .11)
        c = V((0, y0 + 1.62, -.12))
        slab(p, [(-.24, .5), (-.24, -.3), (.24, -.3), (.24, .5)], c.y - .04, c.y - .015, 'gloss')
        for s in (-1, 1):
            strut(p, (0, y0 + 1.2, .30), (s * .2, c.y - .03, -.28), .018, .016, n=12)
        p.lathe([(-.02, .13), (.1, .125, .01), (.15, .09, .008), (.2, .05), (.23, .05)], 'gloss', p.seg(28), (True, True), move(*c))
        p.box((0, c.y + .26, c.z), (1.6, .1, .09), 'gloss', .03)
        p.box((0, c.y + .26, c.z - .046), (1.5, .07, .004), 'graphite', 0)
        yy = y0 + 2.1
        strut(p, (-.87, yy, .38), (.87, yy, .38), .025, .025)
        for s in (-1, 1):
            strut(p, (s * .6, yy, .38), (0, yy - .35, .355), .012, .012, n=10)
            lamp(p, move(s * .85, yy + .015, .38), .034, 'lampRed' if s < 0 else 'lampGreen')
            f = move(s * .32, yy + .07, .36) @ turn('X', -math.pi / 2)
            p.lathe([(0, .012), (.18, .016), (.26, .05), (.27, .052), (.27, .046), (.1, .006), (.1, 0)], 'steel', 16 if p.fine else 8, (True, True), f)
            p.box((s * .32, yy + .035, .34), (.03, .07, .03), 'steel', .003)
        yt = y0 + 2.55
        p.lathe([(-.02, .06), (.02, .15, .004), (.04, .15, .004), (.05, .13), (.14, .15), (.22, .12), (.27, .07), (.285, 0)], 'white', p.seg(32), (True, True), move(0, yt, .42))
        p.box((0, yt - .33, .32), (.05, .02, .2), 'gloss', .004)
        lamp(p, move(0, yt - .32, .26), .035, 'lampWhite')
        for s, h in ((-1, .884), (1, .84)):
            p.lathe([(0, .016), (.12, .014), (.13, .006), (h, .003)], 'white', 8, (True, True), move(s * .55, yy + .016, .38))
        if p.fine:
            for i in range(7):
                y = y0 + .3 + i * .27
                z = .2 + .22 * (y - y0) / 2.55
                tube(p, [(-.17, y, z + .02), (.17, y, z + .02)], .01, 'steel', 8)
            p.harness([(.09, y0 + .06, .21), (.083, y0 + .9, .285), (.075, y0 + 1.55, .34), (.062, y0 + 2.4, .41)], .012, 'cable', .05, ends=('outlet', 'outlet'), clamps=.35, stand=(-1, 0, 0))
        p.box((0, y0 + .006, .64), (.12, .012, .02), 'galvanised', 0)
        strut(p, (0, y0 + .01, .64), (0, y0 + 1.1, .31), .02, .02, n=12)
    return p


def funnel(ident='funnel', level=0):
    """Raked casing with a rounded front, louvres each side, twin uptakes with their soot, a band of the mark's colour."""
    p = Hero(ident, (1.2, 1.8, 2.0), None, level)
    y0 = -1.0
    n = 9 if p.fine else 3

    def ring(h, k=1.0):
        t = h / 1.62
        return [V((a, y0 + h, -b + .16 * t)) for a, b in rounded_rect(1.08 * k * (1 - .10 * t), 1.6 * k * (1 - .14 * t), .34 * k, n)]
    with deck(p):
        p.loft([ring(.03), ring(.5), ring(1.02)], 'cowl', (True, False))
        p.loft([ring(1.02), ring(1.32)], 'accent', (False, False))
        p.loft([ring(1.32), ring(1.57), ring(1.62, .97), ring(1.62, .93), ring(1.52, .92)], 'graphite', (False, True))
        for z in (-.06, .42):
            with p.tone(soot=.6):
                p.lathe([(-.1, .13), (.36, .13), (.38, .14, .003), (.38, .115), (.05, .115), (.05, 0)], 'steel', p.seg(28), (False, True), move(0, y0 + 1.62, z))
        for s in (-1, 1):
            f = move(s * .515, y0 + .55, .08) @ turn('Y', s * math.pi / 2) @ turn('X', -.033)
            p.box((0, 0, 0), (.8, .62, .05), 'graphite', .008, f)
            for i in range(7 if p.fine else 3):
                p.box((0, -.24 + i * (.08 if p.fine else .24), .03), (.72, .05, .02), 'gloss', .003, f)
        p.box((0, y0 + .02, .0), (1.2, .04, 1.8), 'cowl', .008 if p.fine else 0)
        if p.fine:
            for s in (-1, 1):
                tube(p, [(s * .17, y0 + .03, .84), (s * .17, y0 + 1.5, .88)], .011, 'steel', 6)
            for i in range(5):
                tube(p, [(-.17, y0 + .3 + i * .27, .85 + .008 * i), (.17, y0 + .3 + i * .27, .85 + .008 * i)], .011, 'steel', 8)
            for i in (0, 4):
                for s in (-1, 1):
                    tube(p, [(s * .17, y0 + .3 + i * .27, .85), (s * .17, y0 + .3 + i * .27, .72)], .009, 'steel', 6)
    return p


def railing(ident='railing', level=0):
    """Two metres of guard rail along Y, standing on a deck's edge: three posts, three rails that meet the next length's."""
    p = Hero(ident, (.1, 2.0, 1.06), None, level)
    with deck(p):
        y0 = -.53
        for h, r in ((1.045, .015), (.70, .011), (.36, .011)):
            p.lathe([(-1.0, r), (1.0, r)], 'gloss', p.seg(18) if h > 1 else 10, (True, True), move(0, y0 + h, 0) @ turn('X', math.pi / 2))
        for z in (-.95, 0, .95):
            p.lathe([(0, .021), (1.04, .017)], 'gloss', p.seg(18), (False, True), move(0, y0, z))
            p.box((0, y0 + .006, z), (.1, .012, .1), 'galvanised', .002)
            if p.fine:
                for sx in (-1, 1):
                    for sz in (-1, 1):
                        p.bolt(move(sx * .035, y0 + .012, z + sz * .035), .006)
                for h in (.70, .36):
                    p.sphere((0, y0 + h, z), (.024, .018, .024), 'gloss', 12, 8)
    return p


def anchor(p, k=1.0):
    """Stockless anchor hanging in its pocket: shank up (+Y), flukes up either side of it, crown at the origin."""
    p.box((0, .42 * k, 0), (.085 * k, .84 * k, .07 * k), 'galvanised', .014 * k)
    p.lathe([(-.035 * k, .05 * k), (-.035 * k, .085 * k, .008 * k), (.035 * k, .085 * k, .008 * k), (.035 * k, .05 * k), (-.035 * k, .05 * k)], 'galvanised', p.seg(24), at=move(0, .86 * k, 0) @ turn('Z', math.pi / 2))
    p.box((0, 0, 0), (.62 * k, .16 * k, .17 * k), 'galvanised', .035 * k)
    for s in (-1, 1):
        q = [(0, 0), (.17 * k, 0), (.15 * k, .3 * k), (.06 * k, .56 * k), (0, .42 * k)]
        p.prism([(s * x, y) for x, y in q], .05 * k, 'galvanised', move(s * .13 * k, .05 * k, 0))


def anchor_pocket(ident='anchorPocket', level=0):
    """Anchor on a ship's side: a dark plate that follows the hull, its rim, the hawse pipe's lip, the anchor with its chain."""
    p = Hero(ident, (1.0, 1.36, .296), None, level)
    z0 = -.148
    out = rounded_rect(1.0, 1.36, .16, 5 if p.fine else 2)
    pts = []
    for a, b in zip(out, out[1:] + out[:1]):
        k = max(1, math.ceil(math.dist(a, b) / .1)) if p.fine else 1
        pts += [(a[0] + (b[0] - a[0]) * i / k, a[1] + (b[1] - a[1]) * i / k) for i in range(k)]
    m = len(pts)
    row = lambda s, z: [V((x * s, y * s, z0 + z)) for x, y in pts]
    with p.node('Saddle'):
        rows = [(1.0, -.02, 'cowl'), (1.0, .03, 'cowl'), (.985, .045, 'cowl'), (.90, .045, 'cowl'), (.88, .006, 'graphite'), (.6, .006, 'graphite'), (.3, .006, 'graphite')]
        for (s0, h0, _), (s1, h1, m_) in zip(rows, rows[1:]):
            p.add(row(s0, h0) + row(s1, h1), [(i, (i + 1) % m, m + (i + 1) % m, m + i) for i in range(m)], m_)
        p.add(row(.3, .006), [tuple(range(m))], 'graphite')
    # The size is the anchor's box and the plate's outline.
    p.add(row(1.0, .0), [tuple(range(m))], 'graphite')
    f = move(0, .455, z0 + .075) @ turn('X', math.pi / 2 - .5)
    p.lathe([(.03, .2), (.07, .2), (.10, .185, .02), (.10, .14), (.05, .135), (.05, 0)], 'cowl', p.seg(36), (False, True), f)
    with p.at(move(0, -.40, z0 + .16) @ turn('X', .06)):
        anchor(p)
    if p.fine:
        for i in range(3):
            q = V((0, .47 + i * .05, z0 + .20 - i * .045))
            p.torus(.03, .011, 0, 'galvanised', 14, 6, at=move(*q) @ turn('Y', (i % 2) * math.pi / 2) @ turn('X', math.pi / 2) @ Matrix.Diagonal((.75, 1, 1.25, 1)))
    return p


def windlass(ident='windlass', level=0):
    """Anchor windlass for a foredeck: bed, two chain wheels with their brakes, gear case, motor, warping drums, the chain to the
    hawse ahead."""
    p = Hero(ident, (1.5, 1.4, .8), None, level)
    y0 = -.4
    ax = y0 + .42
    X = turn('Z', -math.pi / 2)
    with deck(p):
        p.box((0, y0 + .03, 0), (1.3, .06, 1.4), 'gloss', .01)
        p.lathe([(-.75, 0), (-.75, .05), (-.74, .13, .008), (-.70, .145, .01), (-.60, .1), (-.52, .1), (-.47, .15, .01), (-.44, .15, .006), (-.44, .045), (.44, .045), (.44, .15, .006), (.47, .15, .01), (.52, .1), (.60, .1), (.70, .145, .01), (.74, .13, .008), (.75, .05), (.75, 0)],
                'gloss', p.seg(36), (True, True), move(0, ax, .1) @ X)
        for s in (-1, 1):
            f = move(s * .27, ax, .1) @ X
            p.lathe([(-.07, .04), (-.07, .1), (-.065, .2, .006), (-.045, .2, .006), (-.03, .15), (.03, .15), (.045, .2, .006), (.065, .2, .006), (.07, .1), (.07, .04)], 'galvanised', p.seg(40), (True, True), f)
            p.lathe([(.08, .04), (.08, .19, .003), (.11, .19, .003), (.11, .04)], 'steel', p.seg(40), (True, True), f)
            p.prism([(-.3, 0), (.3, 0), (.13, .40), (.05, .5), (-.05, .5), (-.13, .40)], .035, 'gloss', move(s * .42, y0 + .05, .1) @ turn('Y', math.pi / 2))
            if p.fine:
                for a in angles(5, .3):
                    p.box((0, 0, .155), (.05, .05, .02), 'steel', .006, f @ polar(a, 0, 0))
                run = smooth([V((s * .27, ax + .16, .1)), V((s * .27, ax + .12, -.05)), V((s * .27, y0 + .22, -.35)), V((s * .27, y0 + .19, -.56))], .15)
                for i in range(int(length_of(run) / .058)):
                    q, d = walk(run, .058 * (i + .5))
                    p.torus(.026, .009, 0, 'galvanised', 12, 5, at=along(d, q) @ turn('Y', (i % 2) * math.pi / 2) @ turn('X', math.pi / 2) @ Matrix.Diagonal((.8, 1, 1.45, 1)))
                tube(p, [(s * .55, y0 + .05, .45), (s * .55, ax + .18, .45)], .014, 'steel', 8)
                p.torus(.07, .009, 0, 'tag', 20, 6, move(s * .55, ax + .18, .45))
                p.box((s * .55, ax + .18, .45), (.14, .008, .012), 'tag', 0)
            p.lathe([(.05, .07), (.16, .075, .01), (.20, .06), (.20, .04), (.08, .035), (.08, 0)], 'gloss', p.seg(20), (False, True), move(s * .27, y0, -.58))
        p.box((0, y0 + .28, .12), (.26, .46, .44), 'gloss', .04)
        p.lathe([(0, .11), (.02, .125, .004), (.30, .125, .004), (.33, .09), (.33, 0)], 'anodBlack', p.seg(28), (True, True), move(0, y0 + .24, .33) @ turn('X', math.pi / 2))
        p.box((0, y0 + .62, .1), (.18, .36, .12), 'gloss', .02)
    return p


def deck_crane(ident='deckCrane', level=0):
    """Knuckle-boom crane folded for sea: pedestal, slewing ring, column, two boom sections with their rams, hook, cradle."""
    p = Hero(ident, (1.0, 2.955, 2.2646), None, level)
    p.settle = True
    y0, z0 = -1.15, 1.1
    with deck(p):
        p.lathe([(0, .5), (.02, .5, .005), (.02, .4), (.06, .36), (.62, .34), (.64, .42, .006), (.70, .42, .006), (.70, 0)], 'gloss', p.seg(48), (False, True), move(0, y0, z0))
        p.bolts(.45, .02, 16, 'galvanised', .016, at=move(0, y0, z0))
        p.bolts(.385, .70, 20, 'steel', .012, at=move(0, y0, z0))

        def beam(a, b, w0, h0, w1, h1, m='yellow'):
            a, b = V(a), V(b)
            f = frame_between(a, b - a, (1, 0, 0))  # its Z lies across the deck
            L = (b - a).length
            rings = [[f @ V((x, L * t, z)) for x, z in rounded_rect(h, w, min(w, h) * .18, 2 if p.fine else 1)] for t, w, h in ((0, w0, h0), (1, w1, h1))]
            p.loft(rings, m)
        elbow, tip = V((0, y0 + 2.0, z0 + .05)), V((0, y0 + 1.86, z0 - 2.35))
        beam((0, y0 + .68, z0), (0, y0 + 2.12, z0 + .05), .34, .36, .26, .3)
        beam((0, y0 + 2.02, z0 + .18), tip + V((0, 0, -.1)), .24, .28, .2, .2)
        beam((0, y0 + 1.68, z0 - 2.35), (0, y0 + 1.44, z0 - .45), .16, .18, .13, .14)
        beam((0, y0 + 1.92, z0 - 2.32), (0, y0 + 1.62, z0 - 2.36), .12, .16, .12, .16, 'gloss')
        for q, r, w in ((elbow, .11, .42), (tip, .09, .36), (V((0, y0 + 1.68, z0 - 2.35)), .07, .3), (V((0, y0 + 1.45, z0 - .48)), .06, .24)):
            p.cyl(tuple(q), r, w, 'steel', p.seg(24), .006, 'X')
        for s in (-1, 1):
            a, b = V((s * .19, y0 + .95, z0 - .15)), V((s * .15, y0 + 1.92, z0 - .75))
            tube(p, [a, a.lerp(b, .62)], .055, 'gloss', 18)
            tube(p, [a.lerp(b, .55), b], .032, 'chrome', 14)
            for q in (a, b):
                p.cyl(tuple(q), .06, .12, 'steel', p.seg(16), .004, 'X')
        a, b = V((0, y0 + 2.215, z0 - .9)), V((0, y0 + 2.10, z0 - 2.0))
        tube(p, [a, a.lerp(b, .6)], .05, 'gloss', 16)
        tube(p, [a.lerp(b, .55), b], .028, 'chrome', 12)
        for q in (a, b):
            p.box((q.x, q.y - .05, q.z), (.1, .16, .12), 'steel', .01)
        h = V((0, y0 + 1.42, z0 - .48))
        tube(p, [h, h + V((0, -.34, 0))], .008, 'steel', 6, 0, True)
        p.box(tuple(h + V((0, -.42, 0))), (.09, .18, .16), 'yellow', .02)
        p.torus(.06, .016, 0, 'steel', p.seg(24), 8, move(*(h + V((0, -.56, 0)))) @ turn('Z', math.pi / 2))
        p.box((.26, y0 + 1.0, z0), (.2, .3, .3), 'graphite', .02)
        if p.fine:
            for i in range(4):
                e = (.33, y0 + 1.27, z0 - .1 + i * .06)
                tube(p, [(.31, y0 + 1.12, e[2]), e], .006, 'steel', 6)
                p.sphere(e, (.013,) * 3, 'rubber', 10, 6)
            for x in (-.05, 0, .05):
                p.harness([(x, y0 + 1.0, z0 + .16), (x, y0 + 1.7, z0 + .24), (x, y0 + 2.20, z0 + .1), (x, y0 + 2.17, z0 - .5), (x, y0 + 2.02, z0 - 1.9)], .012, 'cable', .16, ends=('outlet', 'outlet'), clamps=.45, stand=(0, -1, 0))
        for s in (-1, 1):
            tube(p, [(s * .34, y0 + .01, z0 - 2.1), (s * .1, y0 + 1.52, z0 - 2.1)], .035, 'gloss', 12)
        p.box((0, y0 + 1.55, z0 - 2.1), (.32, .1, .14), 'rubber', .02)
        p.box((0, y0 + .008, z0 - 2.1), (.9, .016, .4), 'gloss', .004)
    return p


def rescue_boat(ident='rescueBoat', level=0):
    """Rigid inflatable 3.9 m long in its cradle under a single-arm davit: tubes, console, outboard, strops."""
    p = Hero(ident, (2.0, 4.0205, 2.399), None, level)
    p.settle = True
    y0 = -1.2
    bx = .125
    yb = y0 + .82
    with deck(p):
        n = 16 if p.fine else 8
        half = [(.62, 1.95, .05), (.64, 1.72, .19), (.655, 1.2, .215), (.655, .2, .215), (.61, -.7, .21), (.44, -1.38, .2), (.2, -1.74, .19), (0, -1.84, .185)]
        side = half + [(-x, z, r) for x, z, r in half[:-1][::-1]]
        lift = lambda z: .12 * max(0, (-z - .6) / 1.3) ** 1.5
        pts = [V((x + bx, yb + lift(z), z)) for x, z, _ in side]
        dense = fair([[(q.x, q.y, q.z), (r, 0, 0)] for q, (_, _, r) in zip(pts, side)], .14 if p.fine else .42)
        p.taper([V(q[0]) for q in dense], [q[1][0] + (0 if p.fine else .013 if q[0][2] < -1.6 else .005) for q in dense], 'tubeOrange', n)
        for i in range(4, len(dense) - 4, 5) if p.fine else ():
            q, d, r = V(dense[i][0]), V(dense[i + 1][0]) - V(dense[i - 1][0]), dense[i][1][0]
            if q.z < -1.6:
                continue
            p.lathe([(-.03, r - .002), (-.03, r + .005), (.03, r + .005), (.03, r - .002)], 'graphite', 16, (False, False), along(d, q))
        hull = []
        for z, w, k in ((1.6, .5, .42), (.4, .52, .44), (-.6, .46, .4), (-1.2, .28, .26), (-1.62, .06, .08)):
            y = yb + lift(z)
            hull.append([V((bx + x, yy, z)) for x, yy in ((w, y), (w * .8, y - k * .45), (0, y - k), (-w * .8, y - k * .45), (-w, y), (0, y + .02))])
        p.loft(hull, 'white')
        slab(p, [(bx + x, z) for x, z in ((-.5, 1.55), (-.5, -.6), (-.25, -1.2), (.25, -1.2), (.5, -.6), (.5, 1.55))], yb - .03, yb + .02, 'deckGrey')
        # Console: leaning front, a dark dash with its screen, windscreen in a rail, the wheel; the helmsman's bench with a back rail.
        prof = [(-.42, 0), (.06, 0), (.10, .52), (-.02, .66), (-.26, .70), (-.42, .3)]
        p.loft([[V((bx + x * (1 - .06 * abs(k)), yb + .02 + h, z)) for z, h in prof] for k, x in ((-1, -.27), (1, .27))], 'white')
        f = move(bx, yb + .615, .045) @ turn('X', .86)
        p.box((0, 0, 0), (.46, .02, .17), 'anodBlack', .004, f)
        display(p, f @ move(.09, .012, 0) @ turn('X', -math.pi / 2), .19, .12, 'map')
        for x in (-.16, -.07) if p.fine else ():
            p.lathe([(0, .034), (.016, .034, .002), (.017, 0)], 'steel', 16, (False, True), f @ move(x, .008, 0))
        lean_ = move(bx, yb + .68, -.24) @ turn('X', .3)
        p.prism([(-.25, 0), (.25, 0), (.2, .3), (-.2, .3)], .012, 'glass', lean_)
        tube(p, [lean_ @ V(q) for q in ((-.26, -.02, 0), (-.21, .31, 0), (.21, .31, 0), (.26, -.02, 0))], .011, 'steel', 8 if p.fine else 5, .04)
        f = move(bx - .02, yb + .56, .17) @ turn('X', 1.0)
        p.torus(.14, .012, 0, 'rubber', p.seg(28), 8, f)
        p.lathe([(-.12, .02), (.005, .024), (.012, 0)], 'steel', 12, (False, True), f)
        for a in angles(3, .5) if p.fine else ():
            tube(p, [f @ V((0, 0, 0)), f @ round_at(a, .14)], .008, 'steel', 6)
        p.box((bx, yb + .2, .72), (.44, .38, .6), 'white', .03)
        p.box((bx, yb + .43, .72), (.46, .1, .62), 'rubber', .035)
        if p.fine:
            tube(p, [(bx - .21, yb + .3, 1.0), (bx - .21, yb + .72, 1.06), (bx + .21, yb + .72, 1.06), (bx + .21, yb + .3, 1.0)], .014, 'steel', 8, .06)
            for s in (-1, 1):
                p.box((bx + s * .225, yb + .22, .72), (.012, .05, .2), 'anodBlack', .003)
        p.box((bx, yb + .42, 1.78), (.3, .42, .42), 'graphite', .08)
        p.box((bx, yb - .05, 1.74), (.09, .66, .2), 'graphite', .03)
        p.lathe([(-.16, .02), (-.12, .055), (.12, .055), (.16, .02)], 'graphite', p.seg(16), (True, True), move(bx, yb - .34, 1.76) @ turn('X', math.pi / 2))
        if p.fine:
            # The grab line: from patch to patch round the whole boat, slack between them.
            def on(i, lift_, off):
                q, r_ = V(dense[i][0]), dense[i][1][0]
                d = (V(dense[i + 1][0]) - V(dense[i - 1][0])).normalized()
                o = d.cross(V((0, 1, 0))).normalized()
                if o.dot(q - V((bx, q.y, .4))) < 0:
                    o = -o
                n_ = (o + V((0, lift_, 0))).normalized()
                return q + n_ * (r_ + off), n_
            stops = list(range(6, len(dense) - 6, 5))
            for i in stops:
                q, n_ = on(i, .8, .002)
                p.box((0, 0, 0), (.07, .012, .07), 'graphite', .004, along(n_, q))
            for i in stops[:-1]:
                tube(p, [on(i + k, h, .013)[0] for k, h in enumerate((.8, .52, .38, .38, .52, .8))], .008, 'white', 6, .04)
        for z in (1.1, -.6):
            p.box((bx, y0 + .03, z), (1.5, .06, .12), 'gloss', .01)
            for s in (-1, 1):
                tube(p, [(bx + s * .62, y0 + .05, z), (bx + s * .36, yb - .28, z)], .035, 'gloss', 10)
                p.box((0, 0, 0), (.34, .05, .14), 'rubber', .01, move(bx + s * .32, yb - .27, z) @ turn('Z', s * .55))
        # Davit on the port side: column, arm over the boat, winch, fall and strops.
        cx = -.83
        p.lathe([(0, .17), (.02, .17, .004), (.02, .12), (.08, .1), (1.7, .09)], 'gloss', p.seg(28), (False, False), move(cx, y0, .25))
        p.bolts(.145, .02, 8, 'galvanised', .011, at=move(cx, y0, .25))
        arm = smooth([V((cx, y0 + 1.65, .25)), V((cx + .02, y0 + 2.2, .25)), V((cx + .3, y0 + 2.32, .25)), V((.32, y0 + 2.32, .25))], .3)
        p.taper(arm, [.09 - .012 * i / (len(arm) - 1) for i in range(len(arm))], 'gloss', 18 if p.fine else 8)
        p.box((cx, y0 + .95, .42), (.24, .3, .26), 'graphite', .03)
        p.lathe([(-.1, .09), (.1, .09)], 'steel', p.seg(20), (True, True), move(cx, y0 + 1.0, .6) @ turn('Z', math.pi / 2))
        hook = V((.2, yb + 1.0, .25))
        tube(p, [(.2, y0 + 2.26, .25), hook], .008, 'steel', 6)
        for x, z in ((-.45, 1.2), (.71, 1.2), (-.3, -.9), (.56, -.9)):
            tube(p, [hook, (x, yb + .15, z)], .009, 'white', 6)
    return p


BUILDERS = {'bowResearch': bow_research, 'bowSonar': bow_sonar, 'sailLarge': sail_large, 'screwLarge': screw_large, 'screwShrouded': screw_shrouded,
            'rudderSpade': rudder_spade, 'sternPlane': stern_plane, 'sternSub': stern_sub, 'wheelhouse': wheelhouse, 'shipMast': ship_mast, 'funnel': funnel, 'railing': railing,
            'anchorPocket': anchor_pocket, 'windlass': windlass, 'deckCrane': deck_crane, 'rescueBoat': rescue_boat}
build_all(BUILDERS)
