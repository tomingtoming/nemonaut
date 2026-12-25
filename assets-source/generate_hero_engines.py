"""Rocket engines of the hero family. Each is an engine of its own kind, not a scaled copy of another:
  engineSeaSmall    electric pump-fed engine with a printed chamber (Rutherford)
  engineSeaMedium   open gas-generator engine with one turbopump and its turbine exhaust duct (Merlin class)
  engineSeaLarge    staged combustion, a preburner and pump on either side, steerhorns down the bell (RS-25)
  engineSeaXL       one very large turbopump, exhaust collar round the bell, shingled extension (F-1)
  engineVacSmall    pressure-fed storable engine, helium bottles, coated niobium bell (AJ10)
  engineVacMedium   expander engine: two geared pumps on tangential shafts, brazed tube bell, carbon extension (RL10)
  engineVacLarge    hydrogen gas-generator engine, crossover duct, exhaust collar, start bottle (J-2)
  engineVacXL       four chambers round one turbopump, fed through two ring mains (RD-0110)
  engine            pressure-fed service engine: valve pack, throat gimbal, ribbed titanium bell (AJ10-137)
Run with  blender --background --python assets-source/generate_hero_engines.py
NEMONAUT_ONLY=engineSeaMedium,... limits the parts, NEMONAUT_LEVELS=0 the levels.
Nodes: EngineMount (fixed: boot, brackets, the frame that reaches up to the mating plane), EngineSkirt (the skirt of
the full diameter with its base plate; the game leaves it out where the engine stands inside a base skirt),
GimbalNozzle (everything that swings about the catalogue's gimbalPivot), Actuator<i>Body / Actuator<i>Rod (level 0
only, aimed at each other by actuators.ts).
"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from nemonaut_hero import *
from nemonaut_family import bell_contour

reset_scene()
N = 'GimbalNozzle'


def at_height(contour, y):
    """Radius of a top-down contour [(y, r)] at a height."""
    for (y1, r1), (y2, r2) in zip(contour, contour[1:]):
        if y1 >= y >= y2:
            return r1 + (r2 - r1) * (y1 - y) / max(1e-9, y1 - y2)
    return contour[-1][1] if y < contour[-1][0] else contour[0][1]


def cut(contour, ya, yb):
    return [(ya, at_height(contour, ya))] + [q for q in contour if ya > q[0] > yb] + [(yb, at_height(contour, yb))]


# ---------------------------------------------------------------- the fixed side
def thrust_section(p, D, top, skirt, boot, plate_drop=.012, spokes=12, finish='ceramic', bolts=36):
    """What closes the stage above: a short skirt of the full diameter, inside it the base heat shield, set back
    a little, in fastened panels, with a fabric boot in its middle. `boot` = (collar radius, neck radius,
    neck height): the boot runs from the plate's collar down to the engine's neck."""
    R = D / 2
    p.stubs, p.top = [], top
    n = (88 if D > 1.5 else 72) if p.fine else 32
    c = .003
    y1 = top - skirt
    lip = .02 * math.sqrt(D / 1.25)
    skirt_node = p.default
    p.default = 'EngineSkirt'
    p.lathe([(y1, R - .012), (y1 + .004, R - .004), (y1 + .012, R), (top - c, R), (top, R - c)], 'trim', n, (False, False))
    # A bare metal band and the row of flush fasteners at the joint.
    y_plate = y1 + plate_drop
    r_in = R - lip
    p.lathe([(y_plate, r_in), (y1 + .004, r_in), (y1, r_in + .004), (y1, R - .012)], 'aluminium', n, (False, False))
    rc, rn, yn = boot
    # Base plate: dished towards the middle, rings enough to carry the baked shading.
    dish = .03 * D
    rings = [(y_plate + dish * (1 - ((r - rc) / (r_in - rc)) ** 1.6), r) for r in
             ([rc + (r_in - rc) * i / 7 for i in range(8)] if p.fine else [rc, (rc + r_in) / 2, r_in])]
    with p.tone(soot=lambda v: .28 * max(0, 1 - math.hypot(v.x, v.z) / (R * .9))):
        p.lathe(rings, finish, n, (False, False))
    plate = Rev([(-r, y) for y, r in rings])

    def on_plate(a, r):
        y = next((ya + (yb - ya) * (r - ra) / (rb - ra) for (ya, ra), (yb, rb) in zip(rings, rings[1:]) if ra <= r <= rb), y_plate)
        return Vector((r * math.cos(a), y, r * math.sin(a)))
    if p.fine:
        # Panel joints: radial cover strips with fasteners, one ring strip.
        for a in angles(spokes, math.pi / spokes):
            path = [on_plate(a, rc + .03 + (r_in - rc - .034) * i / 4) for i in range(5)]
            p.strip(path, .022, .0035, 'aluminium', [(0, -1, 0)] * 5, taper=False)
            for i in range(1, 5):
                q = path[i - 1].lerp(path[i], .5)
                p.bolt(along((0, -1, 0), q - Vector((0, .003, 0))), .0048)
        for r in (r_in - .012,):
            for a in angles(bolts):
                p.bolt(along((0, -1, 0), on_plate(a, r)), .0055)
    # The mating face, seen only while the part stands alone: a closed bulkhead under a ring of stiffeners.
    if p.fine:
        p.lathe([(top, R - c), (top, R * .93), (top - .018 * D, R * .92), (top - .03 * D, R * .5), (top - .032 * D, 0)], 'interior', n, (False, False))
    else:
        p.lathe([(top, R - c), (top, 0)], 'interior', n, (False, False))
    if p.fine:
        for a in angles(8):
            p.box((0, 0, 0), (.03 * D, .028 * D, R * .84), 'interior', 0, at=move(0, top - .0165 * D, 0) @ turn('Y', a) @ move(0, 0, R * .5))
        p.lathe([(top - .05 * D, 0), (top - .05 * D, .16 * R), (top - .002, .16 * R, .004), (top - .002, 0)], 'aluminium', 32, (False, True))
    def sway(v):
        """0 at the base plate, 1 from the engine's neck down: between them lines, bellows and boot bend."""
        roof = on_plate(0, min(r_in, max(rc, math.hypot(v.x, v.z)))).y - .008
        foot = min(yn, roof - .05)
        t = min(1, max(0, (roof - v.y) / (roof - foot)))
        return t * t * (3 - 2 * t)
    p.flex = (N, sway)
    p.default = skirt_node
    p.stubs.append((on_plate(0, 0.0001) * 0 + Vector((0, on_plate(0, rc).y, 0)), rc - .004))
    # Boot: clamped on the plate's collar and on the engine's neck, three folds.
    yc = on_plate(0, rc).y
    p.lathe([(yc - .016, rc - .012), (yc - .016, rc + .014, .003), (yc + .004, rc + .016)], 'steel', p.seg(64), (False, False))
    if p.fine:
        p.bolts(rc + .003, yc - .016, 24, 'steel', .0065, up=-1)
    if not p.fine:
        zig = []
        last = 4 if p.lean else 6
        for i in range(last + 1):
            s = i / last
            zig.append((yc - .012 + (yn - yc + .012) * s, rc - .008 + (rn - rc + .008) * s + (rc - rn) * .22 * (i % 2)))
        p.lathe(zig[::-1], 'fabric', 12 if p.lean else 20, (False, False), node=N)
    folds = 3 if p.fine else 0
    profile = []
    y0, y9 = yc - .012, yn
    for i in range(folds * 4 + 1 if folds else 0):
        s = i / (folds * 4)
        r = rc - .008 + (rn - rc + .008) * s
        bulge = (.0, 1.0, .55, .1)[i % 4] * (rc - rn) * .28
        profile.append((y0 + (y9 - y0) * s, r + bulge))
    if p.fine:
        p.lathe(profile[::-1], 'fabric', p.seg(48), (False, False), node=N)
    p.lathe([(yn - .006, rn - .01), (yn - .006, rn + .006, .002), (yn + .012, rn + .008, .002), (yn + .012, rn - .004)], 'steel', p.seg(48),
            (False, False), node=N)
    # Closed below, round the gimbal block: nothing to look up into.
    p.lathe([(yn - .004, 0), (yn - .004, rn - .008)], 'graphite', p.seg(48), (False, False), node=N)
    if p.fine:
        with p.node(N):
            for a in angles(4, .4):
                p.prism([(0, 0), (rn * .92, 0), (rn * .88, -.014 * D), (rn * .3, -.05 * D), (0, -.05 * D)], .012 * D, 'cast', move(0, yn - .003, 0) @ turn('Y', a))
    return on_plate


def thrust_frame(p):
    """What carries an engine that stands without its skirt inside a base: from every place where something meets the
    base plate a short column goes up to the mating plane. Hidden between plate and skirt otherwise."""
    p.soften['EngineMount'] = .7
    for q, r in p.stubs if not p.lean else ():
        big = r > .05 * p.size[0]
        n = p.seg(28) if big else 8
        p.lathe([(q.y - .002, r), (p.top - .012, r), (p.top - .012, r + .012), (p.top, r + .012)], 'aluminium' if big else 'steel', n, (False, False), move(q.x, 0, q.z))
        if big:
            p.bolts(r + .004, p.top - .012, 20, 'steel', .006, up=-1)


# ---------------------------------------------------------------- chamber and bell
def nozzle(p, pivot, contour, wall, chamber, bands, band_h=.011, band_w=.012, split=None, heat=None, tubes='tubes220', inner_soot=None, lip=.007, ext='niobium',
           n=72):
    """Bell and combustion chamber (node GimbalNozzle). `contour`: outer wall top-down from the throat;
    `chamber` = [(y, r)] outer wall from the throat up to the injector flange; `bands`: heights of the hat
    bands; `split`: below this height the wall is the dark radiation-cooled extension."""
    n = p.seg(n)
    y_exit, r_exit = contour[-1]
    if not p.fine:
        # Seen from afar a thin bright band breaks into dashes: here the bands are broader, and of the wall's own metal.
        band_w *= 2
        lip *= 2
    band_m = 'steel' if p.fine else 'nickel'
    heat = heat or 0
    if p.lean:
        contour_ = [contour[round(i * (len(contour) - 1) / 5)] for i in range(6)]
    fine_contour = contour_ if p.lean else contour if p.fine else contour[::2] + ([contour[-1]] if len(contour) % 2 == 0 else [])

    def banded(section, wanted):
        out = []
        for (ya, ra), (yb, rb) in zip(section, section[1:]):
            out.append((ya, ra))
            for y in wanted:
                if ya > y + band_w and y - band_w >= yb or (ya >= y > yb and p.fine):
                    k = (rb - ra) / (ya - yb)
                    r = ra + k * (ya - y)
                    out += [(y + band_w, r - k * band_w), (y + band_w * .62, r - k * band_w * .62 + band_h),
                            (y - band_w * .62, r + k * band_w * .62 + band_h), (y - band_w, r + k * band_w)]
        out.append(section[-1])
        return sorted(set(out), key=lambda q: -q[0])
    with p.node(N), p.tone(heat=heat):
        upper = cut(fine_contour, pivot, split) if split else fine_contour
        # Chamber and cooled bell in one skin, top-down.
        p.lathe([*chamber[::-1][:-1], *upper][::-1], tubes, n, (False, False))
        for y in bands:
            if split and y < split:
                continue
            r = at_height(contour, y)
            k = (at_height(contour, y - band_w) - at_height(contour, y + band_w)) / (2 * band_w)
            p.lathe([(y - band_w, r + k * band_w - .001), (y, r + band_h * 1.2), (y + band_w, r - k * band_w - .001)] if p.lean else
                    [(y - band_w, r + k * band_w - .001), (y - band_w * .66, r + k * band_w * .66 + band_h), (y + band_w * .66, r - k * band_w * .66 + band_h),
                     (y + band_w, r - k * band_w - .001)], band_m, n, (False, False))
        if split:
            low = [q for q in cut(fine_contour, split, y_exit)]
            p.lathe(low[::-1], ext, n, (False, False))
            for y in bands:
                if y >= split:
                    continue
                r = at_height(contour, y)
                k = (at_height(contour, y - band_w) - at_height(contour, y + band_w)) / (2 * band_w)
                p.lathe([(y - band_w * .8, r + k * band_w * .8 - .001), (y - band_w * .5, r + k * band_w * .5 + band_h), (y + band_w * .5, r - k * band_w * .5 + band_h),
                         (y + band_w * .8, r - k * band_w * .8 - .001)], ext, n, (False, False))
        # The lip: a rolled ring round the exit, so that the wall's thickness reads.
        m = ext if split else band_m
        p.lathe([(y_exit, r_exit - wall), (y_exit, r_exit - .002, .002), (y_exit + lip, r_exit, .003), (y_exit + lip * 2.6, at_height(contour, y_exit + lip * 2.6) - .0005)],
                m, n, (False, False))
    # Inside: channel wall with soot, thickest above the middle; the injector face at the end.
    soot = inner_soot or (lambda v: .72 + .24 * min(1, max(0, (v.y - y_exit) / (pivot - y_exit) * 1.6)))
    with p.node(N), p.tone(heat=.12, soot=soot):
        inside = [(y, max(contour[0][1] - wall, r - wall)) for y, r in (fine_contour[::2] + [fine_contour[-1]] if p.fine else fine_contour)]
        yi = chamber[-1][0]
        rc = max(r for _, r in chamber) - wall
        inside[-1] = (y_exit, r_exit - wall)
        lower = inside if not split else cut(inside, split, y_exit)
        p.lathe(lower, ext if split else tubes, n, (False, False))
        if split:
            p.lathe(cut(inside, pivot, split), tubes, n, (False, False))
        p.lathe([(yi - .02, rc), (chamber[1][0], rc), (pivot, inside[0][1])] if p.fine else [(chamber[1][0], rc), (pivot, inside[0][1])], 'copper', p.seg(40), (False, False))
        face = yi - .02
        p.lathe([(face, 0), (face - .001, rc * .3), (face - .006, rc * .32), (face - .006, rc * .36), (face, rc * .38), (face - .001, rc * .68), (face - .006, rc * .7),
                 (face - .006, rc * .74), (face, rc * .76), (face, rc)] if p.fine else [(face, 0), (face, rc)], 'copper', p.seg(40), (False, False))


