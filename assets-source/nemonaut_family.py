"""Parametric builders shared by generate_parts.py (the 1.25 m parts) and generate_rocket_family.py (the
0.625 m and 2.5 m ones), so the three diameters are one design: the same flange with its bolt circle, the
same stringered skirts, the same raceway and band, the same engine layout.

Family rules (keep them when adding parts)
  * A stack joint is a machined titanium flange of the full nominal diameter with hex heads on its shoulder;
    the skin behind it is 4.5 % smaller, and nothing but flanges reaches the nominal radius, so stacked
    parts mate flange to flange and read as bolted sections.
  * Detail sizes grow with the square root of the diameter (a 2.5 m tank has more stringers, not fat ones).
  * White skin, graphite systems, titanium joints, one vermilion band per part, gold foil only on hot or
    delicate hardware.
"""
import math
from nemonaut_kit import *

M = family_materials()
white, dark, silver, orange = M['white'], M['dark'], M['silver'], M['orange']
blue, black, gold, cell = M['blue'], M['black'], M['gold'], M['cell']


def detail(diameter):
    """Detail scale of a body of this diameter: 1 at 1.25 m, growing with its square root."""
    return math.sqrt(diameter / 1.25)


def bolt_count(diameter):
    return 12 if diameter < .9 else 16 if diameter < 1.9 else 24


def skin_radius(diameter):
    return diameter / 2 * .955


def stack_flanges(part, diameter, height, m=silver, top=True, bottom=True, node=None):
    """The family's flange at both ends of a stackable body of this diameter and height."""
    d, n = detail(diameter), segments(diameter)
    for sign, wanted in [(1, top), (-1, bottom)]:
        if wanted:
            part.flange(sign * height / 2, diameter / 2, m, .035 * d, sign, n, skin_radius(diameter),
                        bolt_count(diameter), dark, node)
    return .035 * d * 1.5  # where the skin may begin, measured from the end


def stringer_skirt(part, radius, y0, y1, count, d, m=white, outer=None):
    """Band of stringers standing on a skin of the given radius between two heights."""
    height = (outer or radius / .955) * .992 - radius
    for a in angles(count, math.pi / count):
        part.strip([(radius * math.cos(a), y0, radius * math.sin(a)), (radius * math.cos(a), y1, radius * math.sin(a))],
                   .02 * d, height, m, [(math.cos(a), 0, math.sin(a))] * 2, taper=False)


def raceway(part, radius, y0, y1, theta, d, m=dark, width=.075, height=None):
    """Cable raceway: a chamfered duct lying on the skin along the body, with sloped ends and hold-downs."""
    height = height or (radius / .955 * .985 - radius)
    c, s = math.cos(theta), math.sin(theta)
    count = max(2, round((y1 - y0) / (.45 * d)))
    ys = [y0 + (y1 - y0) * i / count for i in range(count + 1)]
    part.strip([(radius * c, y, radius * s) for y in ys], width * d, height, m, [(c, 0, s)] * len(ys), sink=-.3 * height)
    for y in ys[1:-1]:
        part.box((0, 0, height * .5), (width * d * 1.5, .028 * d, height * 1.12), silver, .004, at=polar(theta, radius, y))


def feedline(part, radius, y0, y1, theta, d, m=silver, bore=.02):
    """External propellant line lying half sunk in the skin (nothing may pass the flange radius), turned
    into it at both ends, with clamps."""
    r = bore * d
    out = radius / .955 * .99 - r
    c, s = math.cos(theta), math.sin(theta)
    part.pipe([((radius - r) * c, y0, (radius - r) * s), (out * c, y0 + 2.5 * r, out * s),
               (out * c, y1 - 2.5 * r, out * s), ((radius - r) * c, y1, (radius - r) * s)], r, m, 8, bend=1.6 * r,
              cap=(False, False))
    count = max(2, round((y1 - y0) / (.5 * d)))
    for i in range(1, count):
        y = y0 + (y1 - y0) * i / count
        part.box((0, 0, (out - radius) / 2), (r * 3.4, .03 * d, out - radius + r * .7), dark, .005 * d, at=polar(theta, radius, y))


