"""Nemonaut original modular parts (the 1.25 m family, aircraft, rover and marine parts).
Run with  blender --background --python assets-source/generate_parts.py
Design coordinates are metres, +Y nose/up, +X starboard; the GLBs use those coordinates.
NEMONAUT_ONLY=tank,wing limits the run to some parts; NEMONAUT_PREVIEW=1 also renders the contact sheets.
The 3x-7x aircraft and marine parts are scaled copies of these: after changing a part here, run
generate_large_vehicles.py and generate_transport_aircraft.py as well.
"""
import os, sys, json
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from nemonaut_kit import *
from nemonaut_family import *

reset_scene()
ONLY = set(filter(None, os.environ.get('NEMONAUT_ONLY', '').split(',')))
parts = {}


def part(ident):
    """Registers a builder: a function returning the finished Part."""
    def register(fn):
        if not ONLY or ident in ONLY:
            parts[ident] = fn().export()
        return fn
    return register


@part('tank')
def tank():
    return build_tank('tank', 1.25, 2)


@part('capsule')
def capsule():
    p = Part('capsule', (1.25, 1.3, 1.25))
    n = 48
    # Heat-shield skirt (flat mating face), separation ring, conical pressure shell, docking tunnel.
    p.lathe([(-.65, .6), (-.632, .625), (-.585, .625), (-.575, .615)], black, n, (True, False))
    p.lathe([(-.575, .615), (-.575, .619), (-.556, .619), (-.556, .612)], silver, n, (False, False))
    wall = [(-.556, .612), (-.5, .612, .04), (.385, .345)]
    p.lathe(wall, white, n, (False, False))
    p.lathe([(.385, .345), (.43, .328, .02), (.5, .2985)], orange, n, (False, False))
    # The tunnel ends in the family's 0.625 m stack flange: parachute, small tank and small port mate with it.
    p.lathe([(.5, .2985), (.613, .2985)], white, n, (False, False))
    p.flange(.65, .3125, silver, .025, 1, 32, .2985, 12, dark)
    cone = Rev([(-.5, .612), (.385, .345)])
    front = math.pi / 2
    for side in (-1, 1):
        p.window(cone, front + side * math.radians(27), .13, .2, .25, dark, blue, corner=.05)
        # Thruster pods: a pair of canted nozzles in a dark scuff plate, on four sides.
        for turn_ in (0, math.pi):
            theta = front + side * math.radians(64) + turn_
            p.pad(cone, theta, -.33, .19, .13, dark, lift=.01, corner=.03)
            for offset in (-.045, .045):
                point, normal, su, _ = surface_frame(cone, theta + offset / .55, -.33)
                p.lathe([(.006, .03), (.03, .034), (.03, .024), (.008, .012), (.008, 0)], silver, 10, (False, False),
                        at=along(normal, point))
    # Hatch on the far side: a raised door with a porthole, a handle and two handrails.
    back = -math.pi / 2
    p.pad(cone, back, -.12, .42, .52, white, lift=.016, corner=.09, chamfer=.006)
    door = Rev([(-.5, .612 + .017), (.385, .345 + .017)])
    p.window(door, back, -.02, .15, .15, silver, blue, rim=.018, lift=.008, recess=.006, corner=.074, k=4)
    point, normal, _, _ = surface_frame(door, back, -.26)
    p.pipe([point + Vector((-.07, 0, 0)), point + Vector((-.07, 0, 0)) + normal * .035, point + Vector((.07, 0, 0)) + normal * .035,
            point + Vector((.07, 0, 0))], .009, dark, 6, bend=.02, cap=(False, False))
    for side in (-1, 1):
        theta = back + side * math.radians(34)
        a, _, _, _ = surface_frame(cone, theta, -.36)
        b, normal, _, _ = surface_frame(cone, theta, .12)
        p.pipe([a, a + normal * .04, b + normal * .04, b], .009, silver, 6, bend=.025, cap=(False, False))
    # Umbilical plate under the windows.
    p.pad(cone, front, -.36, .26, .13, silver, lift=.01, corner=.02)
    service_ports(p, Rev([(-.5, .612 + .01), (.385, .345 + .01)]), front, -.36, .8, .12)
    return p


@part('engine')
def engine():
    return build_engine('engine', 1.25, 1.2, .85, False, .16)


@part('nose')
def nose():
    p = Part('nose', (1.25, 1, 1.25))
    n, rs = 48, skin_radius(1.25)
    neck = stack_flanges(p, 1.25, 1, top=False)
    y0, yb, tip = -.5 + neck, -.36, .5
    y0, yb, tip = -.5 + neck, -.36, .5
    # Von Karman ogive from the base cylinder to the tip.
    ogive = []
    for i in range(13):
        t = (i / 12) ** .85
        q = math.acos(1 - 2 * (1 - t))
        ogive.append((yb + (tip - yb) * t, rs * math.sqrt(max(0, (q - math.sin(2 * q) / 2) / math.pi))))
    split = 10
    p.lathe([(y0, rs), (y0 + .012, rs)], white, n, (False, False))
    p.lathe([(y0 + .012, rs), (y0 + .017, rs + .004), (yb - .015, rs + .004), (yb - .01, rs)], orange, n, (False, False))
    p.lathe([(yb - .01, rs)] + ogive[:split + 1], white, n, (False, False))
    yt, rt = ogive[split]
    p.lathe([(yt, rt), (yt, rt + .004), (yt + .012, rt + .003)] + [(y, r) for y, r in ogive[split + 1:-1]] + [(tip, .03, .012), (tip, 0)],
            silver, n, (False, False))
    skin = Rev(ogive)
    p.pad(skin, math.pi / 2, yb + .1, .14, .1, dark, lift=.006, corner=.02)
    return p