# ---------------------------------------------------------------- recurring machinery
def ring(a, r, y):
    """Point on a circle round the engine's axis."""
    return Vector((r * math.cos(a), y, r * math.sin(a)))


def inward(v):
    return Vector((-v.x, 0, -v.z))


def azimuth(v):
    return math.atan2(v.z, v.x)


def arc(a0, a1, r, y, r1=None, y1=None, steps=None):
    """Points on a ring from angle a0 to a1 (radius and height may drift to r1, y1)."""
    k = steps or max(2, math.ceil(abs(a1 - a0) / .5))
    r1, y1 = r if r1 is None else r1, y if y1 is None else y1
    return [ring(a0 + (a1 - a0) * i / k, r + (r1 - r) * i / k, y + (y1 - y) * i / k) for i in range(k + 1)]


def at_ch(chamber, y):
    for (y1, r1), (y2, r2) in zip(chamber, chamber[1:]):
        if y1 <= y <= y2:
            return r1 + (r2 - r1) * (y - y1) / max(1e-9, y2 - y1)
    return chamber[-1][1]


def dome(p, y_inj, r_ch, y_neck, r_neck, k=1.0, m='cast', bolts=24):
    """Injector: bolted flange pair, dome, thrust cone up to the neck the boot is tied to (node GimbalNozzle)."""
    n = p.seg(56)
    f = r_ch + .03 * k
    y = lambda v: y_inj + v * k
    if p.lean:
        p.lathe([(y(-.002), r_ch), (y(-.002), f), (y(.03), f), (y(.042), r_ch)], 'steel', n, (False, False))
        return p.lathe([(y(.042), r_ch), (y(.074), r_ch * .82), (y(.098), r_ch * .48), (y_neck, r_ch * .42)], m, n, (False, False))
    p.lathe([(y(-.002), r_ch - .005 * k), (y(-.002), f, .002), (y(.012), f, .002), (y(.012), f - .014 * k), (y(.015), f - .014 * k), (y(.015), f, .002),
             (y(.03), f, .002), (y(.03), r_ch + .002)], 'steel', n, (False, False))
    p.lathe([(y(.028), r_ch + .004), (y(.042), r_ch), (y(.058), r_ch * .94), (y(.074), r_ch * .82), (y(.088), r_ch * .64), (y(.098), r_ch * .48), (y_neck + .01, r_ch * .42)], m, n, (False, False))
    p.lathe([(y_neck - .035 * k, r_neck * .7), (y_neck - .012 * k, r_neck - .005, .004), (y_neck + .01, r_neck - .005)], 'aluminium', n, (False, False))
    p.bolts(f - .009 * k, y(.03), bolts, 'steel', .0065 * math.sqrt(k))
    p.bolts(f - .009 * k, y(-.002), bolts, 'steel', .0065 * math.sqrt(k), up=-1)


def on(frame, s, theta, r, y):
    """Point given in cylindrical coordinates of a machine of scale s standing in `frame`."""
    return frame @ Vector((r * s * math.cos(theta), y * s, r * s * math.sin(theta)))


def frame_between(origin, y_dir, z_hint):
    """Frame at origin with +Y along y_dir and +Z towards z_hint."""
    y = Vector(y_dir).normalized()
    z = Vector(z_hint)
    z = (z - y * z.dot(y)).normalized()
    x = y.cross(z)
    return Matrix.Translation(origin) @ Matrix((tuple(x), tuple(y), tuple(z))).transposed().to_4x4()


def sensor(p, q, inside, size=1.0, cable=None, m='aluminium'):
    """Transducer on a boss: from `q` in the air down to the body at `inside`; `cable` = points of its lead, whose last
    one must reach something (a trunk harness, a box)."""
    if not p.fine:
        return
    q, inside = Vector(q), Vector(inside)
    d = (q - inside).normalized()
    with p.own():
        p.pipe([q, inside], .0055 * size, m, 6, 0, ('outlet', 'nut'))
        p.lathe([(-.03 * size, .0055 * size), (-.026 * size, .0095 * size), (.004 * size, .0095 * size, .001), (.006 * size, .007 * size), (.016 * size, .007 * size), (.017 * size, 0)], m, 8, (False, True), along(d, q))
    if cable:
        p.pipe([q + d * .014 * size, q + d * .04 * size, *cable], .0028 * size, 'cable', 5, .02 * size, ('in', 'in'))


def junction_box(p, frame, s, theta, y, r=.078):
    """Where the leads of a machine's instruments come together: a small box on its casing."""
    if p.fine:
        with p.at(frame @ polar(theta, r * s, y * s)):
            p.box((0, 0, 0), (.05 * s, .03 * s, .03 * s), 'anodBlack', .002)
            for j in (-1, 1):
                p.bolt(move(j * .017 * s, 0, .015 * s) @ turn('X', math.pi / 2), .0035 * s)


def plate_tag(p, center, normal, up, w=.05, h=.03):
    """Data plate: a pale strip with darker lines, four rivets."""
    if not p.fine:
        return
    f = frame_between(center, up, normal)
    with p.at(f):
        p.box((0, 0, 0), (w, h, .0012), 'ptfe', 0)
        for i in range(3):
            p.box((-.1 * w * (i % 2), h * (.26 - .24 * i), .0008), (w * (.7 - .15 * (i % 2)), h * .07, .0006), 'cable', 0)


def valve(p, point, direction, radius, out=(0, 0, 1), m='cast', actuator='anodBlack', leads=None):
    """Ball valve in a line: body, two bolted flanges, actuator with its stem, position indicator, data plate.
    `leads`: points of its cable from the actuator to something that takes it. Returns the actuator's outer end."""
    d, q = Vector(direction).normalized(), Vector(point)
    if p.lean:
        return p.lathe([(-radius * 1.5, radius), (-radius, radius * 1.5), (radius, radius * 1.5), (radius * 1.5, radius)], m, 6, (False, False), along(d, q))
    o = Vector(out)
    o = (o - d * o.dot(d)).normalized()
    frame = Matrix.Translation(q) @ Matrix((tuple(d.cross(o)), tuple(d), tuple(o))).transposed().to_4x4()
    r = radius
    if not p.fine:
        with p.at(frame):
            p.lathe([(-r * 1.6, r * 1.4), (0, r * 1.6), (r * 1.6, r * 1.4)], m, 10, (True, True))
            p.cyl((0, 0, r * 2.4), r * .95, r * 2.0, actuator, 8, 0, 'Z')
        return q
    with p.at(frame):
        p.lathe([(-r * 1.3, r * 1.0), (-r * .9, r * 1.36), (-r * .3, r * 1.52), (r * .3, r * 1.52), (r * .9, r * 1.36), (r * 1.3, r * 1.0)], m, p.seg(24), (False, False))
        for s_ in (-1, 1):
            p.flange_pair((0, s_ * r * 1.42, 0), (0, 1, 0), r, 'steel', 8, gasket=False)
        p.lathe([(r * 1.35, r * .8, .002), (r * 1.62, r * .8, .002), (r * 1.62, r * .5), (r * 1.95, r * .5)], 'steel', p.seg(16), (False, False), turn('X', math.pi / 2))
        p.lathe([(r * 1.9, r * .3), (r * 1.9, r * .92, .003), (r * 2.2, r * .98, .002), (r * 3.0, r * .98, .003), (r * 3.15, r * .8, .002), (r * 3.2, r * .3), (r * 3.35, r * .3), (r * 3.35, 0)], actuator, p.seg(20), (True, True), turn('X', math.pi / 2))
        end = p.world((0, 0, r * 3.3))
        if p.fine:
            p.bolts(r * .64, r * 1.62, 6, 'steel', max(.003, r * .1), at=turn('X', math.pi / 2))
            p.box((0, r * 1.05, r * 2.6), (r * .7, r * .5, r * .8), 'aluminium', .002)
            side = p.world((0, r * 1.25, r * 2.6))
            for j in (-1, 1):
                p.box((j * r * 1.0, 0, r * 2.6), (r * .12, r * .7, r * .5), 'brass', .001)
        else:
            side = end
    if leads and p.fine:
        p.harness([side, side + (side - q).normalized() * .0 + d * r * .9 + o * r * .2, *leads], max(.0045, r * .13), ends=('plug', 'plug'), ties=.09)
    return end


def valve_in(p, path, radius, out, leads=None, where=None, **kw):
    """Puts a valve into the longest straight stretch of a pipe (its path as pipe() returned it), or the longest whose
    middle lies in the share `where` = (from, to) of its length."""
    total, runs, start, done = length_of(path), [], 0.0, 0.0
    for i, (a, b) in enumerate(zip(path, path[1:])):
        step = (b - a).length
        if i + 2 >= len(path) or (path[i + 2] - b).normalized().dot((b - a).normalized()) < .9999:
            runs.append((done + step - start, start))
            start = done + step
        done += step
    lo, hi = where or (0, 1)
    runs = [q for q in runs if lo <= (q[1] + q[0] / 2) / total <= hi] or runs
    length, at_ = max(runs)
    if length < radius * 2.9:
        print('  %s: a valve of r=%.3f stands in a straight of only %.2f diameters' % (p.ident, radius, length / radius / 2))
    q, d = walk(path, at_ + length / 2)
    return valve(p, q, d, radius, out(q) if callable(out) else out, leads=leads, **kw)


SCROLL = 1.94 * math.pi  # turn of a volute


def turbopump(p, s, hot=.55):
    """Single-shaft pump in the current frame (axis Y, origin at the turbine's lower face, +Z away from the engine axis):
    exhaust dish, bolted turbine casing, its inlet scroll, fuel pump, oxidiser pump, inlet on top. At s = 1 it
    is .36 tall and .25 across. Both pumps discharge towards the engine axis (-Z), the oxidiser on the -X side, the
    fuel on +X; the turbine is fed from the outside. Returns the ports in the current frame."""
    n = p.seg(44)
    with p.tone(heat=hot):
        p.lathe([(y * s, r * s) for y, r in [(-.034, .044), (-.032, .06), (-.018, .084), (.004, .1), (.03, .106)]], 'hot', n, (True, False))
    with p.tone(heat=hot * .42):
        p.lathe([(.03 * s, .09 * s), (.03 * s, .122 * s, .002), (.0435 * s, .122 * s, .002), (.0435 * s, .108 * s), (.0465 * s, .108 * s), (.0465 * s, .122 * s, .002),
                 (.06 * s, .122 * s, .002), (.06 * s, .1 * s), (.075 * s, .085 * s)], 'steel', n, (False, False))
    with p.tone(heat=hot * .7):
        inlet, d_in = p.volute(.07 * s, .0245 * s, 'hot', math.radians(200) + SCROLL, outlet=.03 * s, hand=-1, y=.084 * s)
    p.bolts(.1135 * s, .06 * s, 22, 'steel', .0052 * s)
    p.bolts(.1135 * s, .03 * s, 22, 'steel', .0052 * s, up=-1)
    # Bearing housing with ribs, fuel pump, inter-propellant spacer, oxidiser pump, inducer inlet.
    p.lathe([(.1 * s, .052 * s), (.124 * s, .052 * s)], 'steel', n, (False, False))
    fuel, d_fuel = p.volute(.064 * s, .031 * s, 'cast', SCROLL, outlet=.05 * s, hand=-1, y=.15 * s, exit_radius=.026 * s)
    p.lathe([(.172 * s, .05 * s), (.183 * s, .05 * s), (.186 * s, .064 * s, .002), (.2 * s, .064 * s, .002), (.202 * s, .05 * s), (.212 * s, .05 * s)], 'steel', n, (False, False))
    p.bolts(.0585 * s, .2 * s, 14, 'steel', .004 * s)
    lox, d_lox = p.volute(.066 * s, .035 * s, 'cast', math.pi - SCROLL, outlet=.05 * s, y=.24 * s, exit_radius=.03 * s)
    p.lathe([(.264 * s, .052 * s), (.272 * s, .07 * s, .003), (.282 * s, .07 * s, .003), (.29 * s, .055 * s), (.33 * s, .052 * s)], 'cast', n, (False, False))
    if p.fine:
        for a in angles(10):
            with p.at(polar(a, .05 * s, .112 * s)):
                p.box((0, 0, .008 * s), (.004 * s, .026 * s, .018 * s), 'steel', 0)
    return dict(inlet=(inlet, d_in), fuel=(fuel, d_fuel), lox=(lox, d_lox), top=Vector((0, .33 * s, 0)))


def ports_of(p, ports):
    """Ports of a pump in part coordinates: {name: (point, direction)} and the inlet."""
    w = {q: (p.world(ports[q][0]), (p._frame.to_3x3() @ ports[q][1]).normalized()) for q in ('inlet', 'fuel', 'lox')}
    return w, p.world(ports['top'])


def burner(p, q, d, s, up=Vector((0, 1, 0))):
    """Gas generator on a turbine's inlet port: neck, pear-shaped body, bolted head. Returns the two feed bosses."""
    c = q + d * .07 * s + up * .03 * s
    with p.tone(heat=.62):
        p.pipe([q, q + d * .04 * s, c + up * .012 * s], .0225 * s, 'hot', p.seg(16), .03 * s, ('port', 'weld'), bolts=8)
        p.lathe([(-.036 * s, 0), (-.034 * s, .02 * s), (-.02 * s, .037 * s), (.004 * s, .044 * s), (.03 * s, .042 * s), (.042 * s, .034 * s)], 'hot', p.seg(24), (False, False), along(up, c))
    p.lathe([(.04 * s, .03 * s), (.04 * s, .046 * s, .002), (.05 * s, .046 * s, .002), (.053 * s, .046 * s, .002), (.062 * s, .046 * s, .002), (.064 * s, .032 * s), (.078 * s, .026 * s), (.082 * s, 0)], 'steel', p.seg(24), (False, True),
            along(up, c))
    p.bolts(.0395 * s, .062 * s, 10, 'steel', .0045 * s, at=along(up, c))
    return c, c + up * .072 * s