def service_ports(part, surface, theta, y, d, spacing=.2):
    """Pair of fill-and-drain couplings: titanium collars around dark quick-disconnect sockets."""
    for offset in (-spacing / 2, spacing / 2):
        point, normal, su, _ = surface_frame(surface, theta + offset * d / max(1e-6, surface_frame(surface, theta, y)[2]), y)
        frame = along(normal, point)
        part.lathe([(-.004, .05 * d), (.012 * d, .05 * d, .004), (.012 * d, .034 * d), (.004 * d, .034 * d),
                    (.004 * d, 0)], silver, 12, (False, False), at=frame)
        part.lathe([(.004 * d, .033 * d), (.016 * d, .026 * d), (.016 * d, 0)], dark, 12, (False, False), at=frame)


# ---------------------------------------------------------------- tanks
def build_tank(ident, diameter, height, bands=1):
    """Propellant tank: flanged, stringered skirts at both ends, a smooth barrel with weld lands, a raceway,
    a feedline, an access panel with vents and a pair of service couplings, one vermilion band."""
    p = Part(ident, (diameter, height, diameter))
    d, n, R, rs = detail(diameter), segments(diameter), diameter / 2, skin_radius(diameter)
    neck = stack_flanges(p, diameter, height)
    y0, y1 = -height / 2 + neck, height / 2 - neck
    skirt = min(.11 * height, .22 * d)
    frame = .028 * d  # ring frame closing each skirt
    lift = (R * .99 - rs)
    land = .011 * d
    # Skin, bottom-up: skirt, ring frame, barrel with weld lands, the band's seat, ring frame, skirt.
    profile = [(y0, rs), (y0 + skirt, rs), (y0 + skirt, rs + lift, .006 * d), (y0 + skirt + frame, rs + lift, .006 * d),
               (y0 + skirt + frame, rs)]
    barrel0, barrel1 = y0 + skirt + frame, y1 - skirt - frame
    lands = max(1, round((barrel1 - barrel0) / (.75 * d)) - 1)
    for i in range(1, lands + 1):
        y = barrel0 + (barrel1 - barrel0) * i / (lands + 1)
        profile += [(y - .03 * d, rs), (y - .024 * d, rs + land), (y + .024 * d, rs + land), (y + .03 * d, rs)]
    band0, band1 = barrel1 - .13 * d, barrel1 - .035 * d
    profile += [(band0, rs)]
    p.lathe(profile, white, n, (False, False))
    p.lathe([(band0, rs), (band0 + .005 * d, rs + land), (band1 - .005 * d, rs + land), (band1, rs)], orange, n, (False, False))
    p.lathe([(band1, rs), (barrel1, rs), (barrel1, rs + lift, .006 * d), (y1 - skirt, rs + lift, .006 * d),
             (y1 - skirt, rs), (y1, rs)], white, n, (False, False))
    stringers = n // 2
    stringer_skirt(p, rs, y0, y0 + skirt, stringers, d)
    stringer_skirt(p, rs, y1 - skirt, y1, stringers, d)
    # Systems: raceway to the right of the service side, feedline opposite it.
    raceway(p, rs, barrel0 + .01, barrel1 - .01, math.radians(90 - 38), d)
    feedline(p, rs, barrel0 + .03 * d, barrel1 - .03 * d, math.radians(-90), d)
    if diameter > 1.9:
        feedline(p, rs, barrel0 + .03 * d, barrel1 - .03 * d, math.radians(-90 + 14), d, dark, .018)
    skin = Rev([(-height, rs), (height, rs)])
    front = math.pi / 2
    yp = barrel0 + (band0 - barrel0) * .62
    p.pad(skin, front, yp, .3 * d, .36 * d, dark, lift=.012 * d, corner=.03 * d)
    slat_skin = Rev([(-height, rs + .012 * d), (height, rs + .012 * d)])
    for i in range(4):
        y = yp + (i - 1.5) * .06 * d
        points, normals = [], []
        for a in (-.1, 0, .1):
            point, normal, _, _ = surface_frame(slat_skin, front + a * d / rs, y)
            points.append(point)
            normals.append(normal)
        p.strip(points, .022 * d, .007 * d, silver, normals, taper=False)
    service_ports(p, skin, front, barrel0 + (band0 - barrel0) * .2, d)
    return p