@part('decoupler')
def decoupler():
    return build_decoupler('decoupler', 1.25, .22)


@part('probe')
def probe():
    p = Part('probe', (1.25, .4, 1.25))
    stack_flanges(p, 1.25, .4)
    R = .6
    # Octagonal bus wrapped in foil between the flanges; flats face the axes.
    p.lathe([(-.148, R), (.148, R)], gold, 8, (False, False), phase=math.pi / 8, flat=True)
    p.lathe([(-.2, .6), (-.148, .6)], dark, 48, (False, False))
    p.lathe([(.148, .6), (.2, .6)], dark, 48, (False, False))
    flat = R * math.cos(math.pi / 8)
    for i, a in enumerate(angles(8)):
        frame = polar(a, flat, 0)
        if i % 2 == 0:
            # Avionics box with a machined cover plate and a connector.
            p.box((0, 0, .017), (.3, .22, .034), dark, .008, at=frame)
            p.box((-.03, 0, .037), (.19, .16, .008), silver, .003, at=frame)
            p.cyl((.11, -.06, .04), .016, .02, gold, 8, .003, 'Z', at=frame)
        else:
            # Louvred radiator.
            p.box((0, 0, .006), (.3, .2, .012), silver, .004, at=frame)
            for k in range(5):
                p.box((0, (k - 2) * .036, .016), (.26, .018, .012), white, 0, at=frame)
    # Star tracker and a stub antenna on the service side.
    p.cyl((.19, .0, flat + .03), .03, .06, dark, 10, .005, 'Z', at=turn('Y', math.radians(-45)))
    return p


def fuselage_sheet(stations):
    """Smooth nose surface through stations (y, half width, top, bottom, waterline): S(angle, y)."""
    def at_(y):
        s = stations
        if y <= s[0][0]:
            return s[0][1:]
        for i in range(len(s) - 1):
            if y <= s[i + 1][0]:
                a, b = s[i], s[i + 1]
                t = (y - a[0]) / (b[0] - a[0])
                before, after = s[max(i - 1, 0)], s[min(i + 2, len(s) - 1)]
                out = []
                for k in range(1, 5):
                    # Catmull-Rom through the neighbours, tangents scaled to this interval.
                    m0 = (b[k] - before[k]) / max(1e-9, b[0] - before[0]) * (b[0] - a[0])
                    m1 = (after[k] - a[k]) / max(1e-9, after[0] - a[0]) * (b[0] - a[0])
                    out.append((2 * t ** 3 - 3 * t * t + 1) * a[k] + (t ** 3 - 2 * t * t + t) * m0
                               + (-2 * t ** 3 + 3 * t * t) * b[k] + (t ** 3 - t * t) * m1)
                return out
        return s[-1][1:]

    def surface(angle, y):
        w, top, bottom, water = at_(y)
        s = math.sin(angle)
        return (w * math.cos(angle), y, water + (top - water if s > 0 else water - bottom) * s)
    return Sheet(surface, -1)


@part('cockpit')
def cockpit():
    p = Part('cockpit', (1.25, 2, 1.25))
    rs = skin_radius(1.25)
    neck = stack_flanges(p, 1.25, 2, top=False)
    y0 = -1 + neck
    # (y, half width, top, bottom, waterline): a drooped nose under a faired windscreen.
    stations = [(y0, rs, rs, -rs, 0), (-.55, rs, .605, -rs, 0), (-.1, .595, .62, -.595, -.02), (.22, .57, .6, -.585, -.06),
                (.42, .5, .4, -.56, -.12), (.62, .4, .16, -.5, -.18), (.8, .26, .0, -.41, -.22), (.94, .1, -.13, -.31, -.24)]
    sheet = fuselage_sheet(stations)
    ys = [y0, -.86, -.8, -.55, -.3, -.05, .12, .22, .32, .42, .52, .62, .72, .8, .88, .94]
    around = 32
    rings = [[sheet(TAU * i / around, y) for i in range(around)] for y in ys]
    rings.append([(.012 * math.cos(TAU * i / around), .962, -.24 + .012 * math.sin(TAU * i / around)) for i in range(around)])
    p.loft(rings, white, (False, True), mats=lambda j, i: orange if j == 1 else dark if j >= 11 else silver if j == 10 else white,
           flip=True)
    p.tube((0, .95, -.24), (0, 1, -.24), .008, silver, 6)
    front = math.pi / 2
    # Windscreen: two centre panes, two quarter panes, two side windows; anti-glare panel on the nose.
    for side in (-1, 1):
        p.window(sheet, front + side * math.radians(19), .33, .24, .3, dark, blue, rim=.028, lift=.02, recess=.016, corner=.03)
        p.window(sheet, front + side * math.radians(58), .3, .22, .26, dark, blue, rim=.028, lift=.02, recess=.016, corner=.03)
        p.window(sheet, front + side * math.radians(86), .0, .2, .26, dark, blue, rim=.024, lift=.016, recess=.012, corner=.05)
        p.window(sheet, front + side * math.radians(24), .06, .16, .12, dark, blue, rim=.02, lift=.014, recess=.01, corner=.03)
        # Crew door behind the side window.
        p.pad(sheet, front + side * math.radians(88), -.52, .34, .5, white, lift=.01, corner=.06, chamfer=.004)
    # Nose-gear door outline underneath and an access panel on each flank.
    p.pad(sheet, -front, .25, .3, .46, white, lift=.006, corner=.03, chamfer=.003)
    return p