def gores(p, points, radii, every, heat=.35, m='steel'):
    """Weld seams round a duct, one each `every` metres: low beads, a little more tinted than the duct."""
    if not p.fine:
        return
    path = [Vector(q) for q in points]
    if len(radii) != len(path):
        radii = [radii[0]] * len(path)
    total, d = length_of(path), every * .5
    while d < total - every * .3:
        q, t = walk(path, d)
        gone = 0
        for i, (a, b) in enumerate(zip(path, path[1:])):
            step = (b - a).length
            if gone + step >= d:
                r = radii[i] + (radii[i + 1] - radii[i]) * (d - gone) / max(step, 1e-9)
                break
            gone += step
        with p.tone(heat=heat):
            p.lathe([(-.004 - r * .02, r * .995), (0, r * 1.018), (.004 + r * .02, r * .995)], m, 24, (False, False), along(t, q))
        d += every


def exhaust_collar(p, contour, y, r0, r1, a0, sweep, lead, n=14, steps=44, saddles=8, m='hot'):
    """Turbine exhaust collar: comes down along `lead`, turns into the ring at height y and lies on the bell, its section
    shrinking from r1 to r0 while it feeds the nozzle; the end dies into the wall. Gore welds, saddles."""
    n, steps = (n, steps) if p.fine else (10, 18)
    rb = at_height(contour, y)
    size = lambda s: r1 * math.sqrt(1 - (1 - (r0 / r1) ** 2) * s)
    circle = lambda s: ring(a0 + sweep * s, rb + size(s) * .72, y)
    head = smooth([*lead, circle(0), circle(1.6 / steps)], r1 * 3.0, 8 if p.fine else 4)[:-1]
    points = head + [circle((i + 1.6) / (steps + 1.6)) for i in range(1, steps + 1)]
    radii = [r1] * len(head) + [size((i + 1.6) / (steps + 1.6)) for i in range(1, steps + 1)]
    t = (points[-1] - points[-2]).normalized()
    into = inward(points[-1]).normalized()
    for u, w, x in ((1.2, .95, .5), (2.4, .85, 1.25), (3.6, .7, 2.2)):
        # The end leans into the wall and goes through it: the last gas enters there.
        points.append(points[steps + len(head) - 1] + t * r0 * u + into * r0 * x)
        radii.append(r0 * w)
    p.taper(points, radii, m, n)
    gores(p, points, radii, max(.12, TAU * rb / 14))
    if p.fine:
        # Saddles: straps over the collar, welded to the bell above and below it.
        for i in range(saddles):
            s = (i + .7) / saddles
            a, r = a0 + sweep * s, size(s)
            c = circle(s)
            strap = [c + ring(a, 1, 0) * (math.cos(b) * (r + .003)) + Vector((0, math.sin(b) * (r + .003), 0)) for b in (-2.0, -1.5, -1.0, -.5, 0, .5, 1.0, 1.5, 2.0)]
            nrm = [(q - c).normalized() for q in strap]
            p.strip(strap, r * .32, .003, 'steel', nrm, taper=False)
    return points, radii


def spread(p, contour, y0, wash=0.0, side=0.0, pivot=0.0, lip=.2, k=1.0):
    """Heat tint of a bell: the throat weld, the lip, and a plume-washed side."""
    def f(v):
        a = math.atan2(v.z, v.x) - side
        a = math.atan2(math.sin(a), math.cos(a))
        w = max(0, 1 - abs(a) / .75) * min(1, max(0, (pivot - .37 * k - v.y) / (.3 * k)))
        return max(wash * w, .4 * math.exp(-((v.y - pivot) / (.05 * k)) ** 2), lip * max(0, 1 - (v.y - y0) / (.08 * k)))
    return f


def bottle(p, c, r, m='carbon', seat=None):
    """Spherical pressure bottle: wound shell with polar bosses and girth band, hung by a flared seat from the base plate
    at height `seat`."""
    p.sphere(tuple(c), (r, r, r), m, p.seg(32), p.seg(18) if p.fine else 8)
    p.lathe([(-.07 * r, r * .99), (-.07 * r, r * 1.02, .001), (.07 * r, r * 1.02, .001), (.07 * r, r * .99)], 'steel', p.seg(32), (False, False), move(*c))
    with p.at(move(*c) @ turn('X', math.pi)):
        p.lathe([(r * .9, r * .36), (r * .97, r * .3), (r * 1.0, r * .16), (r * 1.14, r * .16, .001), (r * 1.14, 0)], 'aluminium', p.seg(16), (False, True))
    if seat is not None:
        h = seat - c.y
        p.lathe([(r * .62, r * .8), (r * .74, r * .84, .002), (r * .8, r * .72), (h - .01, r * .5), (h - .008, r * .78, .002), (h, r * .78)], 'aluminium', p.seg(24), (False, False), move(*c))
        p.bolts(r * .66, h - .008, 8, 'steel', max(.0035, r * .05), up=-1, at=move(*c))
        p.stubs.append((Vector((c.x, seat, c.z)), r * .5))


def feed(p, inlet, plate_y, r, folds=4, m='steel', pipe=0.0, pipe_m='foilSilver'):
    """Straight feed from the base plate down to a pump's inlet flange: gland flange, bellows, optional pipe."""
    top = Vector((inlet.x, plate_y, inlet.z))
    p.flange_pair(inlet, (0, 1, 0), r, 'steel', 12)
    low = inlet + Vector((0, .006, 0))
    if pipe:
        mid = low.lerp(top, pipe)
        p.lathe([(0, r), ((mid - low).length, r)], pipe_m, p.seg(24), (False, False), move(*low))
        p.lathe([(-.008, r), (-.008, r * 1.12, .002), (.008, r * 1.12, .002), (.008, r)], 'steel', p.seg(24), (False, False), move(*mid))
        low = mid
    p.bellows(low, top, r, m, folds, .17)
    p.lathe([(-.012, r), (-.012, r * 1.32, .002), (.002, r * 1.32)], 'steel', p.seg(24), (False, False), move(*top))
    p.bolts(r * 1.2, -.012, 10, 'steel', max(.004, r * .09), up=-1, at=move(*top))
    p.stubs.append((top, r))


def control_box(p, a, r, y, k=1.0, m='anodBlack'):
    """Engine controller on four posts: finned case, connectors above and below, data plate. Returns connector points."""
    with p.at(polar(a, r, y) @ Matrix.Scale(k, 4)):
        p.box((0, 0, .034), (.15, .12, .055), m, .005)
        for sx in (-1, 1):
            for sy in (-1, 1):
                p.cyl((sx * .06, sy * .045, -.006), .007, .04, 'steel', 6, 0, 'Z')
        if p.fine:
            for j in range(6):
                p.box((-.05 + .02 * j, .012, .065), (.005, .08, .012), m, 0)
            for sx in (-1, 1):
                p.box((sx * .082, 0, .012), (.02, .06, .006), 'aluminium', 0)
                for sy in (-1, 1):
                    p.bolt(move(sx * .084, sy * .02, .015) @ turn('X', math.pi / 2), .0045)
        q = [p.world(v) for v in ((-.045, .06, .034), (.0, .06, .034), (.045, .06, .034), (0, -.06, .034))]
        tag = p.world((0, -.045, .0622)), (p._frame.to_3x3() @ Vector((0, 0, 1))).normalized()
    plate_tag(p, tag[0], tag[1], (0, 1, 0), .075 * k, .018 * k)
    return q


def service_lines(p, plate, contour, pivot, y_inj, side, k=1.0, r_ch=.15, chamber=None, pump_at=None, drain=True, band=None):
    """What dresses an engine on the side away from its pump (node GimbalNozzle). Every line runs from something to
    something: helium purge from the base plate to the injector dome, a hydraulic pair from the plate to a
    block on the bell's band, sense lines from the chamber to a transducer rack on the dome flange, an
    igniter lead, a drain to the lip, and a trunk harness from the controller round to the pump."""
    q_ = math.sqrt(k)
    bell = lambda y: at_height(contour, y)
    y_top = plate(side, .33 * k).y
    # Helium purge.
    a = side - math.radians(46)
    q = plate(a, .37 * k)
    p.pipe([q, ring(a, .37 * k, y_top - .11 * k), ring(a + .08, .2 * k + r_ch * .3, y_inj + .06 * k), ring(a + .12, r_ch * .5, y_inj + .06 * k)], .011 * q_, 'braid', 8, .06 * k, ('gland', 'nut'))
    p.stubs.append((q, .011 * q_))
    # Hydraulic block on the bell, its pair of lines.
    yb = band if band is not None else pivot - .2 * k
    ab = side + math.radians(12)
    rb = bell(yb)
    with p.at(polar(ab, rb + .018 * q_, yb)):
        p.box((0, 0, 0), (.07 * q_, .034 * q_, .04 * q_), 'cast', .004)
        if p.fine:
            for sx in (-1, 1):
                p.bolt(move(sx * .028 * q_, 0, .02 * q_) @ turn('X', math.pi / 2), .004 * q_)
    for j in (-1, 1) if p.fine else ():
        da = j * .017 * q_ / rb
        a = ab + da
        q = plate(ab + j * .017 * q_ / (.33 * k), .33 * k)
        a_ = azimuth(q)
        p.line([q, ring(a_, .33 * k, y_top - .1 * k), ring(a_, r_ch + .05 * k, y_inj + .04 * k), ring(a_, r_ch + .05 * k, y_inj - .05 * k), ring(a, bell(pivot) + .055 * k, pivot + .03 * k),
                ring(a, rb + .022 * q_, yb + .08 * k), ring(a, rb + .022 * q_, yb)], .007 * q_, 'steel', n=6, stand=inward, clamps=.16 * q_, bend=.04 * k, ends=('gland', 'nut'))
        p.stubs.append((q, .007 * q_))
    # Transducer rack on the dome's flange, its three sense lines down to bosses on the chamber.
    ar = side + math.radians(58)
    if p.fine:
        with p.at(polar(ar, r_ch + .034 * k, y_inj + .03 * k) @ Matrix.Scale(q_, 4)):
            p.box((0, .02, .012), (.09, .05, .004), 'aluminium', 0)
            p.box((0, -.002, .0), (.09, .006, .028), 'aluminium', 0)
            for j in range(3):
                p.cyl((-.028 + .028 * j, .022, .024), .009, .04, 'steel', 10, .0015)
                p.cyl((-.028 + .028 * j, .047, .024), .0065, .012, 'anodBlack', 8, .001)
            foot = [p.world((-.028 + .028 * j, .003, .024)) for j in range(3)]
            caps = [p.world((-.028 + .028 * j, .05, .024)) for j in range(3)]
        for j, q in enumerate(foot):
            y = y_inj - (.05 + .022 * j) * k
            a = ar + (.1 + .09 * j) / q_
            p.line([q, q - Vector((0, .03 * q_, 0)), ring(a, r_ch + .055 * k, y), ring(a, r_ch * .8, y)], .0032 * q_, 'steel', n=5, clamps=0, bend=.018 * k)
    # Drain down the bell to its lip.
    if drain and p.fine:
        a = side + math.radians(84)
        y_low = contour[-1][0]
        off = .014 * q_
        p.line([ring(a, r_ch * .9, y_inj - .02 * k), ring(a, r_ch + .05 * k, y_inj - .02 * k), ring(a, r_ch + .05 * k, y_inj - .07 * k), ring(a, bell(pivot) + .05 * k, pivot + .02 * k)] +
               [ring(a, bell(y) + off, y) for y in (pivot + (y_low - pivot) * s for s in (.12, .26, .42, .6, .78, .97))], .005 * q_, 'steel', stand=inward, clamps=.17 * q_, bend=.03 * k, ends=('nut', 'outlet'))
    # Controller and its harnesses.
    b = side - math.radians(10)
    c = control_box(p, b, r_ch + .03 * k, y_inj - .085 * k, q_)
    if not p.fine:
        return
    up = Vector((0, 1, 0))
    r0 = math.hypot(c[0].x, c[0].z)
    hr = .0085 * q_
    pl = plate(b + .22, .34 * k)
    p.harness([c[2], c[2] + up * .05 * k, ring(b + .16, .3 * k, y_top - .1 * k), ring(azimuth(pl), .34 * k, y_top - .06 * k), pl], hr, ends=('plug', 'gland'), stand=inward)
    p.stubs.append((pl, hr))
    # Trunk round the dome to the pump, clipped to the dome's flange.
    if pump_at is not None:
        r_t, y_t = r_ch + .045 * k, y_inj + .052 * k
        ap = azimuth(pump_at)
        a0 = azimuth(c[0])
        turn_ = (a0 - ap) % TAU
        trunk = [c[0], c[0] + up * .03 * k, *arc(a0 - .25, a0 - turn_ + .5, r_t, y_t)]
        last = trunk[-1]
        p.harness([*trunk, last.lerp(pump_at, .55) + up * .03 * k, pump_at], hr * .8, ends=('plug', 'plug'), clamps=.2 * q_, stand=lambda v: Vector((-v.x, -(math.hypot(v.x, v.z)) * .9, -v.z)), bend=.035 * k)
        # Leads of the rack and of two chamber sensors join the trunk.
        for j, q in enumerate(caps):
            p.pipe([q, q + up * .02 * q_, ring(ar - .12 - .02 * j, r_t + .01, y_t + .02 * k), ring(ar - .2, r_t, y_t + .001)], .0026 * q_, 'cable', 4, .015 * k, ('in', 'in'))
    # Igniter leads: from the controller's lower connector to the chamber's throat side.
    a = b + .5
    p.harness([c[3], c[3] - up * .045 * k, ring(b + .25, bell(pivot) + .07 * k, pivot + .05 * k), ring(a, bell(pivot - .06 * k) + .05 * k, pivot - .04 * k), ring(a, bell(pivot - .06 * k) * .8, pivot - .06 * k)], .005 * q_,
              ends=('plug', 'plug'), clamps=0, bend=.03 * k)


