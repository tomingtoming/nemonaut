"""High-bypass turbofan nacelles of the large aircraft (turbofan-spec.json says which parts and how big):
an inlet with a bare-metal lip and a fan face (spinner and wide-chord blades behind the acoustic liner), the
fan cowl with the thrust reverser's translating sleeve, the fan exhaust, the core cowl with its nozzle, and
the plug. Separate-flow, short fan duct, as the CFM56 and RB211-535 class. Axisymmetric: the same part hangs
under a pylon or stands beside a fuselage turned any way about its axis.
The parts keep their catalogue size, nodes and physics (catalog.ts, large-parts.ts); only the model changes.
generate_large_vehicles.py and generate_transport_aircraft.py leave these parts to this script.
Run AFTER generate_parts.py with
  blender --background --python assets-source/generate_turbofans.py
"""
import os, sys, json, math
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from nemonaut_kit import *

reset_scene()
M = family_materials()
white, silver, dark, black, orange = M['white'], M['silver'], M['dark'], M['black'], M['orange']


def build_turbofan(ident, size, blades, fan_exit):
    """`size` = (diameter, length, diameter); `fan_exit`: where the fan cowl ends, as a share of the length
    from the inlet lip. Stations below are (s, r): s the share of the length aft of the lip, r the share of
    the nacelle's radius; the lip leads at s = 0 and the plug's tip ends at s = 1, the cowl's widest
    point reaches r = 1, so the model is designed to its exact size."""
    D, L = size[0], size[1]
    R = D / 2
    n = segments(D)
    p = Part(ident, size)

    def pts(stations):
        return [(L / 2 - s * L, r * R) for s, r in stations]

    f = fan_exit
    # Outer skin, aft to forward (outward normals): the translating sleeve of the thrust reverser, its seam,
    # the fan cowl, a vermilion band where the inlet cowl meets it, the inlet cowl.
    sleeve = [(f, .885), (f - .07, .922), (f - .15, .955), (.4, .976)]
    p.lathe(pts(sleeve), white, n, (False, False))
    p.lathe(pts([(.4, .976), (.399, .969), (.391, .97), (.39, .979)]), dark, n, (False, False))
    p.lathe(pts([(.39, .979), (.31, .996), (.25, 1.0), (.19, .996), (.155, .99)]), white, n, (False, False))
    p.lathe(pts([(.155, .99), (.154, .993), (.132, .988), (.131, .985)]), orange, n, (False, False))
    p.lathe(pts([(.131, .985), (.09, .97), (.05, .948)]), white, n, (False, False))
    # The lip in bare metal: round the highlight and into the inlet.
    p.lathe(pts([(.05, .948), (.022, .926), (.006, .9), (0, .872), (.004, .845), (.016, .828), (.04, .818)]), silver, n,
            (False, False))
    # The inlet's acoustic liner and the fan case to the outlet guide vanes (inward normals: forward to aft).
    p.lathe(pts([(.04, .818), (.1, .808), (.16, .81), (.22, .816), (.27, .82)]), dark, n, (False, False))
    # The outlet guide vanes, seen as a dark ring behind the fan from both sides.
    p.lathe(pts([(.27, .82), (.27, .345)]), black, n, (False, False))
    # Spinner, conical with a rounded tip, on the fan hub (outward: aft to forward).
    p.lathe(pts([(.27, .345), (.2, .345), (.17, .33), (.125, .245), (.09, .14), (.074, .05), (.07, 0)]), silver, n,
            (False, False), node='Fan')
    # Wide-chord fan blades, twisted from the hub to the tip.
    t = .018 * R
    y_fan = L / 2 - .2 * L
    for a in angles(blades):
        rings = []
        for r, pitch, chord in [(.36, 58, .30), (.58, 44, .33), (.8, 31, .34)]:
            q = math.radians(pitch)
            c = chord * R
            dy, ds = c * math.sin(q), c * math.cos(q)
            rr = r * R
            ring = []
            for u, w in [(-1, 0), (0, 1), (1, 0), (0, -1)]:
                y_ = y_fan + u * dy / 2 + w * t / 2 * math.cos(q)
                s_ = u * ds / 2 - w * t / 2 * math.sin(q)
                ring.append((rr * math.cos(a + s_ / rr), y_, rr * math.sin(a + s_ / rr)))
            rings.append(ring)
        p.loft(rings, silver, node='Fan')
    # Fan exhaust: the bypass duct's outer wall inside the sleeve (inward normals: forward to aft) up to its
    # trailing edge, and the outlet guide vanes' aft face.
    p.lathe(pts([(.3, .86), (.4, .862), (f - .08, .872), (f, .885)]), dark, n, (False, False))
    p.lathe(pts([(.3, .655), (.3, .86)]), black, n, (False, False))
    # Core cowl, in bare metal, from inside the duct to the core nozzle (outward: aft to forward).
    core_exit = .84
    p.lathe(pts([(core_exit, .53), (core_exit - .006, .54), (.76, .585), (.68, .625), (f - .04, .65), (.3, .655)]), silver, n,
            (False, False))
    # Core nozzle: its lip and the hot duct inside, the turbine exit, and the plug to its tip.
    p.lathe(pts([(core_exit - .03, .5), (core_exit, .515), (core_exit, .53)]), dark, n, (False, False))
    p.lathe(pts([(core_exit - .03, .5), (core_exit - .03, .34)]), black, n, (False, False), flip=True)
    p.lathe(pts([(1.0, 0), (.95, .1), (.9, .2), (core_exit, .3), (core_exit - .03, .33), (core_exit - .035, .34)]), dark, n,
            (False, False))
    pylon_fairing(p, L, R, f, core_exit)
    return p