@part('jet')
def jet():
    p = Part('jet', (1.25, 1.2, 1.25))
    n = 48
    # Variable exhaust nozzle of sixteen flat petals, turbine exit and plug.
    p.lathe([(-.6, .335), (-.6, .36), (-.38, .465)], dark, 16, (False, False), flat=True)
    p.lathe([(-.38, .44), (-.6, .335)], dark, 16, (False, False), flat=True)
    p.lathe([(-.42, 0), (-.42, .45)], black, 16, (False, False))
    p.lathe([(-.585, 0), (-.57, .04, .01), (-.42, .17)], silver, 16, (False, False))
    for a in angles(8):
        c, s = math.cos(a), math.sin(a)
        p.box((0, -.44, 0), (.012, .05, .26), silver, 0, at=polar(a, .3, 0))
    # Nacelle: boat-tail, barrel, the band, and a rounded intake lip in bare metal.
    p.lathe([(-.42, .44), (-.38, .478, .012), (-.3, .505), (-.2, .545)], white, n, (False, False))
    p.lathe([(-.2, .545), (-.195, .551), (-.125, .573), (-.12, .569)], orange, n, (False, False))
    p.lathe([(-.12, .569), (.1, .606), (.32, .622), (.42, .625), (.5, .625), (.545, .617)], white, n, (False, False))
    p.lathe([(.545, .617), (.545, .621), (.58, .605, .012), (.6, .585), (.6, .565), (.585, .545, .012), (.54, .528)], silver, n,
            (False, False))
    p.lathe([(.54, .528), (.3, .5), (.25, .5, .01), (.25, 0)], black, n, (False, False))
    # Fan: eighteen twisted blades and a spinner.
    for a in angles(18):
        stations_ = []
        for r, pitch, chord in [(.12, 62, .075), (.31, 42, .1), (.497, 28, .085)]:
            q = math.radians(pitch)
            dy, ds = chord * math.sin(q), chord * math.cos(q)
            t = .012
            ring = []
            for u, w in [(-1, 0), (0, 1), (1, 0), (0, -1)]:
                y_ = .345 + u * dy / 2 + w * t / 2 * math.cos(q)
                s_ = u * ds / 2 - w * t / 2 * math.sin(q)
                ring.append((r * math.cos(a + s_ / r), y_, r * math.sin(a + s_ / r)))
            stations_.append(ring)
        p.loft(stations_, silver)
    p.lathe([(.27, .135), (.36, .13, .02), (.47, .06, .02), (.5, 0)], dark, 20, (False, False))
    # Accessory fairing and access doors.
    barrel = Rev([(-.12, .569), (.1, .606), (.32, .622), (.46, .625)])
    p.pad(barrel, math.pi / 2, .08, .2, .26, dark, lift=.006, corner=.03)
    for a in (0, math.pi):
        p.pad(Rev([(-.42, .478), (-.2, .545)]), a, -.31, .16, .1, dark, lift=.006, corner=.02)
    return p


@part('wing')
def wing():
    # Aircraft wing: swept leading edge, but a straight, blunt trailing edge along the hinge line, so that
    # a rectangular aileron, flap or elevator nests against it without a wedge-shaped gap.
    p = wing_like('wing', (2, 1.6, .12), [(x, .8 - .57 * (x + 1), 1.6 - .57 * (x + 1), .12 - .03 * (x + 1)) for x in (-1, -.6, -.2, .2, .6, 1)],
                  11, te=.42, stripe=(.6, .7))
    p.box((-.988, .0, 0), (.024, 1.2, .1), dark, .006)
    for x in (-.45, .1):
        t = .12 - .03 * (x + 1)
        p.box((x, .8 - .57 * (x + 1) - .4 * (1.6 - .57 * (x + 1)), 0), (.3, .2, t + .008), white, .004)
    p.tube((.9, -.76, 0), (.9, -.8, 0), .005, dark, 4)
    return p