def gimbal_actuators(p, plate, contour, sides, r_fix, lug_y, radius=.03, drop=.06, k=1.0, m='white', arm=.05):
    """Two actuators from brackets on the base plate to lugs on the bell."""
    for i, a in enumerate(sides):
        r = at_height(contour, lug_y)
        foot = plate(a, r_fix)
        fix = foot + Vector((0, -drop * k, 0))
        tangent, out = Vector((-math.sin(a), 0, math.cos(a))), Vector((math.cos(a), 0, math.sin(a)))
        pin = out * (r + arm * k) + Vector((0, lug_y, 0))
        if p.lean:
            e = fix.lerp(pin, .6)
            p.lathe([(0, radius * .9), ((e - foot).length, radius * .9)], m, 6, (False, True), along(e - foot, foot))
            p.lathe([(0, radius * .42), ((pin - e).length, radius * .42)], 'chrome', 4, (False, False), along(pin - e, e))
            continue
        p.clevis(fix, tangent, (0, -1, 0), .034 * k, .042 * k, 'aluminium', base=drop * k)
        p.stubs.append((foot, .03 * k))
        with p.node(N):
            p.clevis(pin, tangent, out, .034 * k, .036 * k, 'steel', base=(arm - .008) * k)
        p.actuator(fix, pin, radius, 'Actuator%d' % i, m)


def pump_arms(p, a, heights, r_in, r_shaft, r=.011, da=.3):
    """Struts that carry a pump on the chamber: pairs at two heights from the chamber to the pump's casing (they are
    aimed at its shaft, at radius r_shaft, and end where they meet it)."""
    if p.lean:
        return
    for y, inner in zip(heights, r_in):
        for s in (-1, 1):
            p.tube(ring(a + s * da, inner * .85, y), ring(a + s * da * .1, r_shaft, y + .012), r, 'titanium', 8)


# ---------------------------------------------------------------- gas-generator engine, 1.25 m
def engine_sea_medium(ident='engineSeaMedium', level=0, D=1.25, H=1.4):
    p = Hero(ident, (D, H, D), 'EngineMount', level)
    top, pivot, y0 = H / 2, .15 * H, -H / 2
    plate = thrust_section(p, D, top, .115, (.215, .14, .5))
    rt, re = .1, .555
    contour = bell_contour(pivot, rt, y0, re, 18, entry=37, exit=8)
    chamber = [(pivot, rt), (pivot + .02, rt + .003), (pivot + .07, .14), (pivot + .095, .15), (pivot + .175, .15)]
    y_inj = chamber[-1][0]
    ym = .075  # fuel manifold on the upper bell
    side = math.radians(35)
    nozzle(p, pivot, contour, .012, chamber, [-.03, -.2, -.37, -.54], heat=spread(p, contour, y0, .42, side, pivot, .2), tubes='tubes220')
    with p.node(N):
        dome(p, y_inj, .15, .5, .14)
        rm = at_height(contour, ym)
        p.torus(rm + .017, .022, ym, 'cast', p.seg(64), p.seg(10))
        p.lathe([(pivot - .014, rt), (pivot - .014, rt + .016, .003), (pivot + .014, rt + .016, .003), (pivot + .014, rt)], 'steel', p.seg(48), (False, False))
        p.torus(.158, .011, y_inj - .03, 'steel', p.seg(48), p.seg(8))
        pf, ps = polar(side, .365, .098), 1.16
        with p.at(pf):
            P, pump_top = ports_of(p, turbopump(p, ps))
        pump_arms(p, side, (y_inj + .004, pivot + .02), (.18, .11), .365)
        feed(p, pump_top, plate(side, .365).y, .06)
        # Oxidiser: out of the upper scroll, through the main valve, over into the side of the dome.
        q, d = P['lox']
        run = p.pipe([q, q + d * .12, Vector((0, y_inj + .062, 0))], .031, 'foilSilver', p.seg(18), .09, ('port', 'flange'))
        valve_in(p, run, .031, (0, 1, 0))
        # Fuel: out of the lower scroll, through its valve, down onto the manifold.
        q, d = P['fuel']
        bend_ = q + d * .11
        af = azimuth(bend_)
        run = p.pipe([q, bend_, ring(af, rm + .02, ym + .004)], .0275, 'cast', p.seg(18), .06, ('port', 'weld'))
        valve_in(p, run, .0275, lambda q: ring(azimuth(q) - .5, 1, 0))
        # Gas generator with its two feeds, tapped off the scrolls through small valves.
        q, d = P['inlet']
        c, head = burner(p, q, d, 1.1)
        if p.fine:
            tap = on(pf, ps, 2.6, .086, .24)
            p.line([head, head + Vector((0, .045, 0)), on(pf, ps, 2.6, .086, .325), tap], .0075, 'steel', clamps=0, bend=.022)
            tap = on(pf, ps, 2.7, .08, .15)
            p.line([c + Vector((0, .02, 0)), c + d * .085 + Vector((0, .02, 0)), on(pf, ps, 2.8, .2, .15), tap], .0075, 'steel', clamps=0, bend=.025)
        # Turbine exhaust: down beside the bell, over the fuel manifold, ending in a scarfed lip.
        end_y = -.4
        duct = [ring(side, .365, .066), ring(side, .365, -.02), ring(side, at_height(contour, -.15) + .08, -.15), ring(side, at_height(contour, end_y) + .075, end_y)]
        hot = lambda v: min(.9, .45 + .4 * max(0, (.1 - v.y) / .45))
        with p.tone(heat=hot, soot=lambda v: .55 * max(0, (-.28 - v.y) / .12)):
            path = p.pipe(duct, .049, 'hot', p.seg(28), .2, ('port', 'outlet'), bolts=12)
            q, d = path[-1], (path[-1] - path[-2]).normalized()
            p.lathe([(-.016, .049), (-.014, .053, .002), (.0, .053, .002), (.0, .044)], 'hot', p.seg(28), (False, False), along(d, q))
        with p.tone(heat=.6, soot=.85):
            p.lathe([(-.16, 0), (-.16, .0445), (0, .0445)][::-1], 'hot', p.seg(28), (False, False), along(d, q), flip=False)
        with p.tone(heat=.5):
            for i in ((.42, .8) if p.fine else (.6,)):
                q, d = walk(path, length_of(path) * i)
                p.lathe([(-.008, .049), (-.008, .0545, .001), (.008, .0545, .001), (.008, .049)], 'steel', 28, (False, False), along(d, q))
                for da in (-.14, .14):
                    a = side + da
                    p.tube(ring(a, at_height(contour, q.y) - .01, q.y), q + ring(side + math.pi / 2, da * .22, 0), .006, 'steel', 6)
        service_lines(p, plate, contour, pivot, y_inj, side + math.pi, chamber=chamber, pump_at=ring(side + .12, .36, .098 + .193 * 1.16), band=-.03)
        # Instruments round the pump and the valves, their leads gathered at the trunk.
        for t, y in ((1.0, .24), (2.2, .15), (1.6, .194), (.6, .084)):
            sensor(p, on(pf, ps, t, .135 if y < .2 else .15, y + .008), on(pf, ps, t, .05, y), .8, [on(pf, ps, t + .25, .155, y + .02), on(pf, ps, 1.9, .13, .2), on(pf, ps, 1.9, .085, .194)])
        junction_box(p, pf, ps, 1.9, .194)
    gimbal_actuators(p, plate, contour, [side + math.radians(132), side + math.radians(222)], .475, -.03)
    thrust_frame(p)
    return p



# ---------------------------------------------------------------- expander engine, 1.25 m
def geared_pump(p, L, r, m='cast', warm=0.0, outlet=.06, hand=1, end=0.0):
    """Pump on a horizontal shaft along the frame's Y, from the gearbox at 0 to its inlet flange at L; its scroll leaves
    at angle `end`. Returns (outlet, direction) in the frame."""
    n = p.seg(36)
    with p.tone(heat=warm):
        p.lathe([(0, r * .55), (0, r * .86, .003), (L * .05, r * .95, .003), (L * .16, r * .95, .003), (L * .16, r * 1.12, .002), (L * .215, r * 1.12, .002), (L * .215, r * .9), (L * .27, r * .66), (L * .34, r * .6)],
                'nickel' if warm else 'steel', n, (False, False))
    p.bolts(r * 1.04, L * .215, 14, 'steel', max(.004, r * .055))
    p.lathe([(L * .33, r * .6), (L * .43, r * .6)], 'steel', n, (False, False))
    q, d = p.volute(r * .74, r * .37, m, end - hand * SCROLL, outlet=outlet, hand=hand, y=L * .6, exit_radius=r * .32)
    p.lathe([(L * .74, r * .62), (L * .78, r * .72, .003), (L * .83, r * .7, .003), (L * .87, r * .54), (L * .96, r * .5)], m, n, (False, False))
    if p.fine:
        for a in angles(8):
            with p.at(polar(a, r * .6, L * .385)):
                p.box((0, 0, r * .1), (r * .05, L * .1, r * .24), 'steel', 0)
    return q, d


def engine_vac_medium(ident='engineVacMedium', level=0, D=1.25, H=1.8):
    p = Hero(ident, (D, H, D), 'EngineMount', level)
    top, pivot, y0 = H / 2, .15 * H, -H / 2
    plate = thrust_section(p, D, top, .1, (.2, .115, .715), finish='foilGold')
    rt = .075
    contour = bell_contour(pivot, rt, y0, .5875, 20, entry=44, exit=8)
    chamber = [(pivot, rt), (pivot + .02, rt + .003), (pivot + .07, .105), (pivot + .1, .115), (pivot + .28, .115)]
    y_inj, split = chamber[-1][0], -.16
    nozzle(p, pivot, contour, .01, chamber, [.12, .0, -.36, -.56, -.75], split=split, tubes='tubes300', ext='pyrolytic',
           heat=lambda v: max(.34 * math.exp(-((v.y - pivot) / .06) ** 2), .55 * math.exp(-((v.y - split) / .07) ** 2) if v.y < split + .02 else .3 * math.exp(-((v.y - split) / .05) ** 2)))
    side = math.radians(40)
    tangent = Vector((-math.sin(side), 0, math.cos(side)))
    out = ring(side, 1, 0)
    with p.node(N):
        dome(p, y_inj, .118, .705, .115, .85)
        rs = at_height(contour, split)
        p.torus(rs + .012, .02, split + .032, 'nickel', p.seg(72), p.seg(10))
        p.lathe([(split - .016, rs), (split - .016, rs + .022, .002), (split - .002, rs + .022, .002), (split + .0, rs)], 'titanium', p.seg(72), (False, False))
        p.bolts(rs + .014, split - .016, 40, 'steel', .005, up=-1)
        p.torus(.13, .016, y_inj - .035, 'nickel', p.seg(48), p.seg(8))
        if p.fine:
            for y in (.3, .335, .37, .405, .44):
                p.lathe([(y - .005, at_ch(chamber, y)), (y - .005, at_ch(chamber, y) + .003, .001), (y + .005, at_ch(chamber, y) + .003, .001), (y + .005, at_ch(chamber, y))], 'copper', 48, (False, False))
        # Gearbox between the two pumps, a dark casting with ribs, on four struts.
        gc = ring(side, .31, .475)
        gf = frame_between(gc, (0, 1, 0), out)
        with p.at(gf):
            p.box((0, 0, 0), (.13, .16, .11), 'graphite', .014)
            if p.fine:
                for x in (-.05, -.017, .017, .05):
                    p.box((x, 0, .057), (.006, .14, .01), 'graphite', 0)
                for x in (-.057, .057):
                    for y in (-.066, .0, .066):
                        p.bolt(move(x, y, .054) @ turn('X', math.pi / 2), .0055)
            tag = p.world((0, .0, .0665))
        plate_tag(p, tag, out, (0, 1, 0), .02, .05)
        for y, r_in, y2 in ((y_inj + .005, .14, .53), (pivot + .08, .11, .42)):
            for s in (-1, 1):
                p.tube(ring(side + s * .5, r_in * .85, y), gc + tangent * s * .045 + Vector((0, y2 - .475, 0)) - out * .04, .009, 'titanium', 8)
        # Fuel pump with its two-stage turbine on one side, the oxidiser pump geared beside it, a step higher.
        parts_ = {}
        for name, s, L, r, dy, warm in (('fuel', -1, .3, .08, -.02, .2), ('lox', 1, .25, .068, .012, 0)):
            f = frame_between(gc + tangent * s * .06 + Vector((0, dy, 0)), tangent * s, (0, 1, 0))
            with p.at(f):
                # In this frame +Z is up, X is along the engine's radius (sign s).
                q, d = geared_pump(p, L, r, 'cast', warm, outlet=.045, hand=-s if name == 'fuel' else s, end=(0 if name == 'fuel' else math.pi) if s < 0 else (math.pi if name == 'lox' else 0))
                parts_[name] = (p.world(q), (p._frame.to_3x3() @ d).normalized(), p.world((0, L * .96, 0)), tangent * s, r * .5, f, L, r)
        for name, (q, d, inlet, axis, pr, f, L, r) in parts_.items():
            # Feed: out of the pump's end, a swept elbow, straight up through a bellows into the base plate.
            far = inlet + axis * .1
            foot = Vector((far.x, plate(azimuth(far), math.hypot(far.x, far.z)).y, far.z))
            p.pipe([inlet, Vector((far.x, inlet.y, far.z)), Vector((far.x, foot.y - .085, far.z))], pr, 'steel', p.seg(20), pr * 3, ('port', 'in'))
            feed(p, Vector((far.x, foot.y - .085, far.z)), foot.y, pr, 3)
        # Oxidiser into the side of the dome; fuel down to the joint's manifold; warm gas back up to the turbine.
        q, d, _, axis, *_ = parts_['lox']
        r_ = .021
        a = azimuth(q)
        run = p.pipe([q, q + d * .07, ring(a, .23, y_inj + .055), Vector((0, y_inj + .05, 0))], r_, 'foilSilver', 14, .055, ('port', 'flange'))
        valve_in(p, run, r_, (0, 1, 0), where=(.3, 1))
        q, d, *_ = parts_['fuel']
        a = azimuth(q + d * .06)
        down = [q, q + d * .06, ring(a - .12, .3, .27)] + [ring(a - .12, at_height(contour, y) + .05, y) for y in (.12, .02, -.05)] + [ring(a - .12, rs + .012, split + .034)]
        run = p.pipe(down, r_, 'steel', 14, .07, ('port', 'weld'), clamps=.3, stand=inward)
        valve_in(p, run, r_, lambda v: ring(azimuth(v), 1, 0), where=(.1, .6))
        fp = parts_['fuel']
        tin = fp[0] + fp[3] * (-.36 * fp[6])
        a = azimuth(tin)
        with p.tone(heat=.2):
            p.pipe([ring(a - .45, .125, y_inj - .035), ring(a - .45, .23, y_inj - .035), ring(a - .2, .27, .43), Vector((tin.x, .44, tin.z))], .017, 'nickel', 12, .05, ('weld', 'flange'))
        service_lines(p, plate, contour, pivot, y_inj, side + math.pi, .85, r_ch=.13, drain=False, pump_at=gc + tangent * .02 - out * .03 + Vector((0, .04, 0)), band=.0)
        for name, t in (('fuel', .3), ('lox', -.3)):
            q, d, inlet, axis, pr, f, L, r = parts_[name]
            sensor(p, f @ Vector((0, L * .39, r * 1.25)), f @ Vector((0, L * .39, 0)), .8, [f @ Vector((.02, L * .1, r * 1.5)), gc + Vector((0, .1, 0)), gc + Vector((0, .07, 0))])
        # Six tie rods hold the joint: the upper bell is only thin tube.
        for a in angles(6, side + .52) if p.fine else ():
            p.tube(ring(a, at_height(contour, .12) + .004, .12), ring(a, rs + .02, split - .008), .005, 'titanium', 6)
    gimbal_actuators(p, plate, contour, [side + math.radians(132), side + math.radians(222)], .47, .02, .025, k=.9, arm=.05)
    thrust_frame(p)
    return p


