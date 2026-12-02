"""Radial decoupler and the cosmetic equipment kit: dish antennas, whip antenna, floodlight, ladder, camera
mast, radiator panel. Run with  blender --background --python assets-source/generate_equipment.py
Mounting faces (the catalogue's surfaceMount): the radial decoupler stands on -X (core) and carries the
booster on +X; everything else stands on -Y, except the ladder and the radiator, which lie on -Z.
Nothing here lights or transmits: the floodlight's lens is glass, no light source.
"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from nemonaut_kit import *
from nemonaut_family import *

reset_scene()
ONLY = set(filter(None, os.environ.get('NEMONAUT_ONLY', '').split(',')))


def radial_decoupler():
    """Saddle on the core (-X), saddle for the booster (+X), a separation plane with pushers between."""
    p = Part('radialDecoupler', (.3, .8, .5))
    for sign, m in ((-1, white), (1, white)):
        p.box((sign * .085, 0, 0), (.09, .74, .34), m, .02)
        for z in (-.215, .215):
            # Rails that straddle a curved skin, reaching the box face.
            p.box((sign * .11, 0, z), (.08, .8, .07), silver, .012)
        for y in (-.3, .3):
            p.cyl((sign * .135, y, 0), .03, .03, dark, 6, 0, 'X', flat=True)
    p.box((0, 0, 0), (.085, .66, .27), orange, .012)
    for y in (-.22, .22):
        p.cyl((0, y, 0), .055, .2, dark, 12, .008, 'X')
        p.cyl((0, y, .15), .02, .12, silver, 8, 0, 'X')
        p.cyl((0, y, -.15), .02, .12, silver, 8, 0, 'X')
    return p


def dish(ident, diameter, height):
    """Parabolic dish on a short gimbal mount: reflector with a rim, feed horn on three struts."""
    p = Part(ident, (diameter, height, diameter))
    R, H = diameter / 2, height
    y0 = -H / 2
    depth = .3 * H
    rim = H / 2 - .32 * H
    base = [(rim - depth + depth * (r / R) ** 2, r) for r in (0, .25 * R, .5 * R, .75 * R, .97 * R)]
    p.lathe(base + [(rim, R), (rim - .012 * diameter, R)], white, 32, (False, False), flip=True)
    p.lathe([(rim - .012 * diameter, R)] + [(y - .012 * diameter, r) for y, r in reversed(base)], dark, 32, (False, False), flip=True)
    p.lathe([(y0, .16 * R), (y0 + .04 * H, .16 * R, .01 * H), (y0 + .08 * H, .07 * R), (rim - depth - .01 * H, .07 * R)], silver, 12, (True, False))
    p.sphere((0, rim - depth - .03 * H, 0), (.1 * R, .1 * R, .1 * R), dark, 10, 6)
    top = H / 2
    p.lathe([(top - .14 * H, .035 * R), (top - .1 * H, .07 * R), (top - .02 * H, .07 * R, .01 * H), (top, .03 * R), (top, 0)], silver, 10, (True, False))
    for a in angles(3):
        c, s = math.cos(a), math.sin(a)
        p.tube((.8 * R * c, rim - depth * .36, .8 * R * s), (.05 * R * c, top - .1 * H, .05 * R * s), .012 * diameter ** .5, silver, 5, cap=(False, False))
    return p


def whip():
    p = Part('whipAntenna', (.1, 1, .1))
    p.lathe([(-.5, .05), (-.47, .05, .008), (-.44, .025), (-.36, .025, .006), (-.34, .012)], dark, 12, (True, False))
    p.lathe([(-.34, .008), (.47, .004)], silver, 6, (False, False))
    p.sphere((0, .485, 0), (.015, .015, .015), dark, 8, 4)
    for y in (-.2, .1):
        p.cyl((0, y, 0), .012, .03, dark, 6)
    return p


def floodlight():
    p = Part('floodlight', (.3, .3, .3))
    p.box((0, -.135, 0), (.3, .03, .3), dark, .008)
    for x in (-.115, .115):
        p.box((x, -.04, 0), (.02, .18, .05), silver, .006)
    head = move(0, .012, -.01) @ turn('X', math.radians(60)) @ Matrix.Scale(.86, 4)
    p.lathe([(-.1, .06), (-.09, .1, .01), (.07, .13, .01), (.1, .13)], dark, 16, (True, False), at=head)
    p.lathe([(.1, .13), (.1, .118), (.085, .112)], silver, 16, (False, False), at=head)
    p.lathe([(.085, .112), (.092, .06), (.094, 0)], M['blue'], 16, (False, False), at=head)
    return p


def ladder():
    """Ladder lying on -Z: two rails on standoffs, rungs every 0.25 m."""
    p = Part('ladder', (.4, 2, .12))
    for x in (-.18, .18):
        p.box((x, 0, .04), (.04, 2, .04), silver, .008)
        for y in (-.8, 0, .8):
            p.box((x, y, -.02), (.04, .06, .08), dark, .006)
    for i in range(8):
        p.cyl((0, -.875 + .25 * i, .04), .014, .34, silver, 6, 0, 'X')
    return p


def camera_mast():
    p = Part('cameraMast', (.3, 1, .3))
    p.lathe([(-.5, .15), (-.475, .15, .008), (-.455, .04), (.28, .03)], silver, 12, (True, False))
    p.cyl((0, .3, 0), .05, .06, dark, 12, .008)
    p.box((0, .4, 0), (.3, .2, .16), white, .02)
    for x in (-.075, .075):
        p.lathe([(0, .05), (.035, .05, .006), (.035, .04), (.02, .036), (.02, 0)], dark, 12, (False, False), at=move(x, .4, .08) @ turn('X', math.pi / 2))
        p.lathe([(.021, .036), (.024, 0)], M['blue'], 12, (False, False), at=move(x, .4, .08) @ turn('X', math.pi / 2))
    p.box((0, .485, -.02), (.2, .03, .1), dark, .006)
    return p


def radiator():
    """Radiator panel lying on -Z: white fins over a coolant loop, manifolds at both ends."""
    p = Part('radiator', (2, 1, .06))
    p.box((0, 0, -.012), (1.9, .96, .012), silver, .003)
    for i in range(12):
        p.box((-.88 + i * .16, 0, .004), (.14, .94, .02), white, .004)
    for x in (-.97, .97):
        p.cyl((x, 0, 0), .03, 1, dark, 8, .006)
    for y in (-.3, .3):
        p.box((0, y, -.024), (1.9, .05, .012), dark, .003)
    return p


def solar_wing(ident, width, length, thick, panels):
    """Deployed solar wing: `panels` hinged cell panels on a boom, the yoke at the hinge edge (-X when done)."""
    p = Part(ident, (width, length, thick))
    yoke = .06 * length
    step = (length - yoke) / panels
    for i in range(panels):
        y = -length / 2 + yoke + step * (i + .5)
        for sx in (-1, 1):
            p.box((sx * width * .255, y, thick * .1), (width * .47, step * .96, thick * .5), cell, .004)
            p.box((sx * width * .255, y, -thick * .2), (width * .49, step * .98, thick * .3), silver, .004)
        p.cyl((0, y - step / 2, 0), thick * .28, width * .98, dark, 6, 0, 'X')
    p.box((0, yoke / 2, 0), (width * .05, length - yoke, thick), silver, .006)
    p.box((0, -length / 2 + yoke * .25, 0), (width * .3, yoke * .5, thick), dark, .01)
    for sx in (-1, 1):
        p.tube((sx * width * .12, -length / 2 + yoke * .4, 0), (sx * width * .46, -length / 2 + yoke, 0), thick * .22, silver, 6)
    p.box((0, length / 2 - .01, 0), (width, .02, thick), silver, .004)
    # Built along Y; the catalogue's solar parts run along X with the hinge edge at -X.
    for g in p.nodes.values():
        g['verts'] = [Vector((v.y, -v.x, v.z)) for v in g['verts']]
    p.size = (length, width, thick)
    return p


def radiator_large():
    """Deployable radiator wing lying on -Z: three folding panels of fins on a coolant boom."""
    p = Part('radiatorLarge', (2, 6, .08))
    for i in range(3):
        y = -3 + .3 + 1.9 * (i + .5)
        p.box((0, y, -.02), (1.96, 1.84, .016), silver, .004)
        for k in range(12):
            p.box((-.88 + k * .16, y, 0), (.14, 1.8, .024), white, .004)
        p.cyl((0, y - .95, 0), .03, 1.96, dark, 8, .006, 'X')
    for x in (-.97, .97):
        p.cyl((x, .15, 0), .03, 5.7, dark, 8, .006)
    p.box((0, -2.85, 0), (.5, .3, .08), dark, .015)
    p.box((0, 2.99, 0), (2, .02, .08), silver, .004)
    return p


builders = {'radialDecoupler': radial_decoupler, 'dishSmall': lambda: dish('dishSmall', .6, .35),
            'dishLarge': lambda: dish('dishLarge', 1.6, .8), 'whipAntenna': whip, 'floodlight': floodlight, 'ladder': ladder,
            'cameraMast': camera_mast, 'radiator': radiator, 'radiatorLarge': radiator_large,
            'solarLarge': lambda: solar_wing('solarLarge', 2, 8, .08, 4), 'solarArray': lambda: solar_wing('solarArray', 4, 16, .1, 8)}
parts = {ident: build().export() for ident, build in builders.items() if not ONLY or ident in ONLY}
if not ONLY:
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(ROOT, 'assets-source', 'equipment.blend'))
print('COMPLETE equipment: %d' % len(parts))