@part('wingStraight')
def wing_straight():
    # Light-aircraft wing: constant chord, thick section, straight trailing edge.
    return wing_like('wingStraight', (3, 1.2, .16), [(x, .6, 1.2, .16) for x in (-1.5, -.75, 0, .75, 1.5)], 11, te=.3, stripe=(1.1, 1.22))


@part('wingMid')
def wing_mid():
    # Mid-size tapered wing: swept leading edge, straight trailing edge along the hinge line.
    return wing_like('wingMid', (3.5, 2.4, .2), [(x, 1.2 - 1.2 * (x + 1.75) / 3.5, 2.4 - 1.2 * (x + 1.75) / 3.5, .2 - .1 * (x + 1.75) / 3.5)
                                               for x in (-1.75, -1, -.25, .5, 1.25, 1.75)], 11, te=.3, stripe=(1.3, 1.42))


@part('wingDelta')
def wing_delta():
    # Delta: long root, straight trailing edge for elevons.
    return wing_like('wingDelta', (2.5, 4, .2), [(x, 2 - 3.6 * (x + 1.25) / 2.5, 4 - 3.6 * (x + 1.25) / 2.5, .2 - .13 * (x + 1.25) / 2.5)
                                               for x in (-1.25, -.75, -.25, .25, .75, 1.25)], 11, te=.25, stripe=(.95, 1.05))


@part('fin')
def fin():
    # All-moving rocket fin: cropped delta; the root rib lies at -X (the game turns the fin about the boss).
    p = wing_like('fin', (2, 1.6, .12), [(x, .8 - .66 * (x + 1), 1.6 - .75 * (x + 1), .108 - .038 * (x + 1)) for x in (-1, -.6, -.2, .2, .6, 1)],
                  11, stripe=(.6, .7))
    # Pivot boss at the root (the game turns the fin about it), spar and rib doublers, static wicks.
    p.cyl((-.8, .13, 0), .17, .12, silver, 20, .014, 'Z')
    p.box((-.988, .0, 0), (.024, 1.2, .1), dark, .006)
    for x in (-.45, .1):
        t = .108 - .038 * (x + 1)
        lead = .8 - .66 * (x + 1)
        p.box((x, lead - .42 * (1.6 - .75 * (x + 1)), 0), (.3, .2, t + .008), white, .004)
    for y in (-.66, -.6):
        p.tube((.9, y, 0), (.9, y - .1, 0), .005, dark, 4)
    return p


@part('cockpitFighter')
def cockpit_fighter():
    """Fighter nose: pointed radome, a bubble canopy over the spine, intake-side strakes."""
    p = Part('cockpitFighter', (1.25, 2.5, 1.25))
    rs = skin_radius(1.25)
    neck = stack_flanges(p, 1.25, 2.5, top=False)
    y0 = -1.25 + neck
    stations = [(y0, rs, rs, -rs, 0), (-.8, rs, .597, -rs, 0), (-.35, .56, .6, -.56, -.04), (.05, .5, .585, -.5, -.1),
                (.4, .4, .42, -.44, -.16), (.75, .27, .16, -.36, -.2), (1.05, .13, -.06, -.28, -.22), (1.2, .04, -.17, -.25, -.22)]
    sheet = fuselage_sheet(stations)
    ys = [y0, -1.05, -.99, -.8, -.6, -.4, -.2, 0, .2, .4, .55, .7, .85, 1, 1.1, 1.2]
    around = 32

    def mats(j, i):
        y = (ys[j] + ys[min(j + 1, len(ys) - 1)]) / 2
        if j == 1:
            return orange
        if y > .85:
            return dark
        if -.62 < y < .56 and 4 <= i <= 11:
            return blue  # the canopy: the upper arc of the spine
        return white
    rings = [[sheet(TAU * i / around, y) for i in range(around)] for y in ys]
    rings.append([(.01 * math.cos(TAU * i / around), 1.215, -.22 + .01 * math.sin(TAU * i / around)) for i in range(around)])
    p.loft(rings, white, (False, True), mats=mats, flip=True)
    p.tube((0, 1.2, -.22), (0, 1.25, -.22), .007, silver, 6)
    # Canopy frame: sill rails, front and rear bows, the centre bow.
    for y in (-.62, -.02, .56):
        pts = [Vector(sheet(TAU * i / around, y)) for i in range(4, 13)]
        p.pipe([q + (q - Vector((0, y, 0))).normalized() * .004 for q in pts], .016, dark, 6, cap=(True, True))
    for i in (4, 12):
        p.pipe([Vector(sheet(TAU * i / around, y)) * 1.005 for y in (-.62, -.3, 0, .3, .56)], .016, dark, 6)
    for side in (-1, 1):
        p.pad(sheet, math.pi / 2 + side * math.radians(95), -.75, .3, .34, dark, lift=.008, corner=.04)
    return p