# ---------------------------------------------------------------- electric pump-fed engine, 0.625 m
def engine_sea_small(ident='engineSeaSmall', level=0, D=.625, H=.8):
    p = Hero(ident, (D, H, D), 'EngineMount', level)
    top, pivot, y0 = H / 2, .15 * H, -H / 2
    plate = thrust_section(p, D, top, .062, (.115, .07, .285), spokes=8, bolts=24)
    rt = .044
    contour = bell_contour(pivot, rt, y0, .206, 14, entry=34, exit=7)
    chamber = [(pivot, rt), (pivot + .012, rt + .002), (pivot + .04, .066), (pivot + .055, .07), (pivot + .1, .07)]
    y_inj = chamber[-1][0]
    nozzle(p, pivot, contour, .007, chamber, [.075, -.05, -.17], band_h=.006, band_w=.007, tubes='nickel', lip=.004,
           heat=spread(p, contour, y0, 0, 0, pivot, .32, .55), n=64)
    side = math.radians(40)
    with p.node(N):
        dome(p, y_inj, .072, .28, .07, .5, bolts=16)
        rm, ym = at_height(contour, .02), .02
        p.torus(rm + .008, .011, ym, 'cast', p.seg(48), p.seg(8))
        if p.fine:
            # Layer lines of the printed jacket and its lifting ribs.
            for a in angles(20):
                p.strip([ring(a, at_ch(chamber, y) - .001, y) for y in (.175, .2, .218)], .003, .004, 'nickel', [(math.cos(a), 0, math.sin(a))] * 3, taper=False)
        n = p.seg(32)
        for i, a in enumerate((side, side + math.radians(92))):
            f = polar(a, .182, .045)
            with p.at(f):
                # Motor: end bells with tie bolts, a turned case with fine cooling grooves, the pump's head on top.
                p.lathe([(-.07, 0), (-.07, .018), (-.066, .034, .002), (-.05, .0385, .002), (-.047, .0385)], 'cast', n, (True, False))
                case = [(-.047, .037)]
                for j in range(9 if p.fine else 0):
                    y = -.042 + j * .0098
                    case += [(y, .037), (y + .0005, .0415), (y + .0045, .0415), (y + .005, .037)]
                p.lathe(case + [(.047, .037)] if p.fine else [(-.047, .04), (.047, .04)], 'anodBlack', n, (False, False))
                p.lathe([(.047, .0385), (.056, .0385, .002), (.058, .03), (.062, .03), (.062, .043, .0015), (.07, .043, .0015), (.07, .03), (.08, .03)], 'cast', n, (False, False))
                p.bolts(.0385, .07, 10, 'steel', .0032)
                for b in angles(4, .4) if p.fine else ():
                    p.lathe([(-.056, .0022), (.056, .0022)], 'steel', 5, (False, False), polar(b, .0425, 0), flat=True)
                q, d = p.volute(.027, .0115, 'cast', (0 if i else math.pi) - (-1 if i else 1) * SCROLL, outlet=.018, hand=-1 if i else 1, y=.093, exit_radius=.0105)
                p.lathe([(.1, .022), (.104, .029, .0015), (.108, .029, .0015), (.112, .02), (.135, .0195)], 'cast', n, (False, False))
                port, d = p.world(q), (p._frame.to_3x3() @ d).normalized()
                inlet = p.world((0, .135, 0))
                # Terminal block on the case, three lugs.
                bx = .03 if i else -.03
                p.box((bx, -.024, .04), (.045, .03, .018), 'aluminium', .002)
                ends = [p.world((bx + j * .013, -.024, .049)) for j in (-1, 0, 1)]
                tag = p.world((0, .02, .0418))
            plate_tag(p, tag, ring(a, 1, 0), (0, 1, 0), .02, .012)
            if p.fine:
                # Three separate phase cables, each with its lug and gland.
                for j, e in enumerate(ends):
                    b = azimuth(e) + (.2 if i else -.2) + (j - 1) * .075
                    up = plate(b, .262)
                    p.pipe([e - ring(a, .006, 0), e + ring(a, .034, 0), ring(b, .262, e.y + .02), up], .0052, 'kapton', 7, .026, ('plug', 'gland'))
                    p.stubs.append((up, .0052))
            feed(p, inlet, plate(a, .182).y, .0195, 4)
            if i == 0:
                run = p.pipe([port, port + d * .05, Vector((0, y_inj + .031, 0))], .0105, 'foilSilver', 12, .035, ('port', 'flange'))
                valve_in(p, run, .0105, (0, 1, 0))
            else:
                bend_ = port + d * .05
                b = azimuth(bend_)
                run = p.pipe([port, bend_, ring(b, rm + .01, ym + .002)], .0105, 'steel', 12, .024, ('port', 'weld'))
                valve_in(p, run, .0105, lambda v: ring(azimuth(v) + .5, 1, 0))
            for y, r_in in ((y_inj + .003, .08), (pivot + .02, .05)):
                p.tube(ring(a + (.3 if i else -.3), r_in * .85, y), ring(a + (.05 if i else -.05), .15, y - .02), .005, 'titanium', 7)
            sensor(p, f @ Vector((.0, .1, .058)), f @ Vector((0, .093, .01)), .55, [f @ Vector((.01, .07, .056)), f @ Vector((.012, .045, .05)), f @ Vector((.012, .045, .035))])
        service_lines(p, plate, contour, pivot, y_inj, side + math.radians(226), .5, r_ch=.075, drain=True, pump_at=ring(side + .1, .15, .095), band=-.05)
    gimbal_actuators(p, plate, contour, [side + math.radians(178), side + math.radians(268)], .245, -.05, .0155, k=.55, arm=.05)
    thrust_frame(p)
    return p


# ---------------------------------------------------------------- pressure-fed engines
def solenoid(p, q, axis, out, r, m='cast'):
    """Bipropellant valve: a turned body in the line, a black coil across it with its connector, hex ports."""
    f = frame_between(q, axis, out)
    with p.at(f):
        p.lathe([(-r * 2.6, r * .9), (-r * 2.6, r * 1.25), (-r * 1.7, r * 1.25), (-r * 1.6, r * 1.7, .001), (r * 1.6, r * 1.7, .001), (r * 1.7, r * 1.25), (r * 2.6, r * 1.25), (r * 2.6, r * .9)], m, p.seg(18), (False, False))
        with p.at(turn('X', math.pi / 2)):
            p.lathe([(r * 1.4, r * 1.35), (r * 1.7, r * 1.55, .001), (r * 4.3, r * 1.55, .001), (r * 4.5, r * 1.3), (r * 4.5, 0)], 'anodBlack', p.seg(18), (False, True))
            p.lathe([(r * 4.4, r * .8), (r * 5.0, r * .8, .001), (r * 5.0, 0)], 'steel', p.seg(8), (False, True))
        return p.world((r * 1.5, 0, r * 3.0)), p.world((0, 0, r * 4.4))


def engine_vac_small(ident='engineVacSmall', level=0, D=.625, H=1.0):
    p = Hero(ident, (D, H, D), 'EngineMount', level)
    top, pivot, y0 = H / 2, .15 * H, -H / 2
    plate = thrust_section(p, D, top, .05, (.1, .06, .335), spokes=8, bolts=24, finish='foilGold')
    rt = .028
    contour = bell_contour(pivot, rt, y0, .29375, 20, entry=52, exit=6)
    chamber = [(pivot, rt), (pivot + .01, rt + .002), (pivot + .035, .044), (pivot + .05, .048), (pivot + .125, .048)]
    y_inj, split = chamber[-1][0], .03
    nozzle(p, pivot, contour, .005, chamber, [-.2], split=split, band_h=.005, band_w=.008, tubes='nickel', lip=.004, ext='niobium',
           heat=lambda v: max(.6 * math.exp(-((v.y - pivot) / .055) ** 2), .5 * math.exp(-((v.y - split) / .06) ** 2) if v.y < split else .25), n=72)
    side = math.radians(35)
    with p.node(N):
        dome(p, y_inj, .05, .33, .06, .45, 'cast', 16)
        rs = at_height(contour, split)
        # Joint of chamber and skirt: two flanges, thirty fasteners; the chamber's film-cooling ring above the throat.
        p.lathe([(split - .008, rs), (split - .008, rs + .015, .0015), (split - .001, rs + .015, .0015), (split - .001, rs + .009), (split + .001, rs + .009), (split + .001, rs + .013, .0015), (split + .008, rs + .012, .0015), (split + .008, rs - .003)],
                'titanium', p.seg(56), (False, False))
        p.bolts(rs + .0095, split - .008, 30, 'steel', .0032, up=-1)
        p.torus(.055, .0065, y_inj - .03, 'nickel', p.seg(40), p.seg(8))
        if p.fine:
            for a in angles(12):
                p.line([ring(a, .0615, y_inj - .03), ring(a, .068, y_inj - .012), ring(a, .06, y_inj + .003)], .0022, 'steel', n=5, clamps=0, bend=.006, ends=('in', 'in'))
        # Milled stiffeners stand on the chamber down to the throat.
        for a in angles(10) if p.fine else ():
            p.strip([ring(a, at_ch(chamber, y) - .001, y) for y in (.2, .23, .243)], .003, .004, 'nickel', [(math.cos(a), 0, math.sin(a))] * 3, taper=False)
        r_ = .0085
        for i in (0, 1):
            a = side + (.62 if i else -.62)
            up = plate(a, .15)
            q = ring(a, .13, .315)
            coil, cap = solenoid(p, q, (0, 1, 0), ring(a + (.9 if i else -.9), 1, 0), r_ * 1.05)
            p.pipe([q + Vector((0, .02, 0)), Vector((q.x, up.y - .035, q.z)), Vector((up.x, up.y - .03, up.z)), up], r_, 'steel', 10, .018, ('in', 'gland'))
            p.stubs.append((up, r_))
            p.pipe([q - Vector((0, .02, 0)), ring(a, .13, y_inj + .016), Vector((0, y_inj + .016, 0))], r_, 'steel', 10, .02, ('in', 'weld'))
            p.tube(ring(a + (.25 if i else -.25), .062, y_inj + .01), q + ring(a, -.008, -.012), .0035, 'titanium', 6)
            if p.fine:
                b = a + (1.0 if i else -1.0)
                p.harness([cap, cap + ring(azimuth(cap - q), .02, 0), ring(b, .13, .36), plate(b, .13)], .0032, ends=('plug', 'gland'), clamps=0, bend=.02)
                p.stubs.append((plate(b, .13), .0032))
        service_lines(p, plate, contour, pivot, y_inj, side + math.pi, .45, r_ch=.056, drain=False, band=split)
        sensor(p, ring(side, .1, y_inj - .05), ring(side, .03, y_inj - .05), .55, [ring(side + .5, .1, y_inj + .0), ring(side + .62, .115, .3), ring(side + .62, .13, .3)])
    for s in (-1, 1):
        a = side + s * math.radians(64)
        c = ring(a, .224, .325)
        bottle(p, c, .057, 'carbon', plate(a, .224).y)
        if p.fine:
            b = a + s * .28
            p.line([c - Vector((0, .064, 0)), c - Vector((0, .092, 0)), ring(b, .27, .25), ring(b, .27, .4), plate(b, .27)], .0035, 'steel', clamps=0, bend=.022, ends=('nut', 'gland'))
            p.stubs.append((plate(b, .27), .0035))
    gimbal_actuators(p, plate, contour, [side + math.radians(135), side + math.radians(225)], .235, .1, .0125, k=.45, arm=.05)
    thrust_frame(p)
    return p