def pylon_width(y):
    """Full thickness of pylonFaired (4.8 m long, 10 % thick, nose at +2.4 m) at y along a nacelle centred on it."""
    u = min(1.0, max(0.0, (2.4 - y) / 4.8))
    return 2 * 5 * .10426 * (.2969 * math.sqrt(u) - .126 * u - .3516 * u ** 2 + .2843 * u ** 3 - .1036 * u ** 4) * 4.8


def pylon_fairing(p, L, R, f, core_exit):
    """The aft pylon fairing (node PylonFairing, along +Z; the game shows it and turns it towards a pylonFaired
    the nacelle hangs from): from the reverser sleeve it fills the space between the pylon's underside, which
    touches the nacelle at its full radius, and the cowl below, steps down at the fan exhaust onto the core
    cowl and ends in a slope over the core nozzle. Its width follows the pylon's own section where they meet."""
    def sleeve(s):
        return Rev([(f, .885), (f - .07, .922), (f - .15, .955), (.4, .976)]).r(s)
    def core(s):
        return Rev([(f - .04, .65), (.68, .625), (.76, .585), (core_exit, .53)]).r(s)
    # (s, bottom r, top r): bottoms sunk a little into the surface below.
    stations = [(.4, sleeve(.4) - .02, .999), (.48, sleeve(.48) - .02, .999), (f - .002, sleeve(f) - .02, .999),
                (f, core(f) - .03, .999), (.7, core(.7) - .03, .999), (.78, core(.78) - .03, .999),
                (core_exit - .02, core(core_exit - .02) - .03, .9), (core_exit + .03, .24, .55)]
    rings = []
    for s, bottom, high in stations:
        y = L / 2 - s * L
        w = max(.03, min(pylon_width(y), .5)) / 2
        zb, zt = bottom * R, high * R
        c = min(w * .45, .02)
        rings.append([(-w, y, zb), (w, y, zb), (w, y, zt - c), (w - c, y, zt), (-w + c, y, zt), (-w, y, zt - c)])
    p.loft(rings, white, node='PylonFairing')


with open(os.path.join(ROOT, 'assets-source', 'turbofan-spec.json')) as f_:
    spec = json.load(f_)
for ident, item in spec.items():
    build_turbofan(ident, item['size'], item['blades'], item['fanExit']).export()
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(ROOT, 'assets-source', 'turbofans.blend'))
print('COMPLETE turbofans: %d' % len(spec))