# ---------------------------------------------------------------- decouplers and adapters
def build_decoupler(ident, diameter, height):
    """Separation ring: two flanges clamped by a segmented band with spring pushers, open in the middle."""
    p = Part(ident, (diameter, height, diameter))
    d, n, R = detail(diameter), segments(diameter), diameter / 2
    fh = min(.035 * d, height * .22)
    inner = R * .86
    for sign in (1, -1):
        p.flange(sign * height / 2, R, silver, fh, sign, n, hollow=inner)
    web = height / 2 - fh * 1.2
    rc = R * .94
    # Web between the flanges and the clamp band standing proud of it.
    p.lathe([(-web, inner), (-web, rc), (web, rc), (web, inner), (-web, inner)], dark, n)
    band = web * .62
    p.lathe([(-band, rc), (-band * .7, R * .985), (band * .7, R * .985), (band, rc)], orange, n, (False, False))
    count = 6 if diameter < .9 else 8 if diameter < 1.9 else 12
    for a in angles(count, math.pi / count):
        # Pusher housing bridging the band, its bolt head on the outside.
        p.box((0, 0, 0), (.09 * d, web * 1.9, R - rc), dark, .006 * d, at=polar(a, (R + rc) / 2 - .001, 0))
        p.cyl((0, 0, 0), .016 * d, .012 * d, silver, 6, 0, 'Z', at=polar(a, R - .0075 * d, 0), flat=True)
    return p


def build_adapter(ident, top, bottom, height):
    """Conical interstage between two diameters: flanges, a stiffened cone, an access door, the band."""
    p = Part(ident, (bottom, height, bottom))
    d, n = detail(bottom), segments(bottom)
    dt = detail(top)
    p.flange(height / 2, top / 2, silver, .035 * dt, 1, n, skin_radius(top), bolt_count(top), dark)
    p.flange(-height / 2, bottom / 2, silver, .035 * d, -1, n, skin_radius(bottom), bolt_count(bottom), dark)
    y0, y1 = -height / 2 + .035 * d * 1.5, height / 2 - .035 * dt * 1.5
    r0, r1 = skin_radius(bottom), skin_radius(top)
    ya, yb = y0 + .09 * height, y1 - .07 * height  # the cone runs between two short cylinders
    yband = yb - .16 * (yb - ya)
    rband = r0 + (r1 - r0) * (yband - ya) / (yb - ya)
    p.lathe([(y0, r0), (ya, r0, .02 * d), (yband, rband)], white, n, (False, False))
    p.lathe([(yband, rband), (yb, r1)], orange, n, (False, False))
    p.lathe([(yb, r1), (y1, r1)], white, n, (False, False))
    count = n // 4
    out = Vector((yb - ya, r0 - r1)).normalized()  # (radial, axial) components of the cone's normal
    for a in angles(count, math.pi / count):
        c, s = math.cos(a), math.sin(a)
        normal = (out.x * c, out.y, out.x * s)
        f0, f1 = .04, .8
        ra, rb = r0 + (r1 - r0) * f0, r0 + (r1 - r0) * f1
        p.strip([(ra * c, ya + (yb - ya) * f0, ra * s), (rb * c, ya + (yb - ya) * f1, rb * s)], .022 * d, .016 * d,
                white, [normal] * 2)
    cone = Rev([(y0, r0), (ya, r0), (yb, r1), (y1, r1)])
    p.pad(cone, math.pi / 2, ya + (yb - ya) * .4, .26 * d, min(.3 * d, (yb - ya) * .5), dark, lift=.02 * d,
          corner=.04 * d)
    return p


# ---------------------------------------------------------------- rocket engines
def bell_contour(yt, rt, y0, re, steps=10, entry=33, exit=9):
    """Outer contour of a thrust-optimised bell from the throat (yt, rt) down to the exit (y0, re): a
    parabola leaving the throat at `entry` degrees and reaching the exit at `exit` degrees."""
    L = yt - y0
    te, tx = math.tan(math.radians(entry)), math.tan(math.radians(exit))
    a = (re - rt - tx * L) / (te - tx)
    a = min(max(a, .15 * L), .85 * L)
    control = Vector((yt - a, rt + te * a))
    p0, p2 = Vector((yt, rt)), Vector((y0, re))
    return [tuple(p0 * (1 - s) ** 2 + control * 2 * s * (1 - s) + p2 * s ** 2) for s in (i / steps for i in range(steps + 1))]