def engine_service(ident='engine', level=0, D=1.25, H=1.2):
    """Pressure-fed service engine: a tube-cooled upper nozzle, a titanium skirt with milled ribs, a valve pack."""
    p = Hero(ident, (D, H, D), 'EngineMount', level)
    top, pivot, y0 = H / 2, .16, -H / 2
    plate = thrust_section(p, D, top, .1, (.21, .125, .39), finish='foilGold')
    rt = .066
    contour = bell_contour(pivot, rt, y0, .531, 18, entry=50, exit=10)
    chamber = [(pivot, rt), (pivot + .012, rt + .002), (pivot + .045, .096), (pivot + .065, .104), (pivot + .14, .104)]
    y_inj, split = chamber[-1][0], -.02
    warm = lambda v: .55 * math.exp(-((v.y - split) / .1) ** 2) if v.y < split else .35 * math.exp(-((v.y - pivot) / .06) ** 2)
    nozzle(p, pivot, contour, .009, chamber, [-.15, -.27, -.39, -.5], split=split, tubes='tubes220', ext='titanium', band_h=.008, band_w=.007, heat=warm)
    side = math.radians(38)
    with p.node(N):
        dome(p, y_inj, .108, .38, .125, .7, 'cast')
        rs = at_height(contour, split)
        p.lathe([(split - .012, rs), (split - .012, rs + .024, .002), (split - .0015, rs + .024, .002), (split - .0015, rs + .015), (split + .0015, rs + .015), (split + .0015, rs + .022, .002), (split + .012, rs + .02, .002), (split + .012, rs - .005)], 'steel',
                p.seg(64), (False, False))
        p.bolts(rs + .016, split - .012, 36, 'steel', .0055, up=-1)
        p.torus(at_height(contour, .06) + .009, .012, .06, 'nickel', p.seg(56), p.seg(8))
        if p.fine:
            # Milled ribs: many and thin near the joint, every second one ending at the next hoop.
            hoops = [split - .014, -.15, -.27, -.39, -.5]
            with p.tone(heat=warm):
                for i, a in enumerate(angles(36)):
                    ys = [split - .014, -.08, -.15] if i % 2 else [split - .014, -.08, -.15, -.21, -.27, -.33, -.39, -.45, -.5]
                    p.strip([ring(a, at_height(contour, y) - .001, y) for y in ys], .0035, .007, 'titanium', [(math.cos(a), .3, math.sin(a))] * len(ys), taper=False)
        # Valve pack: a manifold block for each propellant, two ball valves in each, driven by pistons.
        f = polar(side, .3, .345)
        block = {}
        with p.at(f):
            for i, x in enumerate((-.085, .085)):
                with p.at(move(x, 0, 0)):
                    p.lathe([(-.05, .024), (-.05, .038, .002), (-.042, .038, .002), (-.03, .03), (-.018, .042, .003), (.018, .042, .003), (.03, .03), (.042, .038, .002), (.05, .038, .002), (.05, .024)], 'cast', p.seg(24), (False, False))
                    p.bolts(.0325, .05, 8, 'steel', .004)
                    p.bolts(.0325, -.05, 8, 'steel', .004, up=-1)
                    # Piston actuator across the body, spring can on its end, position switch.
                    with p.at(turn('Z', math.pi / 2 * (1 if i else -1)) @ turn('X', 0)):
                        p.lathe([(.034, .014), (.05, .014), (.05, .026, .002), (.056, .026, .002), (.056, .022), (.115, .022), (.115, .026, .002), (.121, .026, .002), (.125, .014), (.135, .012), (.135, 0)], 'anodBlack', p.seg(22), (False, True))
                        p.bolts(.0235, .121, 6, 'steel', .003)
                    block[i] = (p.world((0, .05, 0)), p.world((0, -.05, 0)), p.world(((.09 if i == 0 else -.09) * -1, .02, 0)), p.world((0, 0, .04)))
            p.box((0, 0, -.03), (.12, .03, .03), 'graphite', .004)
            p.box((0, .0, .034), (.06, .05, .03), 'aluminium', .003)
            hub = p.world((0, 0, .049))
            tag = p.world((0, .0, .0495))
        plate_tag(p, tag, ring(side, 1, 0), (0, 1, 0), .045, .03)
        for i in (0, 1):
            hi, lo, act, face = block[i]
            r_ = .022
            up = plate(azimuth(hi), math.hypot(hi.x, hi.z))
            feed(p, hi + Vector((0, .007, 0)), up.y, r_, 3)
            a = azimuth(lo)
            if i:
                p.pipe([lo, lo - Vector((0, .05, 0)), ring(a, at_height(contour, .06) + .009, .062)], r_ * .82, 'steel', 14, .045, ('port', 'weld'))
            else:
                p.pipe([lo, lo - Vector((0, .055, 0)), ring(a - .3, .2, y_inj - .05), ring(a - .35, .17, y_inj + .035), Vector((0, y_inj + .04, 0))], r_ * .82, 'foilSilver', 14, .05, ('port', 'flange'))
        for s in (-1, 1):
            p.tube(ring(side + s * .5, .12, y_inj + .01), f @ Vector((s * .04, .0, -.03)), .009, 'titanium', 8)
            p.tube(ring(side + s * .4, .08, pivot + .055), f @ Vector((s * .04, -.005, -.03)), .009, 'titanium', 8)
        service_lines(p, plate, contour, pivot, y_inj, side + math.pi, .8, r_ch=.112, drain=False, pump_at=f @ Vector((.03, .0, .034)), band=split)
        for s in (-1, 1):
            sensor(p, f @ Vector((s * .085, 0, .085)), f @ Vector((s * .085, 0, 0)), .8, [f @ Vector((s * .05, .02, .09)), f @ Vector((s * .02, .01, .049))])
    for s in (-1, 1):
        a = side + s * math.radians(66)
        c = ring(a, .44, .36)
        bottle(p, c, .098, 'carbon', plate(a, .44).y)
        if p.fine:
            b = a + s * .26
            p.line([c - Vector((0, .11, 0)), c - Vector((0, .15, 0)), ring(b, .54, .24), ring(b, .54, .42), plate(b, .54)], .005, 'steel', clamps=0, bend=.035, ends=('nut', 'gland'))
            p.stubs.append((plate(b, .54), .005))
    gimbal_actuators(p, plate, contour, [side + math.radians(135), side + math.radians(225)], .5, .06, .024, k=.8, arm=.05)
    thrust_frame(p)
    return p


# ---------------------------------------------------------------- staged combustion, 2.5 m
def engine_sea_large(ident='engineSeaLarge', level=0, D=2.5, H=2.4):
    p = Hero(ident, (D, H, D), 'EngineMount', level)
    p.thrift, p.fewer, p.cull = .5, .6, True
    k = 1.7
    top, pivot, y0 = H / 2, .15 * H, -H / 2
    plate = thrust_section(p, D, top, .17, (.37, .25, .93), spokes=16, bolts=48)
    rt = .19
    contour = bell_contour(pivot, rt, y0, 1.0, 19, entry=40, exit=9)
    chamber = [(pivot, rt), (pivot + .03, rt + .005), (pivot + .11, .265), (pivot + .15, .285), (pivot + .24, .285)]
    y_inj = chamber[-1][0]
    ends = [math.radians(35), math.radians(215)]
    nozzle(p, pivot, contour, .02, chamber, [.12, -.08, -.28, -.47, -.66, -.84], band_h=.02, band_w=.019, lip=.01, heat=spread(p, contour, y0, 0, 0, pivot, .3, 1.7), n=80, tubes='tubes400')
    with p.node(N):
        dome(p, y_inj, .285, .95, .25, 1.55, bolts=36)
        ym, ya = .22, -1.12
        rm, ra = at_height(contour, ym), at_height(contour, ya)
        p.torus(rm + .03, .045, ym, 'cast', p.seg(72), p.seg(12))
        p.torus(ra + .022, .034, ya, 'steel', p.seg(80), p.seg(10))
        p.torus(.305, .024, y_inj - .05, 'nickel', p.seg(56), p.seg(8))
        # Hot gas manifold: a ring on the injector that both turbines feed.
        yh = y_inj + .085
        with p.tone(heat=.4):
            p.torus(.3, .062, yh, 'hot', p.seg(56), p.seg(12))
        for i, a in enumerate(ends):
            # Pump hung head down: turbine above, at the manifold's height, its inlet below.
            s = 1.8 if i == 0 else 1.6
            f = polar(a, .74, .84) @ turn('X', math.pi)
            with p.at(f):
                P, inlet = ports_of(p, turbopump(p, s, .5))
            # Hot gas: one swept elbow from the turbine's dish into the manifold, a flange at either end.
            with p.tone(heat=lambda v: .42 + .2 * min(1, max(0, (math.hypot(v.x, v.z) - .3) / .4))):
                out_ = f @ Vector((0, -.034 * s, 0))
                run = p.pipe([out_, ring(a, .74, .985), ring(a, .52, .93), ring(a, .3, yh)], .066, 'hot', p.seg(24), .15, ('port', 'flange'), bolts=14)
                gores(p, run, [.07, .07], .09)
            q, d = P['inlet']
            c, head = burner(p, q, d, s * .95, Vector((0, -1, 0)))
            # Feed: from the base plate down outside the pump, a swept elbow, up into the inlet from below.
            sg = 1 if i == 0 else -1
            rd = .053 * s
            b = a + sg * .56
            foot = plate(b, .96)
            low = inlet.y - .15
            mat = 'foilSilver' if i == 0 else 'ceramic'
            run = p.pipe([inlet, Vector((inlet.x, low, inlet.z)), ring(b, .96, low), ring(b, .96, foot.y - .2)], rd, mat, p.seg(26), rd * 3, ('port', 'in'), bolts=14)
            for t in (.35, .5, .66, .82) if p.fine else ():
                q, d = walk(run, length_of(run) * t)
                p.lathe([(-.012, rd), (-.012, rd + .004, .001), (.012, rd + .004, .001), (.012, rd)], 'steel', 22, (False, False), along(d, q))
            feed(p, ring(b, .96, foot.y - .2), foot.y, rd, 4)
            q, d = walk(run, length_of(run) * .58)
            p.tube(q, ring(b, at_height(contour, .02) * .96, .02), .014, 'titanium', 8, ('lug', 'lug'))
            # Discharges: both leave towards the engine; fuel down to the coolant manifold, oxidiser to the injector.
            q, d = P['fuel']
            bend_ = q + d * .16
            r_ = .026 * s
            run = p.pipe([q, bend_, ring(azimuth(bend_), rm + .034, ym + .012)], r_, 'cast', p.seg(18), r_ * 3.4, ('port', 'weld'))
            valve_in(p, run, r_, lambda v: ring(azimuth(v) + .5, 1, 0))
            q, d = P['lox']
            r_ = .03 * s
            bend_ = q + d * .14
            aa = azimuth(bend_)
            run = p.pipe([q, bend_ + d * .02, ring(aa, .3, y_inj - .05)], r_ * .8, 'foilSilver', p.seg(18), r_ * 2.6, ('port', 'weld'))
            valve_in(p, run, r_ * .8, lambda v: ring(azimuth(v) - .5, 1, 0))
            pump_arms(p, a, (y_inj - .09, .4), (.3, .24), .74, .017)
            for t, y in ((1.2, .24), (2.3, .15), (1.7, .194), (.8, .084)):
                sensor(p, on(f, s, t, .14, y), on(f, s, t, .05, y), 1.3, [on(f, s, t + .2, .16, y + .015), on(f, s, 1.95, .13, .2), on(f, s, 1.95, .085, .194)])
            junction_box(p, f, s, 1.95, .194)
        # Coolant downcomers: three pipes down the bell, each forking into the manifold at the lip.
        for a in angles(3, math.radians(95)):
            off = .064
            run = [ring(a, rm + .03, ym)] + [ring(a, at_height(contour, y) + off, y) for y in (.13, .02, -.1, -.25, -.4, -.55, -.7, -.82)]
            path = p.pipe(run + [ring(a, at_height(contour, -.95) + off, -.95)], .034, 'steel', p.seg(14), .12, ('weld', 'in'))
            p.sphere(tuple(ring(a, at_height(contour, -.95) + off, -.95)), (.052, .05, .05), 'cast', p.seg(18), p.seg(10))
            for s in (-1, 1):
                p.pipe([ring(a, at_height(contour, -.95) + off, -.95), ring(a + s * .16, at_height(contour, -1.0) + off, -1.0), ring(a + s * .24, ra + .03, ya + .004)], .026, 'steel', p.seg(12), .08, ('weld', 'weld'))
            for y in (.02, -.375, -.75):
                rb = at_height(contour, y)
                q = ring(a, rb + off, y)
                ax = (ring(a, at_height(contour, y - .05), y - .05) - ring(a, rb, y)).normalized()
                p.lathe([(-.016, .034), (-.016, .038, .001), (.016, .038, .001), (.016, .034)], 'titanium', 16, (False, False), along(ax, q))
                if p.fine:
                    for s in (-1, 1):
                        p.tube(q + ring(a + math.pi / 2, s * .036, 0), ring(a + s * .12 / rb, rb - .01, y), .008, 'titanium', 6, ('in', 'lug'))
        service_lines(p, plate, contour, pivot, y_inj, math.radians(125), k, r_ch=.3, drain=False, pump_at=on(polar(ends[0], .74, .84) @ turn('X', math.pi), 1.8, 1.95, .1, .194), band=-.08)
    gimbal_actuators(p, plate, contour, [math.radians(125 - 42), math.radians(125 + 48)], .98, .02, .05, k=1.65, arm=.05)
    thrust_frame(p)
    return p