@part('intake')
def intake():
    """Side or belly air intake: a raked lip, a splitter plate standing off the skin, a duct fairing that
    runs aft into the body. Mounts by its -Z face with the mouth forward (+Y). Cosmetic."""
    p = Part('intake', (.8, 1.6, .45))
    # Sections from the mouth aft: (y, half width, depth); the duct shrinks into the skin.
    rings = []
    for y, w, d in ((.72, .36, .36), (.5, .4, .4), (.1, .37, .4), (-.35, .27, .28), (-.7, .14, .1), (-.8, .05, .02)):
        outline = rounded_rect(2 * w, d, min(.12, d * .45), 3)
        rings.append([(x, y, -.225 + .05 + d / 2 + z) for x, z in outline])
    p.loft(rings, white, (False, True))
    lip = rounded_rect(.72, .36, .12, 3)
    inner = rounded_rect(.64, .28, .09, 3)
    p.loft([[(x, .8, -.225 + .05 + .18 + z) for x, z in lip], [(x, .72, -.225 + .05 + .18 + z) for x, z in lip]], silver, (False, False))
    p.loft([[(x, .72, -.225 + .05 + .18 + z) for x, z in inner], [(x, .8, -.225 + .05 + .18 + z) for x, z in inner]], silver, (False, False))
    p.add([(x, .8, -.225 + .05 + .18 + z) for x, z in lip] + [(x, .8, -.225 + .05 + .18 + z) for x, z in inner],
          [(i, (i + 1) % 16, 16 + (i + 1) % 16, 16 + i) for i in range(16)], silver, flip=True)
    p.add([(x, .3, -.225 + .05 + .18 + z) for x, z in inner], [tuple(range(16))], black, flip=True)
    p.loft([[(x, .72, -.225 + .05 + .18 + z) for x, z in inner], [(x, .3, -.225 + .05 + .18 + z) for x, z in inner]], black, (False, False), flip=True)
    # Splitter plate between the mouth and the skin, and the boundary-layer diverter under it.
    p.box((0, .49, -.225 + .035), (.74, .6, .014), silver, .004)
    p.prism([(-.1, 0), (.1, 0), (0, .3)], .05, dark, at=move(0, .3, -.2) @ turn('X', 0))
    return p


@part('jetAfterburner')
def jet_afterburner():
    """Afterburning turbojet, 2.4 m: stack flange forward, a long burner can, a convergent-divergent nozzle
    of long petals."""
    p = Part('jetAfterburner', (1.25, 2.4, 1.25))
    n, rs = 48, skin_radius(1.25)
    neck = stack_flanges(p, 1.25, 2.4, bottom=False)
    y1 = 1.2 - neck
    p.lathe([(-.35, .56), (-.2, rs, .03), (.9, rs)], white, n, (False, False))
    p.lathe([(.9, rs), (.905, rs + .004), (.99, rs + .004), (.995, rs), (y1, rs)], orange, n, (False, False))
    for y in (.0, .45):
        p.lathe([(y - .03, rs), (y - .02, rs + .018), (y + .02, rs + .018), (y + .03, rs)], silver, n, (False, False))
    # Burner can and nozzle: two rows of petals, the inner row seen through the outer one's gaps.
    p.lathe([(-1.2, .44), (-1.2, .47), (-.75, .575), (-.35, .575)], dark, 20, (False, False), flat=True)
    p.lathe([(-.35, .56), (-.75, .52), (-1.2, .44)], dark, 20, (False, False), flat=True)
    p.lathe([(-.6, 0), (-.6, .52)], black, 20, (False, False))
    for i in range(3):
        p.torus(.14 + .14 * i, .012, -.58, silver, 20, 4)
    for a in angles(8):
        p.box((0, -.58, 0), (.012, .03, .44), silver, 0, at=polar(a, .3, 0))
    p.lathe([(-.75, 0), (-.74, .03, .01), (-.6, .12)], silver, 12, (False, False))
    for a in angles(20, math.pi / 20):
        p.box((0, -.55, 0), (.05, .34, .014), silver, .004, at=polar(a, .583, 0))
    barrel = Rev([(-.2, rs), (.9, rs)])
    for a in (math.pi / 2, -math.pi / 2):
        p.pad(barrel, a, .25, .24, .3, dark, lift=.008, corner=.03)
    return p


