"""Light-aircraft family: cabin, tail boom, firewall, high-wing panel, tail surfaces and a small wheel, at
the areal masses of real light aircraft. Run AFTER generate_parts.py with
  blender --background --python assets-source/generate_light_aircraft.py
THE LIGHT SECTION: fuselage parts end in a rounded square 1.25 m across (corner radius 0.36 m), flat, at
+-size.y/2; +Y is forward, +Z up. The firewall turns it into the round 1.25 m stack flange an engine takes.
"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from nemonaut_kit import *
from nemonaut_family import *

reset_scene()
K = 6  # segments per corner of the section


def section(y, s=1.0, dz=0.0):
    return [(x * s, y, z * s + dz) for x, z in rounded_rect(1.25, 1.25, .36, K)]


def cabin():
    """High-wing cabin: a framed windscreen wrapping the upper front corners, two framed side windows and
    a rear quarter window a side, door outlines, and a saddle on each roof shoulder for the wing roots."""
    p = Part('lightCabin', (1.25, 2.4, 1.25))
    # The skin stands 15 mm inside the section, so frames and doors stay within it; the end faces are full.
    p.loft([section(-1.2), section(-1.17, .976), section(-.4, .976), section(.4, .976), section(1.17, .976), section(1.2)], white)
    outline = rounded_rect(1.22, 1.22, .351, 24)
    count = len(outline)

    def skin(u, v):
        # u: turns round the section (0 at +X, a quarter at +Z), v: station along Y.
        f = (u % 1) * count
        i = int(f) % count
        (x0, z0), (x1, z1) = outline[i], outline[(i + 1) % count]
        t = f - int(f)
        return (x0 + (x1 - x0) * t, v, z0 + (z1 - z0) * t)
    sheet = Sheet(skin, -1)
    for u in (.16, .34):
        # Windscreen panes on the upper front corners, a skylight pane between them.
        p.window(sheet, u, .8, .46, .62, dark, blue, rim=.03, lift=.012, recess=.01, corner=.06)
    p.window(sheet, .25, .84, .3, .5, dark, blue, rim=.03, lift=.012, recess=.01, corner=.05)
    for u in (.045, .455):
        p.window(sheet, u, .12, .4, .56, dark, blue, rim=.028, lift=.012, recess=.01, corner=.07)
        p.window(sheet, u, -.52, .38, .5, dark, blue, rim=.028, lift=.012, recess=.01, corner=.07)
        p.window(sheet, u, -1.0, .28, .26, dark, blue, rim=.024, lift=.012, recess=.01, corner=.07)
    for u in (.955, .545):
        p.pad(sheet, u, .12, .5, .74, white, lift=.007, corner=.08, chamfer=.003)
    for sx in (-1, 1):
        p.box((sx * .42, .1, .612), (.36, 1.1, .012), silver, .004)
    return p


def tail():
    """Aft fuselage: the light section tapering gently to the stern post, the roof line held high and the
    belly rising, a dorsal spine leading into the fin and a keel strake underneath."""
    p = Part('lightTail', (1.25, 4, 1.25))

    def scale(t):
        return 1 - .7 * t ** 1.15
    rings = [section(2 - 4 * t, scale(t), (1 - scale(t)) * .625 * .62) for t in (0, .08, .22, .4, .6, .8, .93, 1)]
    p.loft(fair(rings, .3), white)
    pts = [(0, 2 - 4 * t, .625 * scale(t) + (1 - scale(t)) * .625 * .62 - .01) for t in (.45, .7, .98)]
    p.strip(pts, .05, .05, white, [(0, 0, 1)] * 3)
    p.strip([(0, 1.6, -.57), (0, .2, -.42)], .05, .03, dark, [(0, 0, -1)] * 2)
    return p


def firewall():
    """Nose mount: the light section aft, the round 1.25 m stack flange forward for an engine."""
    p = Part('lightNose', (1.25, .4, 1.25))
    rs = skin_radius(1.25)
    p.flange(.2, .625, silver, .035, 1, 48, rs, 16, dark)
    count = 4 * (K + 1)
    square = section(-.2)
    import math as m_
    angs = [m_.atan2(z, x) for x, _, z in square]
    p.loft(fair([square, [(rs * m_.cos(a), .1, rs * m_.sin(a)) for a in angs], [(rs * m_.cos(a), .1475, rs * m_.sin(a)) for a in angs]], .05), white,
           (True, False))
    for sx in (-1, 1):
        p.box((sx * .3, -.05, -.6), (.2, .2, .03), dark, .006)
    return p


parts = {}
for build in (cabin, tail, firewall):
    q = build()
    parts[q.ident] = q.export()
wing_like('lightWing', (5.5, 1.5, .2), [(x, .75, 1.5, .2) for x in (-2.75, -1.5, -.25, 1, 2.25, 2.75)], 11, te=.25, stripe=(2.3, 2.45)).export()
# Tail surfaces: a tailplane with raked tips, a fin with a swept leading edge and a dorsal fillet at its root
# (span along X as every surface: the root is -X), and their rectangular movables.
wing_like('lightTailplane', (1.6, .7, .09), [(-.8, .35, .7, .09), (.3, .35, .7, .082), (.8, .16, .46, .06)], 9, te=.5).export()
wing_like('lightFin', (1.5, .9, .09), [(-.75, .45, .9, .09), (-.5, .2, .65, .085), (.75, -.04, .41, .06)], 9, te=.5).export()
for ident, span, chord, thick in (('lightElevator', 1.6, .4, .07), ('lightRudder', 1.4, .45, .07)):
    control_surface(ident, span, chord, thick, True).export()
scaled_copy('lightWheel', 'wheel', .45 / .7)
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(ROOT, 'assets-source', 'light-aircraft.blend'))
print('COMPLETE light aircraft')