# ---------------------------------------------------------------- hydrogen gas-generator engine, 2.5 m
def engine_vac_large(ident='engineVacLarge', level=0, D=2.5, H=3.0):
    p = Hero(ident, (D, H, D), 'EngineMount', level)
    p.thrift, p.fewer, p.cull = .52, .6, True
    k = 1.75
    top, pivot, y0 = H / 2, .15 * H, -H / 2
    yn = top - .18 - .05 * D
    plate = thrust_section(p, D, top, .18, (.17 * D, .1 * D, yn), spokes=16, bolts=48, finish='foilGold')
    rt, r_ch, collar_y = .16, .24, -.2
    contour = bell_contour(pivot, rt, y0, 1.175, 20, entry=43, exit=7)
    chamber = [(pivot, rt), (pivot + .026, rt + .005), (pivot + .115, r_ch * .92), (pivot + .16, r_ch), (pivot + .33, r_ch)]
    y_inj = chamber[-1][0]
    a0 = math.radians(38)
    glow = spread(p, contour, y0, 0, 0, pivot, .2, k)
    nozzle(p, pivot, contour, .019, chamber, [.16, -.45, -.72, -.98, -1.24], band_h=.019, band_w=.019, lip=.01, n=80, tubes='tubes400', heat=lambda v: max(glow(v), .5 * math.exp(-((v.y - collar_y + .1) / .12) ** 2)))
    y_p = pivot - .035
    with p.node(N):
        dome(p, y_inj, r_ch, yn + .02, .1 * D, k, bolts=32)
        ym = pivot - .17
        rm = at_height(contour, ym)
        p.torus(rm + .03, .042, ym, 'nickel', p.seg(72), p.seg(10))
        p.torus(r_ch + .02, .024, y_inj - .05, 'nickel', p.seg(56), p.seg(8))
        F, PP = {}, {}
        for i, (a, s, rp) in enumerate(((a0, 1.95, .75), (a0 + math.pi, 1.65, .73))):
            f = polar(a, rp, y_p)
            with p.at(f):
                P, inlet = ports_of(p, turbopump(p, s, .5))
            F[i], PP[i] = (f, s, a, rp), P
            feed(p, inlet, plate(a, rp).y, .053 * s, 4, pipe=.45, pipe_m='ceramic')
            pump_arms(p, a, (y_inj - .1, pivot + .04), (r_ch, rt), rp, .02)
            q, d = P['lox']
            bend_ = q + d * .14
            if i == 0:
                b = azimuth(bend_)
                run = p.pipe([q, bend_, ring(b - .1, .5, ym + .22), ring(b - .1, rm + .032, ym + .006)], .03 * s, 'ceramic', p.seg(18), .15, ('port', 'weld'))
                valve_in(p, run, .03 * s, lambda v: ring(azimuth(v) - .6, 1, 0))
            else:
                run = p.pipe([q, bend_, Vector((0, y_inj + .1, 0))], .03 * s, 'foilSilver', p.seg(18), .15, ('port', 'flange'))
                valve_in(p, run, .03 * s, (0, 1, 0))
            # The other scroll of each pump: the fuel pump's second stage feeds the first, the oxidiser pump's boosts itself.
            q, d = P['fuel']
            b = azimuth(q + d * .12)
            p.pipe([q, q + d * .12, ring(b, .42, y_inj - .05), ring(b, r_ch + .02, y_inj - .05)], .024 * s, 'cast', p.seg(16), .1, ('port', 'weld'))
            for t, y in ((1.2, .24), (2.1, .15), (1.6, .194), (.7, .084)):
                sensor(p, on(f, s, t, .14, y), on(f, s, t, .05, y), 1.3, [on(f, s, t + .2, .16, y + .015), on(f, s, 1.9, .13, .2), on(f, s, 1.9, .085, .194)])
            junction_box(p, f, s, 1.9, .194)
        f, s, a, rp = F[0]
        q, d = PP[0]['inlet']
        c, head = burner(p, q, d, s)
        if p.fine:
            tap = on(f, s, 2.6, .086, .24)
            p.line([head, head + Vector((0, .07, 0)), on(f, s, 2.6, .086, .33), tap], .012, 'steel', clamps=0, bend=.04)
        # Crossover: the first turbine's gas goes round the chamber to the second, over a bellows in the middle.
        b, s2, rb = F[1][2], F[1][1], F[1][3]
        r_x = .062
        with p.tone(heat=.42):
            leave = f @ Vector((0, -.034 * s, 0))
            y_x = leave.y - .17
            arrive, d2 = PP[1]['inlet']
            riser = arrive + d2 * .36
            b_x = azimuth(riser)
            around = arc(a + .42, (b_x if b_x > a else b_x + TAU) - .22, .66, y_x, r1=max(.66, math.hypot(riser.x, riser.z)), steps=6)
            run = p.pipe([leave, Vector((leave.x, y_x, leave.z)), *around, Vector((riser.x, arrive.y - .02, riser.z)), arrive], r_x, 'hot', p.seg(18), .14, ('port', 'port'), bolts=12)
            gores(p, run, [r_x, r_x], .26)
            q, t = walk(run, length_of(run) * .5)
        p.bellows(q - t * .07, q + t * .07, r_x * 1.02, 'steel', 5, .2)
        with p.tone(heat=.58):
            leave = F[1][0] @ Vector((0, -.034 * s2, 0))
            rc = at_height(contour, collar_y)
            p.flange_pair(leave - Vector((0, .012, 0)), (0, -1, 0), .095, 'steel', 14)
            exhaust_collar(p, contour, collar_y, .034, .1, b + .36, 1.82 * math.pi, [leave, leave - Vector((0, .1, 0)), ring(b + .05, rc + .1, collar_y + .12)])
        # Start bottle: wound shell between two polar bosses, two straps to its cradle, its valve and line to the turbine.
        a = a0 + math.radians(98)
        rs = .175
        c = ring(a, .72, y_inj + .04)
        p.sphere(tuple(c), (rs, rs, rs), 'carbon', p.seg(36), p.seg(20))
        for sg in (-1, 1):
            p.lathe([(rs * .92, rs * .36), (rs * .985, rs * .3), (rs * 1.01, rs * .15), (rs * 1.16, rs * .15, .002), (rs * 1.16, 0)], 'aluminium', p.seg(18), (False, True), move(*c) @ turn('X', 0 if sg > 0 else math.pi))
        for t in (-.42, .42):
            y = rs * t
            r_ = math.sqrt(rs * rs - y * y)
            p.lathe([(y - .012, r_ - .012 * abs(t)), (y - .012, r_ + .008, .001), (y + .012, r_ + .008, .001), (y + .012, r_ - .012 * abs(t))], 'steel', p.seg(36), (False, False), move(*c))
            for s_ in (-1, 1):
                p.tube(ring(a + s_ * .42, r_ch * .85, y_inj + y * .6), c + ring(a + math.pi - s_ * .7, r_ * .96, y), .013, 'titanium', 8)
        plate_tag(p, c + ring(a, rs + .001, 0), ring(a, 1, 0), (0, 1, 0), .06, .04)
        if p.fine:
            tgt, dt = PP[0]['inlet']
            up_ = c + Vector((0, rs * 1.16, 0))
            fr = F[0][0]
            tap = on(fr, s, 2.3, .078, .084)
            p.line([up_, up_ + Vector((0, .07, 0)), ring(a - .45, .7, up_.y + .06), ring(a - .75, .72, y_p + .35), on(fr, s, 2.3, .2, .1), tap], .014, 'steel', clamps=0, bend=.08)
        service_lines(p, plate, contour, pivot, y_inj, a0 + math.radians(262), k, r_ch=r_ch + .01, pump_at=on(F[0][0], F[0][1], 1.9, .08, .194), band=.16)
    gimbal_actuators(p, plate, contour, [a0 + math.radians(142), a0 + math.radians(232)], .4 * D, pivot - .4, .049, k=.95 * k, arm=.05)
    thrust_frame(p)
    return p


# ---------------------------------------------------------------- four chambers round one turbopump, 3.75 m
def engine_vac_xl(ident='engineVacXL', level=0, D=3.75, H=4.5):
    p = Hero(ident, (D, H, D), 'EngineMount', level)
    p.thrift, p.fewer, p.cull = .5, .6, True
    k = 2.4
    top, pivot, y0 = H / 2, .15 * H, -H / 2
    yn = 1.62
    plate = thrust_section(p, D, top, .24, (.17 * D, .1 * D, yn), spokes=20, bolts=60, finish='foilGold')
    rc, yt = .93, .72  # circle of the chambers, height of their throats
    rt, r_ch, split = .125, .185, -.42
    contour = bell_contour(yt, rt, y0, .775, 18, entry=44, exit=6)
    chamber = [(yt, rt), (yt + .02, rt + .004), (yt + .09, r_ch * .92), (yt + .13, r_ch), (yt + .27, r_ch)]
    y_inj = chamber[-1][0]
    arms = angles(4, math.radians(45))
    warm = lambda v: max(.35 * math.exp(-((v.y - yt) / .09) ** 2), .6 * math.exp(-((v.y - split) / .16) ** 2) if v.y < split else .2 * math.exp(-((v.y - split) / .1) ** 2))
    with p.node(N):
        s = 3.1
        f = Matrix.Translation((0, .2, 0)) @ turn('Y', math.radians(0))
        with p.at(f):
            P, pump_top = ports_of(p, turbopump(p, s, .5))
        # Thrust frame: a hub under the boot, four tapered box arms out to the chambers' heads.
        p.lathe([(1.42, .21), (1.43, .3, .01), (1.5, .33, .01), (1.6, .36, .01), (1.63, .36)], 'cast', p.seg(48), (False, False))
        p.lathe([(1.42, .15), (1.42, .21)][::-1], 'cast', p.seg(48), (False, False))
        p.bolts(.3, 1.43, 24, 'steel', .012, up=-1)
        p.lathe([(pump_top.y, .053 * s), (1.45, .053 * s)], 'foilSilver', p.seg(28), (False, False))
        p.flange_pair(pump_top, (0, 1, 0), .053 * s, 'steel', 16)
        ring_o, ring_f = 1.2, .78  # heights of the oxidiser and fuel ring mains
        ro, rf = .5, .52
        p.torus(ro, .06, ring_o, 'foilSilver', p.seg(64), p.seg(12))
        p.torus(rf, .052, ring_f, 'cast', p.seg(64), p.seg(12))
        for j, a in enumerate(arms):
            with p.at(move(rc * math.cos(a), 0, rc * math.sin(a)) @ turn('Y', -a)):
                nozzle(p, yt, contour, .014, chamber, [.42, .1, -.18, -.95, -1.55], band_h=.015, band_w=.015, split=split, tubes='nickel', ext='niobium', lip=.008, n=48, heat=warm)
                dome(p, y_inj, r_ch, y_inj + .19, .1, 1.15, bolts=20)
                rj = at_height(contour, split)
                p.lathe([(split - .02, rj), (split - .02, rj + .035, .003), (split - .002, rj + .035, .003), (split - .002, rj + .02), (split + .002, rj + .02), (split + .002, rj + .032, .003), (split + .02, rj + .03, .003), (split + .02, rj - .006)], 'steel', p.seg(48), (False, False))
                p.bolts(rj + .024, split - .02, 28, 'steel', .009, up=-1)
                rm = at_height(contour, .5)
                p.torus(rm + .022, .032, .5, 'nickel', p.seg(44), p.seg(10))
                # Weld columns of the skirt's four panels, a stiffening lattice only near the joint.
                for b in angles(4, .4) if p.fine else ():
                    with p.tone(heat=lambda v: min(1, warm(v) + .1)):
                        p.strip([ring(b, at_height(contour, y) - .001, y) for y in (split - .03, -.6, -.8, -.95, -1.2, -1.55, -1.9, -2.2)], .02, .0035, 'niobium', [(math.cos(b), .2, math.sin(b))] * 8, taper=False)
            # Arm of the frame, bolted to the head; ducts from the two ring mains.
            head = ring(a, rc, y_inj + .2)
            root = ring(a, .3, 1.53)
            with p.at(frame_between(root, head - root, (0, 1, 0))):
                L = (head - root).length
                w0, w1, h0, h1 = .2, .12, .16, .1
                rings_ = [[(x * w, y, z * h) for x, z in rounded_rect(1, 1, .16, 2)] for y, w, h in ((-.03, w0, h0), (L * .5, (w0 + w1) / 2, (h0 + h1) / 2), (L + .07, w1, h1))]
                p.loft(rings_, 'aluminium')
                for t in (.22, .42, .62) if p.fine else ():
                    for sx in (-1, 1):
                        wx = (w0 + (w1 - w0) * t) / 2
                        p.lathe([(0, .036), (.0015, .036, .001), (.0015, .026), (.0005, .026), (.0005, 0)], 'interior', 14, (False, True), move(sx * wx, L * t, 0) @ turn('Z', -sx * math.pi / 2))
            o = ring(a, rc, 0)
            for sgn, r_, r0, y1, target, mat in ((1, .046, ro, ring_o, Vector((o.x, y_inj + .07, o.z)), 'foilSilver'), (-1, .04, rf, ring_f, None, 'cast')):
                b = a + sgn * .3
                if target is None:
                    aim = o + (ring(b, r0, 0) - Vector((o.x, 0, o.z))).normalized() * (rm + .022)
                    end_ = Vector((aim.x, .505, aim.z))
                    run = p.pipe([ring(b, r0, y1), ring(b, r0 + .12, y1), Vector((aim.x, .62, aim.z)), end_], r_, mat, p.seg(16), .13, ('weld', 'weld'))
                else:
                    run = p.pipe([ring(b, r0, y1), ring(b, r0 + .16, y1), target], r_, mat, p.seg(16), .14, ('weld', 'flange'))
                    if j % 2 == 0:
                        valve_in(p, run, r_, (0, 1, 0))
                # Thermocouple and pressure pick-ups, their leads to the arm.
            sensor(p, ring(a - .28, rc - .16, y_inj - .06), Vector((o.x, y_inj - .06, o.z)), 1.6, [ring(a - .2, rc - .22, y_inj + .06), ring(a, rc * .7, y_inj + .3), ring(a, rc * .7, y_inj + .42)])
        # Discharges into the ring mains; both leave the pump on tangents.
        q, d = P['lox']
        run = p.pipe([q, q + d * .16, ring(azimuth(q + d * .3) , ro, ring_o - .01)], .03 * s, 'foilSilver', p.seg(20), .2, ('port', 'weld'))
        q, d = P['fuel']
        run = p.pipe([q, q + d * .16, ring(azimuth(q + d * .3), rf, ring_f + .01)], .026 * s, 'cast', p.seg(20), .2, ('port', 'weld'))
        q, d = P['inlet']
        c, head = burner(p, q, d, s * .85, Vector((0, 1, 0)))
        # Turbine exhaust: down the middle between the four skirts, a small nozzle of its own.
        leave = f @ Vector((0, -.034 * s, 0))
        with p.tone(heat=lambda v: min(.85, .45 + .4 * max(0, -v.y / 1.4)), soot=lambda v: .4 * max(0, (-1.2 - v.y) / .3)):
            p.flange_pair(leave - Vector((0, .016, 0)), (0, -1, 0), .14, 'steel', 18)
            yy = [leave.y, .0, -.35, -.4, -.45, -.75, -1.0, -1.2, -1.42]
            rr = [.14, .14, .14, .115, .115, .15, .185, .205, .22]
            p.taper([(0, y, 0) for y in yy], rr, 'hot', p.seg(32), (False, False))
            gores(p, [Vector((0, y, 0)) for y in yy], rr, .3)
            p.lathe([(-1.42, .212), (-1.42, .222, .002), (-1.405, .228, .003), (-1.38, .216)], 'hot', p.seg(32), (False, False))
        with p.tone(heat=.6, soot=.85):
            p.lathe([(-1.42, .212), (-1.1, .185), (-1.1, 0)], 'hot', p.seg(32), (False, False))
        for a in arms:
            for y in (-.05,):
                p.tube(ring(a + math.pi / 4, .135, y), ring(a, rc - at_height(contour, .12) * .98, .12), .022, 'titanium', 8)
        # Tie ring that holds the four throats against each other.
        for a0, a1 in zip(arms, arms[1:] + arms[:1]):
            u, v = ring(a0, rc, .62), ring(a1, rc, .62)
            w = (v - u).normalized()
            r_ = at_height(contour, .62)
            p.tube(u + w * r_ * .95, v - w * r_ * .95, .026, 'titanium', 10)
        # Services along two of the arms, the controller on the pump's spacer side.
        c4 = control_box(p, math.radians(90), .3, .98, 1.7)
        if p.fine:
            up = Vector((0, 1, 0))
            for (j, e), a in zip(((0, c4[0]), (2, c4[2])), (math.radians(118), math.radians(62))):
                g = plate(a, .9)
                p.harness([e, e + up * .1, ring(a, .75, 1.75), ring(a, .9, g.y - .2), g], .015, ends=('plug', 'gland'), clamps=0)
                p.stubs.append((g, .015))
            for a, r_ in ((math.radians(200), .02), (math.radians(208), .013), (math.radians(214), .013)):
                g = plate(a, .95)
                p.pipe([g, ring(a, .95, g.y - .22), ring(a, .7, 1.45), ring(a, .33, 1.5)], r_, 'braid' if r_ > .015 else 'steel', 8, .12, ('gland', 'nut'))
                p.stubs.append((g, r_))
            for t, y in ((1.2, .24), (2.1, .15), (1.6, .194), (.7, .084)):
                sensor(p, on(f, s, t, .135, y), on(f, s, t, .05, y), 1.8, [on(f, s, t + .15, .15, y + .01), on(f, s, 1.35, .115, .2), on(f, s, 1.35, .085, .194)])
            junction_box(p, f, s, 1.35, .194)
    # Actuators push on the thrust frame's arms, not on a bell.
    for i, a in enumerate((math.radians(135), math.radians(225))):
        foot = plate(a, 1.52)
        fix = foot + Vector((0, -.14, 0))
        tangent, out = ring(a + math.pi / 2, 1, 0), ring(a, 1, 0)
        pin = ring(a, rc + r_ch + .16, y_inj - .13)
        p.clevis(fix, tangent, (0, -1, 0), .085, .1, 'aluminium', base=.14)
        p.stubs.append((foot, .07))
        with p.node(N):
            p.clevis(pin, tangent, out, .085, .09, 'steel', base=.15)
        p.actuator(fix, pin, .062, 'Actuator%d' % i)
    thrust_frame(p)
    return p