@part('airscrewSmall')
def airscrew_small():
    """Piston engine in a slim nacelle with a two-blade airscrew. Aft, the nacelle widens into the 1.25 m
    stack flange (a nose or tail engine); its belly (-Z) carries a saddle for standing on a wing, thrust
    along the chord. The spinner and blades are the one black mesh the game spins (as the marine screw)."""
    p = Part('airscrewSmall', (2, 1.4, 1.25))
    n, rs = 48, skin_radius(1.25)
    stack_flanges(p, 1.25, 1.4, top=False)
    y0 = -.7 + .0525
    # Flat-sided cowling: from a rounded square just inside the firewall ring to a smaller mouth, the way a
    # light aircraft's cowl tapers; two cooling inlets flank the spinner, exhaust stacks underneath.
    def cowl(y, w, h, c):
        return [(x, y, z) for x, z in rounded_rect(w, h, c, 6)]
    p.loft(fair([cowl(y0, 1.16, 1.16, .34), cowl(-.2, 1.1, 1.06, .32), cowl(.2, .96, .86, .28), cowl(.45, .8, .66, .24), cowl(.5, .7, .56, .2)], .1),
           white, (False, True))
    for sx in (-1, 1):
        p.box((sx * .2, .5, .06), (.2, .012, .13), black, .004)
        p.box((sx * .25, -.2, -.535), (.1, .5, .03), dark, .006)
        p.tube((sx * .25, -.45, -.54), (sx * .25, -.62, -.585), .03, silver, 6)
    p.box((0, .5, -.16), (.3, .012, .08), black, .004)
    rotor = black
    p.lathe([(.5, .15), (.56, .15, .03), (.67, .06, .03), (.7, 0)], rotor, 16, (False, False))
    section = aerofoil(5, .1)
    for a in (0, math.pi):
        rings = []
        for r, chord, pitch, t in ((.1, .1, 60, .04), (.35, .17, 40, .028), (.7, .15, 24, .018), (.96, .08, 16, .01), (1., .03, 15, .006)):
            q = math.radians(pitch)
            ring = []
            for c, z in section:
                u = (c - .35) * chord
                s_, y_ = u * math.cos(q) - z * t * math.sin(q), .58 + u * math.sin(q) + z * t * math.cos(q)
                ring.append((r * math.cos(a) - s_ * math.sin(a), y_, r * math.sin(a) + s_ * math.cos(a)))
            rings.append(ring)
        p.loft(rings, rotor)
    return p


@part('airscrewPod')
def airscrew_pod():
    """Wing-mounted engine pod: a closed, tapered nacelle hung from the wing by its upper aft part (+Z),
    spinner and two-blade airscrew forward. The same engine as airscrewSmall."""
    p = Part('airscrewPod', (2, 2.2, .7))

    def ring(y, w, h):
        return [(x, y, z) for x, z in rounded_rect(w, h, min(w, h) * .42, 6)]
    p.loft(fair([ring(.8, .52, .5), ring(.6, .66, .68), ring(.1, .7, .7), ring(-.4, .6, .62), ring(-.85, .34, .36), ring(-1.1, .08, .08)], .1),
           white, (True, True))
    for sx in (-1, 1):
        p.box((sx * .17, .8, .04), (.14, .012, .11), black, .004)
        p.tube((sx * .3, .3, -.2), (sx * .345, .15, -.3), .025, silver, 6)
    rotor = black
    p.lathe([(.8, .14), (.86, .14, .03), (.97, .05, .03), (1.1, 0)], rotor, 16, (False, False))
    section = aerofoil(5, .1)
    for a in (0, math.pi):
        rings = []
        for r, chord, pitch, t in ((.1, .1, 60, .04), (.35, .17, 40, .028), (.7, .15, 24, .018), (.96, .08, 16, .01), (1., .03, 15, .006)):
            q = math.radians(pitch)
            ring_ = []
            for c, z in section:
                u = (c - .35) * chord
                s_, y_ = u * math.cos(q) - z * t * math.sin(q), .88 + u * math.sin(q) + z * t * math.cos(q)
                ring_.append((r * math.cos(a) - s_ * math.sin(a), y_, r * math.sin(a) + s_ * math.cos(a)))
            rings.append(ring_)
        p.loft(rings, rotor)
    return p


@part('wheel')
def wheel():
    p = Part('wheel', (.34, .7, .7))
    n = 32
    axle = turn('Z', -math.pi / 2)
    tyre = [(-.15, .212), (-.166, .25, .02), (-.158, .31, .02), (-.118, .345, .014)]
    for y in (-.075, 0, .075):
        tyre += [(y - .012, .35), (y - .007, .341), (y + .007, .341), (y + .012, .35)]
    tyre += [(.118, .345, .014), (.158, .31, .02), (.166, .25, .02), (.15, .212)]
    p.lathe(tyre, black, n, (False, False), at=axle)
    for side in (1, -1):
        mirror = axle @ Matrix.Diagonal((1, side, 1, 1))
        p.lathe([(.15, .212), (.15, .224), (.162, .22), (.162, .196), (.128, .184, .008), (.108, .1, .01),
                 (.132, .086), (.132, .058)], silver, n, (False, False), at=mirror, flip=True)
        p.lathe([(.132, .058), (.162, .05, .006), (.17, .03, .006), (.17, 0)], orange, 20, (False, False), at=mirror, flip=True)
        for a in angles(5):
            p.box((0, .124, 0), (.034, .026, .1), silver, 0, at=mirror @ polar(a, .138, 0))
            p.cyl((0, .164, 0), .011, .012, dark, 6, 0, at=mirror @ polar(a + TAU / 10, .04, 0), flat=True)
    return p