def build_engine(ident, diameter, height, exit_ratio, vacuum, pivot):
    """Gimballed liquid engine. EngineMount (fixed): flange, thrust dome and struts, gimbal bearing, two
    turbopumps with their ducts. GimbalNozzle (turns about `pivot`, the throat): chamber, bell with real
    wall thickness and stiffening hoops, coolant manifold and downcomers. A vacuum engine carries a dark
    radiative extension below the manifold. The bell's exit lies at the bottom of the part's box."""
    p = Part(ident, (diameter, height, diameter), 'EngineMount')
    d, n, R, H = detail(diameter), segments(diameter), diameter / 2, height
    N = 'GimbalNozzle'
    if vacuum and diameter > 1.9:
        n = 56  # keeps the largest engine under 12k triangles
    top = H / 2
    fh = .035 * d
    # ---- fixed side
    # Open thrust ring: the mating face is the flange; inside it a spider of struts carries the gimbal bearing.
    p.flange(top, R, silver, fh, 1, n, R * .93, bolt_count(diameter), dark, hollow=R * .8)
    y_dome = top - fh * 1.5
    p.lathe([(y_dome - fh, R * .8), (y_dome - fh, R * .9, .3 * fh), (y_dome + .002, R * .93)], dark, n, (False, False))
    p.lathe([(y_dome + .002, R * .8), (y_dome - fh, R * .8)], dark, n, (False, False))
    rt = R * (.2 if not vacuum else .17)
    rc = rt * 1.85  # chamber radius
    y_inj = pivot + .16 * H  # top of the chamber
    bearing = rc * .62
    y_hub = top - fh * .6
    p.sphere((0, y_inj + bearing * .35, 0), (bearing, bearing, bearing), silver, 12, 6)
    p.lathe([(y_inj + bearing * .9, bearing * .62), (y_hub - .03 * H, bearing * .62, .01 * d), (y_hub - .012 * H, bearing * 1.5, .006 * d),
             (y_hub, bearing * 1.5, .006 * d), (y_hub, 0)], dark, 12, (False, False))
    for a in angles(6, math.pi / 6):
        c, s = math.cos(a), math.sin(a)
        p.tube((R * .84 * c, y_dome - fh * .5, R * .84 * s), (bearing * 1.2 * c, y_hub - .008 * H, bearing * 1.2 * s),
               .03 * d, dark, 6, cap=(False, False))
        p.tube((R * .84 * c, y_dome - fh * .5, R * .84 * s), (bearing * .5 * c, y_inj + bearing * 1.1, bearing * .5 * s),
               .016 * d, silver, 6, cap=(False, False))
    for sign in (-1, 1):
        x = sign * R * .64
        yp = pivot + .125 * H
        w = R * .15
        # Turbopump: turbine, volute and inducer on one shaft, parallel to the engine axis.
        p.lathe([(-.105 * H, 0), (-.105 * H, w * .62, .01 * d), (-.058 * H, w * .62), (-.05 * H, w * 1.12, .008 * d),
                 (-.008 * H, w * 1.12, .008 * d), (.0 * H, w * .72), (.035 * H, w * .72), (.042 * H, w * .95, .006 * d),
                 (.075 * H, w * .95, .012 * d), (.088 * H, w * .5), (.11 * H, w * .5)], silver, 14, (False, False),
                at=move(x, yp, 0))
        p.torus(w * 1.05, w * .3, -.029 * H, gold, 14, 6, at=move(x, yp, 0))
        # Discharge duct to the injector, inlet duct from the tank above.
        p.pipe([(x, yp - .029 * H, sign * w * 1.05), (x, yp - .029 * H, sign * w * 2.1), (x * .5, y_inj + .035 * H, sign * w * 1.7),
                (x * .12, y_inj + .012 * H, sign * rc * .3)], w * .3, orange, 8, bend=w * .7, cap=(False, False))
        p.pipe([(x, yp + .1 * H, 0), (x, top - .004, 0)], w * .42, silver, 8, cap=(False, True))
        p.cyl((x, top - .012 * H, 0), w * .6, .016 * H, silver, 12, .004 * d)
    # ---- moving side
    y0 = -H / 2
    wall = .011 * d
    outer = bell_contour(pivot, rt + wall, y0, R * exit_ratio, (12 if vacuum else 9) if diameter < 1.9 else (6 if vacuum else 7))
    inner = [(y, max(rt, r - wall)) for y, r in outer]
    L = pivot - y0
    hoops = [.3, .52, .74] if not vacuum else [.2, .34]
    split = .46  # vacuum: where the radiative extension begins
    hoop_h, hoop_w = .012 * d, .012 * L

    def with_hoops(contour, fractions):
        """The contour with hat-section stiffeners standing on it at the given fractions of its length."""
        out = []
        for (ya, ra), (yb, rb) in zip(contour, contour[1:]):
            out.append((ya, ra))
            for f in fractions:
                y = pivot - f * L
                if ya > y >= yb:
                    r = ra + (rb - ra) * (ya - y) / (ya - yb)
                    slope = (rb - ra) / (ya - yb)
                    out += [(y + hoop_w, r - slope * hoop_w), (y + hoop_w * .7, r - slope * hoop_w * .7 + hoop_h),
                            (y - hoop_w * .7, r + slope * hoop_w * .7 + hoop_h), (y - hoop_w, r + slope * hoop_w)]
        out.append(contour[-1])
        return sorted(set(out), key=lambda q: -q[0])

    def cut(contour, ya, yb):
        """The part of a contour between two heights (ya above yb), ends interpolated."""
        def at_(y):
            for (y1_, r1_), (y2_, r2_) in zip(contour, contour[1:]):
                if y1_ >= y >= y2_:
                    return (y, r1_ + (r2_ - r1_) * (y1_ - y) / max(1e-9, y1_ - y2_))
            return contour[-1]
        return [at_(ya)] + [q for q in contour if ya > q[0] > yb] + [at_(yb)]

    y_split = pivot - split * L if vacuum else y0
    upper_out = with_hoops(cut(outer, pivot, y_split), hoops)
    upper_in = cut(inner, pivot, y_split)
    # Chamber and bell as one solid of revolution: injector dome, chamber wall, throat, bell, lip, and back
    # up the inside to the injector face.
    chamber = [(y_inj + rc * .18, 0), (y_inj + rc * .18, rc * .7, rc * .2), (y_inj, rc + wall, .01 * d),
               (pivot + .065 * H, rc + wall), (pivot + .02 * H, rt + wall * 1.6)]
    inside = [(pivot + .02 * H, rt), (pivot + .065 * H, rc), (y_inj - .02 * H, rc), (y_inj - .02 * H, 0)]
    p.lathe(chamber + upper_out, silver, n, (False, False), node=N, flip=True)
    # Inside: faceted, so the channel wall reads as ribbed; a dark injector face closes the chamber.
    p.lathe([upper_out[-1]] + list(reversed(upper_in)) + inside[:-1], silver, n, (False, False), node=N, flat=True, flip=True)
    p.lathe([(y_inj - .02 * H, 0), (y_inj - .02 * H, rc * .55), (y_inj - .028 * H, rc * .6), (y_inj - .02 * H, rc * .66), (y_inj - .02 * H, rc)],
            dark, n // 2, (False, False), node=N)
    if vacuum:
        lower_out = with_hoops(cut(outer, y_split, y0), [.62, .8])
        lower_in = cut(inner, y_split, y0)
        loop = lower_out + list(reversed(lower_in))
        p.lathe(loop + [loop[0]], dark, n, node=N)
        ys, rs_ = lower_out[0]
        p.lathe([(ys + .014 * L, rs_ - .004), (ys + .014 * L, rs_ + .016 * d, .005 * d), (ys - .014 * L, rs_ + .022 * d, .005 * d),
                 (ys - .014 * L, rs_ + .002)], gold, n, (False, False), node=N, flip=True)
    # Injector manifold, throat clamp, coolant manifold with its downcomers.
    p.torus(rc + wall + .012 * d, .022 * d, y_inj - .035 * H, gold, n // 2, 6, node=N)
    p.lathe([(pivot + .012 * H, rt + wall * 1.4), (pivot + .012 * H, rt + wall + .02 * d, .006 * d),
             (pivot - .012 * H, rt + wall + .02 * d, .006 * d), (pivot - .012 * H, rt + wall * 1.4)], gold, n // 2,
            (False, False), node=N, flip=True)
    fm = hoops[-1] + (.1 if not vacuum else .07)
    ym = pivot - fm * L
    rm = next(ra + (rb - ra) * (ya - ym) / (ya - yb) for (ya, ra), (yb, rb) in zip(outer, outer[1:]) if ya >= ym >= yb)
    tube_r = .02 * d
    p.torus(rm + tube_r * 1.05, tube_r, ym, silver if not vacuum else gold, n if diameter < 1.9 else 48, 6, node=N)
    for a in (math.radians(45), math.radians(225)):
        c, s = math.cos(a), math.sin(a)
        run = [(rc + wall + .012 * d, y_inj - .035 * H)] + [(r + tube_r * .9, y) for y, r in outer if pivot - .02 * L > y > ym] + [
            (rm + tube_r * 1.05, ym)]
        p.pipe([(r * c, y, r * s) for r, y in run], tube_r * .62, silver, 6, cap=(False, False), node=N)
    return p


# ---------------------------------------------------------------- lifting surfaces
def wing_like(ident, size, stations, section_count=9, te=.08, metal_nose=True, stripe=None, round_tip=True):
    """Lofted lifting surface. stations = [(x, leading edge y, chord, thickness)] from root to tip; the tip
    is rounded off unless another section is to mate with it. `stripe` = (x0, x1) paints a vermilion band
    over that span."""
    p = Part(ident, size)
    section = aerofoil(section_count, te)
    xs = sorted(set([s[0] for s in stations] + list(stripe or ())))

    def at_(x):
        for a, b in zip(stations, stations[1:]):
            if x <= b[0] + 1e-9:
                t = (x - a[0]) / (b[0] - a[0])
                return [a[k] + (b[k] - a[k]) * t for k in range(1, 4)]
        return stations[-1][1:]

    rings, bands = [], []
    for x in xs:
        lead, chord, thick = at_(x)
        rings.append([(x, lead - c * chord, z * thick) for c, z in section])
        bands.append(stripe and stripe[0] - 1e-9 <= x < stripe[1] - 1e-9)
    if round_tip:
        # Rounded tip: two more sections, thinner and shorter.
        x, (lead, chord, thick) = xs[-1], at_(xs[-1])
        span = xs[-1] - xs[0]
        rings[-1] = [(x - .02 * span, y, z) for _, y, z in rings[-1]]
        rings.append([(x - .006 * span, lead - .012 * chord - c * chord * .976, z * thick * .72) for c, z in section])
        rings.append([(x, lead - .04 * chord - c * chord * .92, z * thick * .3) for c, z in section])
        bands += [False, False]
    count = len(section)
    nose = count // 2 - 1  # quad index at the leading edge (the section runs trailing edge, nose, trailing edge)

    def mats(j, i):
        if round_tip and j >= len(rings) - 3:
            return silver  # tip cap
        if bands[j] and abs(i - nose - .5) > 1.6 and i != count - 1:
            return orange
        return silver if metal_nose and abs(i - nose - .5) < 1.1 else white
    p.loft(rings, white, mats=mats)
    return p


def control_surface(ident, span, chord, thick, movable):
    """Tailplane or control surface: span along X, chord along Y (leading edge and hinge line at +Y)."""
    p = Part(ident, (span, chord, thick))
    if not movable:
        # Fixed surface: the front of an aerofoil, cut off blunt where the control surface nests.
        section = [(c * .78, z) for c, z in aerofoil(8, .62)]
    else:
        # Round nose about the hinge line, flat taper to a thin trailing edge.
        r = .5
        arc = [(r * thick / chord * (1 - math.cos(math.radians(q))), r * math.sin(math.radians(q))) for q in (90, 60, 30)]
        section = [(1, .07)] + arc + [(0, 0)] + [(c, -z) for c, z in reversed(arc)] + [(1, -.07)]
        section = [(c, z) for c, z in section]
    width = max(c for c, _ in section)
    hinges = [-.3, 0, .3] if span > 1 else [-.25, .25]
    edges = [-.5, -.494, -.47] + [h + d for h in hinges for d in (-.03, .03)] + [.3, .38, .47, .494, .5]
    xs = sorted(set(round(e, 4) for e in edges))
    rings = []
    for x in xs:
        end = max(0, abs(x) - .47) / .03  # 0..1 over the rounded ends
        shrink, flat = 1 - .5 * end ** 2, 1 - .04 * end ** 2
        rings.append([(x * span, chord / 2 - (c / width * flat + (1 - flat) * .3) * chord, z * thick * shrink * .8) for c, z in section])
    count = len(section)
    nose = count // 2 - 1

    def mats(j, i):
        x = (xs[j] + xs[j + 1]) / 2
        near_nose = abs(i - nose - .5) < (2.1 if movable else 1.1)
        if movable and near_nose and any(abs(x - h) < .03 for h in hinges):
            return dark
        if not movable and near_nose:
            return silver
        return white
    p.loft(rings, white, mats=mats)
    # Canoe fairings over the actuators (or the rib joints of a fixed surface) give the full thickness;
    # a trim tab let into the trailing edge of a movable.
    for h in hinges:
        p.sphere((h * span, chord * (.12 if movable else .0), 0), (.022 * span ** .5, chord * .3, thick / 2), white, 8, 6)
    if movable:
        p.box((-.36 * span, -chord * .36, 0), (.16 * span, chord * .2, thick * .2), silver, .003)
        p.tube((.46 * span, -chord * .42, 0), (.46 * span, -chord * .5, 0), .004, dark, 4)
    return p


# ---------------------------------------------------------------- nose and tail cones
def build_nose(ident, diameter, height, tail=False):
    """Von Karman nose cone on the stack flange of this diameter, metal tip; `tail`: a longer, straighter
    tail cone ending in a small exhaust-free cap instead of a point."""
    p = Part(ident, (diameter, height, diameter))
    d, n, rs = detail(diameter), segments(diameter), skin_radius(diameter)
    neck = stack_flanges(p, diameter, height, top=False)
    y0, tip = -height / 2 + neck, height / 2
    yb = y0 + .09 * d
    steps = 12
    ogive = []
    for i in range(steps + 1):
        t = (i / steps) ** .85
        q = math.acos(1 - 2 * (1 - t))
        r = rs * math.sqrt(max(0, (q - math.sin(2 * q) / 2) / math.pi))
        if tail:
            r = rs * (1 - t) ** .8 * .9 + rs * .1 * (1 - t)
        ogive.append((yb + (tip - yb) * t, r))
    split = steps - 2
    p.lathe([(y0, rs), (y0 + .012 * d, rs)], white, n, (False, False))
    p.lathe([(y0 + .012 * d, rs), (y0 + .017 * d, rs + .004 * d), (yb - .015 * d, rs + .004 * d), (yb - .01 * d, rs)], orange, n, (False, False))
    p.lathe([(yb - .01 * d, rs)] + ogive[:split + 1], white, n, (False, False))
    yt, rt = ogive[split]
    p.lathe([(yt, rt), (yt, rt + .004 * d), (yt + .012 * d, rt + .003 * d)] + ogive[split + 1:-1] + [(tip, .03 * d, .012 * d), (tip, 0)],
            silver, n, (False, False))
    p.pad(Rev(ogive), math.pi / 2, yb + .1 * d, .14 * d, .1 * d, dark, lift=.006 * d, corner=.02 * d)
    return p


# ---------------------------------------------------------------- shells and hulls
def half_shell(p, profile, m, n=24, wall=.03, frames=(), frame_depth=.05, band=None, band_m=None):
    """Half of a body of revolution with real wall thickness, standing on the +X side of the YZ plane
    (the split plane): profile = [(y, outer radius)] bottom-up. `frames`: heights where a ring frame stands
    `frame_depth` proud on the inside (they show once the half is jettisoned). `band` = (y0, y1) paints the
    outside between two heights with band_m."""
    rings = []
    for y, r in profile:
        inner = max(.004, r - wall - (frame_depth if any(abs(y - f) < 1e-6 for f in frames) else 0))
        arc = [(-math.pi / 2 + math.pi * i / n) for i in range(n + 1)]
        rings.append([(r * math.cos(a), y, r * math.sin(a)) for a in arc] +
                     [(inner * math.cos(a), y, inner * math.sin(a)) for a in reversed(arc)])

    def mats(j, i):
        mid = (profile[j][0] + profile[j + 1][0]) / 2
        return band_m if band and i < n and band[0] <= mid <= band[1] else m
    p.loft(rings, m, mats=mats if band else None)


# THE HULL INTERFACE: the midship section every displacement-hull part ends in (hullBow, hullStern), in
# metres, +Z the deck: half beam 2.0, keel at -1.6, chine at -0.88, deck at 1.44 (the pontoon's midship
# section at 4x, i.e. hullLarge's). A joint face is this section, flat, at the part's -Y or +Y end.
HULL_MIDSHIP = (2.0, -1.6, -.88, 1.44)


def hull_ring(y, w, keel, chine, deck):
    """One hull section at station y: V bottom, chine, rounded bilge and gunwale, flat deck."""
    g = min(.07 * w / .5, w * .5)
    side = deck - chine
    half = fillet([(0, keel), (w * .93, chine, .012 * w / .5), (w, chine + side * .28, side * .12), (w, deck - g, g * .5),
                   (w - g, deck, g * .5), (0, deck)], segs=2)[:-1]
    return [(x, y, z) for x, z in half] + [(-x, y, z) for x, z in reversed(half[1:])]


def build_srb(ident, diameter, height, gimbal=False):
    """Solid rocket booster: segmented steel case with joint bands, forward skirt, aft skirt and a fixed
    nozzle; stack flange on top (a nose cone goes there), radial-attach friendly plain barrel. With
    `gimbal` the nozzle is its own GimbalNozzle node and turns about the throat (the catalogue's
    gimbalPivot is [0, -0.35 * height, 0]); the case and skirt stay fixed."""
    p = Part(ident, (diameter, height, diameter))
    d, n, R, rs = detail(diameter), segments(diameter), diameter / 2, skin_radius(diameter)
    neck = stack_flanges(p, diameter, height, bottom=False)
    top = height / 2 - neck
    aft = -height / 2 + .16 * height
    segs = max(2, round((top - aft) / (1.6 * diameter)))
    profile = [(aft, rs)]
    for i in range(1, segs):
        y = aft + (top - aft) * i / segs
        profile += [(y - .05 * d, rs), (y - .04 * d, rs + .016 * d), (y + .04 * d, rs + .016 * d), (y + .05 * d, rs)]
    profile += [(top - .16 * d, rs)]
    p.lathe(profile, white, n, (False, False))
    p.lathe([(top - .16 * d, rs), (top - .15 * d, rs + .004 * d), (top - .04 * d, rs + .004 * d), (top - .03 * d, rs), (top, rs)], orange, n, (False, False))
    # Aft skirt flaring to the nominal radius, nozzle with wall thickness inside it.
    p.lathe([(-height / 2 + .05 * height, R), (-height / 2 + .07 * height, R, .01 * d), (aft, rs)], dark, n, (False, False))
    p.lathe([(-height / 2 + .05 * height, R * .8), (-height / 2 + .05 * height, R)], dark, n, (False, False))
    throat = aft - .01 * height
    bell = [(throat, R * .34), (-height / 2 + .08 * height, R * .5), (-height / 2, R * .78)]
    inner = [(y, r - .012 * d) for y, r in bell]
    p.lathe([(throat, 0)] + [(throat, R * .34)] + bell[1:] + list(reversed(inner)) + [(throat + .01 * height, 0)], silver, n,
            node='GimbalNozzle' if gimbal else None)
    stringer_skirt(p, rs, top - .28 * d, top - .17 * d, n // 2, d)
    return p