# ---------------------------------------------------------------- the 3.75 m sea-level engine
def engine_sea_xl(ident='engineSeaXL', level=0, D=3.75, H=3.6):
    p = Hero(ident, (D, H, D), 'EngineMount', level)
    p.thrift, p.fewer, p.cull = .5, .6, True
    k = 2.7
    top, pivot, y0 = H / 2, .15 * H, -H / 2
    plate = thrust_section(p, D, top, .25, (.62, .42, 1.4), spokes=20, bolts=60)
    rt = .345
    # (As wide as its base allows: one engine has to fill it.)
    contour = bell_contour(pivot, rt, y0, 1.60, 20, entry=38, exit=10)
    chamber = [(pivot, rt), (pivot + .04, rt + .004), (pivot + .18, .44), (pivot + .23, .455), (pivot + .4, .455)]
    y_inj = chamber[-1][0]
    collar_y, split = -.62, -.74
    a0 = math.radians(38)
    rc = at_height(contour, collar_y)
    nozzle(p, pivot, contour, .026, chamber, [.33, .1, -.12, -.33], band_h=.026, band_w=.026, split=split, ext='niobium', lip=.014, n=88, tubes='tubes400',
           heat=lambda v: max(.35 * math.exp(-((v.y - pivot) / .12) ** 2), .55 * math.exp(-((v.y - split) / .2) ** 2)))
    rnd = random.Random(7)
    with p.node(N):
        dome(p, y_inj, .455, 1.42, .42, 2.3, bolts=44)
        # Shingles of the film-cooled extension: rows of overlapping plates, each with a rolled lip, a slip gap, a tone of
        # its own and three fasteners; sooty towards the lip.
        rows = [split - .02 - i * .205 for i in range(5)]
        count = 24
        for i, y in enumerate(rows):
            y2 = max(y - .222, y0 + .045)
            r1, r2 = at_height(contour, y), at_height(contour, y2)
            for j in range(count if p.fine else 0):
                a = TAU * (j + (i % 2) * .5) / count
                w = math.pi / count * .965
                tone_ = rnd.random()
                rowsoot = .06 + .3 * i / 4 + .12 * tone_
                heat_ = .5 * math.exp(-(i / 1.1) ** 2) + .16 * rnd.random()
                with p.tone(heat=heat_, soot=rowsoot):
                    rr = []
                    for t, lift in ((0, .003), (.5, .0105), (.94, .0165), (.985, .022), (1.0, .016)):
                        yy, r = y + (y2 - y) * t, r1 + (r2 - r1) * t
                        rr.append([ring(a + w * u, r + lift, yy) for u in (-1, -.33, .33, 1)])
                    verts = [q for row in rr for q in row]
                    p.add(verts, [(4 * m + n_, 4 * m + n_ + 1, 4 * m + n_ + 5, 4 * m + n_ + 4) for m in range(4) for n_ in range(3)], 'niobium', flip=False)
                for u in (-.7, 0, .7):
                    p.bolt(along(ring(a, 1, .18), ring(a + w * u, r1 + .004 + (r2 - r1) * .08, y + (y2 - y) * .08)), .008)
            with p.tone(heat=.2, soot=.3 + .1 * i):
                p.lathe([(y2, r2 + .0005), (y, r1 + .0005)], 'niobium', p.seg(88), (False, False))
        ym = .42
        rm = at_height(contour, ym)
        p.torus(rm + .045, .062, ym, 'cast', p.seg(72), p.seg(12))
        p.torus(.49, .045, y_inj - .1, 'cast', p.seg(64), p.seg(12))
        rp, s, y_p = 1.16, 3.1, .33
        f = polar(a0, rp, y_p)
        with p.at(f):
            P, inlet = ports_of(p, turbopump(p, s, .45))
        feed(p, inlet, plate(a0, rp).y, .053 * s, 4)
        # Both propellants part behind the pump: a Y piece on each port, two high ducts into the dome, two low ones to the
        # injector's fuel manifold.
        for name, r_, fork, ends_, mat in (('lox', .03 * s, .16, [(1.05, y_inj + .13), (-.25, y_inj + .13)], 'foilSilver'), ('fuel', .026 * s, .16, [(-.95, y_inj - .1), (.2, y_inj - .1)], 'cast')):
            q, d = P[name]
            c = q + d * fork
            p.pipe([q, c], r_ * 1.05, mat, p.seg(22), 0, ('port', 'weld'), bolts=12)
            p.sphere(tuple(c), (r_ * 1.45, r_ * 1.35, r_ * 1.45), 'cast', p.seg(26), p.seg(14))
            for j, (da, y) in enumerate(ends_):
                a = a0 + da
                into = Vector((0, y, 0)) if name == 'lox' else ring(a, .49, y)
                near = ring(a, .72, y)
                if j:
                    run = p.pipe([c, into if name == 'lox' else into], r_ * .8, mat, p.seg(20), .25, ('weld', 'flange' if name == 'lox' else 'weld'))
                else:
                    mid = [ring(a0 + da * .62, .98 if name == 'lox' else .9, c.y + (y - c.y) * .55), ring(a, .8, y)]
                    run = p.pipe([c, *mid, into], r_ * .8, mat, p.seg(20), .26, ('weld', 'flange' if name == 'lox' else 'weld'))
                    valve_in(p, run, r_ * .8, (0, 1, 0) if name == 'lox' else (lambda v: ring(azimuth(v), 1, 0)), where=(.2, .9))
        q, d = P['inlet']
        c, head = burner(p, q, d, s * .95)
        if p.fine:
            tap = on(f, s, 2.6, .086, .24)
            p.line([head, head + Vector((0, .1, 0)), on(f, s, 2.6, .086, .325), tap], .018, 'steel', clamps=0, bend=.06)
        # Turbine exhaust through the heat exchanger, a banded can with its own inlet and outlet pipes, into the collar.
        with p.tone(heat=lambda v: min(.8, .4 + .4 * max(0, (.3 - v.y) / .8))):
            head_ = f @ Vector((0, -.034 * s, 0))
            foot = ring(a0, rc + .25, collar_y + .3)
            axis = (foot - head_).normalized()
            L = (foot - head_).length
            g = along(axis, head_)
            p.lathe([(0, .16), (L * .08, .165), (L * .2, .24, .02), (L * .8, .24, .02), (L * .93, .195), (L, .195)], 'hot', p.seg(36), (False, False), g)
            for u in (.26, .42, .58, .74) if p.fine else (.36, .66):
                p.lathe([(L * u - .014, .238), (L * u - .014, .254, .003), (L * u + .014, .254, .003), (L * u + .014, .238)], 'steel', p.seg(36), (False, False), g)
            p.flange_pair(head_ + axis * .02, axis, .16, 'steel', 20)
            p.flange_pair(head_ + axis * L * .97, axis, .195, 'steel', 20)
            exhaust_collar(p, contour, collar_y, .06, .19, a0 + .4, 1.8 * math.pi, [foot, foot + axis * .1, ring(a0 + .05, rc + .16, collar_y + .05)], n=18, steps=50, saddles=10)
        if p.fine:
            for t, y1 in ((.35, 1.0), (.65, .8)):
                q = g @ Vector((0, L * t, .2))
                o_ = (g.to_3x3() @ Vector((1, 0, 0))).normalized()
                if o_.dot(ring(a0 + math.pi / 2, 1, 0)) < 0:
                    o_ = -o_
                q = g @ Vector((0, L * t, 0))
                b = a0 + .42
                up = plate(b + (y1 - .8) * .3, 1.42)
                p.line([q, q + o_ * .36, Vector((up.x, q.y + .1, up.z)), up], .024, 'braid', n=8, clamps=0, bend=.13, ends=('nut', 'gland'))
                p.stubs.append((up, .024))
        pump_arms(p, a0, (y_inj - .02, pivot + .06), (.5, .37), rp, .034)
        for t, y in ((1.2, .24), (2.1, .15), (1.6, .194), (.7, .084)):
            sensor(p, on(f, s, t, .135, y), on(f, s, t, .05, y), 1.8, [on(f, s, t + .15, .15, y + .01), on(f, s, 1.9, .115, .2), on(f, s, 1.9, .085, .194)])
        junction_box(p, f, s, 1.9, .194)
        service_lines(p, plate, contour, pivot, y_inj, a0 + math.pi, k, r_ch=.47, drain=False, pump_at=on(f, s, 1.9, .08, .194), band=.1)
        # Prevalve bottles beside the dome, on brackets.
        for sg in (-1, 1):
            a = a0 + math.pi + sg * 1.02
            c = ring(a, .84, 1.0)
            r_ = .14
            p.sphere(tuple(c), (r_, r_, r_), 'white', p.seg(30), p.seg(16))
            p.lathe([(-.014, r_ * .99), (-.014, r_ * 1.03, .002), (.014, r_ * 1.03, .002), (.014, r_ * .99)], 'steel', p.seg(30), (False, False), move(*c))
            p.lathe([(r_ * .95, r_ * .28), (r_ * 1.03, r_ * .26, .002), (r_ * 1.03, r_ * .14), (r_ * 1.2, r_ * .14, .002), (r_ * 1.2, 0)], 'steel', p.seg(14), (False, True), move(*c))
            for da in (-.16, .16):
                p.tube(ring(a + da, .46, y_inj + .03), c + ring(a + math.pi - da * 5, r_ * .98, -.02), .016, 'titanium', 8)
            if p.fine:
                b = a + sg * .2
                p.line([c + Vector((0, r_ * 1.2, 0)), c + Vector((0, r_ * 1.2 + .08, 0)), ring(b, .55, y_inj + .22), ring(b, .3, y_inj + .19)], .012, 'steel', clamps=0, bend=.07)
    gimbal_actuators(p, plate, contour, [a0 + math.radians(135), a0 + math.radians(225)], 1.5, .1, .078, k=2.5, arm=.05)
    thrust_frame(p)
    return p


# The cluster engine is the 1.25 m gas generator engine built small: five of them in one base.
Hero.SHRINK['engineCluster'] = .48
Hero.LEAN.add('engineCluster')
BUILDERS = {'engineCluster': engine_sea_medium, 'engineSeaMedium': engine_sea_medium, 'engineVacMedium': engine_vac_medium, 'engineSeaSmall': engine_sea_small,
            'engineVacSmall': engine_vac_small, 'engine': engine_service, 'engineSeaLarge': engine_sea_large, 'engineVacLarge': engine_vac_large,
            'engineSeaXL': engine_sea_xl, 'engineVacXL': engine_vac_xl}
build_all({ident: (lambda i, l, f=f: f(i, l)) for ident, f in BUILDERS.items()})