@part('truss')
def truss():
    p = Part('truss', (1, 1, 1))
    e, node = .455, .09
    for x in (-e, e):
        for y in (-e, e):
            for z in (-e, e):
                p.box((x, y, z), (node, node, node), silver, .014)
    for a in (-e, e):
        for b in (-e, e):
            p.tube((a, -e, b), (a, e, b), .03, silver, 8, cap=(False, False))
            p.tube((-e, a, b), (e, a, b), .026, dark, 8, cap=(False, False))
            p.tube((b, a, -e), (b, a, e), .026, dark, 8, cap=(False, False))
    # One diagonal per side face, running round the bay in a zigzag.
    for i, (a, b) in enumerate([((-e, -e), (e, -e)), ((e, -e), (e, e)), ((e, e), (-e, e)), ((-e, e), (-e, -e))]):
        lo, hi = (-e, e) if i % 2 == 0 else (e, -e)
        p.tube((a[0], lo, a[1]), (b[0], hi, b[1]), .02, silver, 6, cap=(False, False))
        # Mounting pad at the middle of each side face, on the diagonal: equipment stands on it.
        mid = ((a[0] + b[0]) / 2, 0, (a[1] + b[1]) / 2)
        p.box(mid, (.3 if a[1] == b[1] else .03, .3, .03 if a[1] == b[1] else .3), dark, .008)
    for y in (-e, e):
        # Closed node plate at each end.
        p.box((0, y, 0), (.84, .03, .84), dark, .01)
    return p


@part('solar')
def solar():
    p = Part('solar', (2, 1, .08))
    # Four hinged cell panels on a honeycomb substrate; the shader draws the cells.
    p.box((0, 0, -.006), (2, 1, .036), silver, .008)
    for i in range(4):
        x = (i - 1.5) * .495
        p.box((x, 0, .02), (.468, .95, .026), cell, .005)
    for y in (-.4875, .4875):
        p.box((0, y, .026), (2, .025, .028), silver, .005)
    for i in range(3):
        p.cyl(((i - 1) * .495, 0, .024), .014, .9, dark, 6, 0)
    for x in (-.66, 0, .66):
        p.box((x, 0, -.031), (.05, .94, .018), dark, .005)
    p.box((0, 0, -.031), (1.9, .05, .018), dark, .005)
    return p


@part('pontoon')
def pontoon():
    p = Part('pontoon', (1, 3, .8))
    # (y, half beam, keel, chine, deck): planing forebody, step, tapered afterbody; +Y is the bow, +Z the deck.
    table = [(-1.5, .03, .0, .06, .27), (-1.3, .22, -.15, -.05, .34), (-.9, .4, -.26, -.14, .36), (-.22, .49, -.31, -.19, .36),
             (-.18, .495, -.4, -.22, .36), (.5, .5, -.4, -.22, .36), (1., .42, -.37, -.12, .36), (1.3, .27, -.24, .04, .34),
             (1.45, .12, -.06, .16, .31), (1.5, .012, .2, .22, .27)]

    def at_(y):
        for a, b in zip(table, table[1:]):
            if y <= b[0] + 1e-9:
                t = (y - a[0]) / (b[0] - a[0])
                return [a[k] + (b[k] - a[k]) * t for k in range(1, 5)]
        return table[-1][1:]

    bands = [(-.76, -.64), (.64, .76)]
    ys = sorted(set([-1.5, -.22, -.18, 1.5] + [round(-1.4 + .1 * i, 3) for i in range(30) if abs(-1.4 + .1 * i + .2) > .04]
                    + [y for band in bands for y in band]))
    rings = []
    for y in ys:
        # Linear table, rounded off lengthwise except at the step and the ends.
        e = 0 if abs(y + .2) < .11 or abs(y) > 1.44 else min(.09, abs(y + .2) - .1, 1.5 - abs(y))
        w, keel, chine, deck = [sum(v) / 3 for v in zip(at_(y - e), at_(y), at_(y + e))]
        g = min(.07, w * .5)
        side = deck - chine
        half = fillet([(0, keel), (w * .93, chine, .012), (w, chine + side * .28, side * .12), (w, deck - g, g * .5),
                       (w - g, deck, g * .5), (0, deck)], segs=2)[:-1]
        rings.append([(x, y, z) for x, z in half] + [(-x, y, z) for x, z in reversed(half[1:])])
    painted = [any(a - 1e-9 <= y < b - 1e-9 for a, b in bands) for y in ys]
    p.loft(rings, white, mats=lambda j, i: orange if painted[j] else white)
    # Deck: mounting saddle, walkway plate, mooring cleats, a keel strip along the planing bottom.
    p.box((0, 0, .365), (.56, 1.5, .05), dark, .012)
    p.box((0, 0, .39), (.44, .7, .02), silver, .006)
    for y in (-1.05, 1.05):
        p.box((0, y, .37), (.05, .16, .03), silver, .008)
    p.box((0, .4, -.392), (.03, 1.1, .016), silver, .004)
    return p


@part('ballast')
def ballast():
    p = Part('ballast', (1.25, 1, 1.25))
    n, rs = 48, skin_radius(1.25)
    neck = stack_flanges(p, 1.25, 1)
    y0, y1 = -.5 + neck, .5 - neck
    # Pressure hull with three external frames, vermilion bands between them.
    profile = [(y0, rs)]
    for y in (-.3, 0, .3):
        profile += [(y - .03, rs), (y - .022, rs + .02, .005), (y + .022, rs + .02, .005), (y + .03, rs)]
    profile += [(y1, rs)]
    p.lathe(profile, dark, n, (False, False))
    for y in (-.15, .15):
        p.lathe([(y - .04, rs + .001), (y - .035, rs + .005), (y + .035, rs + .005), (y + .04, rs + .001)], orange, n, (False, False))
    hull = Rev([(-1, rs), (1, rs)])
    front = math.pi / 2
    for side in (-1, 1):
        p.grille(hull, front + side * .42, -.15, .2, .18, silver, silver, 4, lift=.012)
    service_ports(p, hull, front, .15, 1, .24)
    feedline(p, rs, y0 + .08, y1 - .08, math.radians(-90), 1, silver, .034)
    for a in (0, math.pi):
        point = (rs * math.cos(a), .15, rs * math.sin(a))
        p.lathe([(-.005, .06), (.014, .06, .005), (.014, .03), (.025, .03, .005), (.025, 0)], silver, 12, (False, False),
                at=along((math.cos(a), 0, math.sin(a)), point))
    return p


@part('propeller')
def propeller():
    p = Part('propeller', (.8, .5, .8))
    # Fixed pod and shaft, bodies of revolution about the shaft: the game spins the one foil mesh about the
    # catalogue's screwPivot and tests that the titanium stays on that axis. Five blades do not sit centred
    # in their box, so the shaft lies 27.4 mm off the part's centre; the transom plate, which carries no
    # such constraint, spans the box in X and puts the centre where the catalogue expects it.
    offset = .02741155
    p.box((offset, .232, 0), (.8, .036, .2), dark, .012)
    p.lathe([(.215, .12), (.2, .165, .02), (.06, .165, .03), (-.02, .1, .02), (-.06, .075)], dark, 24, (True, False), flip=True)
    p.lathe([(-.06, .06), (-.1, .06)], silver, 16, (False, False), flip=True)
    p.lathe([(-.215, .07), (-.25, .04, .012), (-.25, 0)], orange, 16, (False, False), flip=True)
    blades = 5

    def rotor(c, rho=.105):
        """Five pitched, lens-section leaf blades whose round tip of radius rho is centred at radius c."""
        solids = []
        for a in angles(blades):
            rings = []
            radii = [.07, .11, .16, .22] + [c + rho * math.sin(math.radians(q)) for q in (-25, 5, 35, 60, 78, 88.5)]
            for r in radii:
                full = math.sqrt(max(1e-6, rho * rho - (r - c) ** 2))
                half = full if r >= radii[4] else .03 + (math.sqrt(rho * rho - (radii[4] - c) ** 2) - .03) * (
                    (r - .07) / (radii[4] - .07)) ** .7
                pitch = math.atan2(.19, r)  # constant-pitch helix
                thick = .015 * (1 - .65 * (r - .07) / (c + rho - .07))
                ring = []
                for u, w in [(-1, 0), (-.5, .8), (0, 1), (.5, .8), (1, 0), (0, -1)]:
                    s_ = u * half * math.cos(pitch) - w * thick * math.sin(pitch)
                    y_ = -.155 + u * half * math.sin(pitch) * .9 + w * thick * math.cos(pitch)
                    ring.append((r * math.cos(a + s_ / r), y_, r * math.sin(a + s_ / r)))
                rings.append(ring)
            solids.append(rings)
        return solids

    # The rotor's own box must be 0.8 m wide (in Z; in X it is narrower): solve the tip centre for that.
    lo, hi = .2, .4
    for _ in range(50):
        c = (lo + hi) / 2
        reach = max(v[2] for rings in rotor(c) for ring in rings for v in ring)
        lo, hi = (c, hi) if reach < .4 else (lo, c)
    for rings in rotor(c):
        p.loft(rings, gold)
    p.lathe([(-.095, .058), (-.095, .085, .008), (-.215, .085, .008), (-.215, .058)], gold, 16, (False, False), flip=True)
    return p


for ident_, span_, chord_, thick_ in [('stabilizer', 1.8, .65, .09), ('elevator', 1.8, .4, .08), ('aileron', 1.4, .3, .07),
                                      ('rudder', .8, .4, .07)]:
    part(ident_)(lambda i=ident_, s=span_, c=chord_, t=thick_: control_surface(i, s, c, t, i != 'stabilizer'))

print('COMPLETE: %d GLB parts' % len(parts))
if not ONLY:
    scaled_copy('airscrewLarge', 'airscrewSmall', 3)
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(ROOT, 'assets-source', 'orbital-parts.blend'))
studio_render(os.path.join(ROOT, 'assets-source', 'parts-preview.png'),
              [(objects, ((i % 5 - 2) * 3.1, (i // 5 - 1.5) * 3.4, 1.65), ident.upper()) for i, (ident, objects) in enumerate(parts.items())])
