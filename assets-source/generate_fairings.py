"""Payload fairing halves at 1.25 / 2.5 / 3.75 m base diameter (outer diameter 1.5x the base).
Run with  blender --background --python assets-source/generate_fairings.py
One part is ONE half, standing on the +X side of its split plane; the box is centred, so the split plane
is the part's -X face and the stack axis runs down it: the base node is at (-size.x/2, -size.y/2, 0).
"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from nemonaut_kit import *
from nemonaut_family import *

reset_scene()
for ident, base in (('fairingHalfSmall', 1.25), ('fairingHalfMedium', 2.5), ('fairingHalfLarge', 3.75)):
    k = base / 1.25
    Ro, H = .9375 * k, 3 * k
    p = Part(ident, (Ro, H, 2 * Ro))
    y0 = -H / 2
    barrel = y0 + 1.75 * k
    profile = [(y0, .625 * k), (y0 + .06 * k, .625 * k), (y0 + .3 * k, Ro), (y0 + .8 * k, Ro), (y0 + 1.3 * k, Ro), (barrel, Ro)]
    for i in range(1, 9):
        t = i / 8
        profile.append((barrel + (H / 2 - barrel) * t, max(.012 * k, Ro * math.cos(t * math.pi / 2) ** .75)))
    # Ring frames as narrow steps on the inside (stations just above and below each keep them local), a
    # stringer between them every 30 degrees, and the half's own base ring segment in bare metal.
    frames = (y0 + .8 * k, y0 + 1.3 * k, barrel)
    w = .035 * k ** .5
    extra = [(y + s * w, Ro) for y in frames for s in (-2, -1, 1, 2)]
    profile = sorted(set(profile + extra))
    ribbed = tuple(y + s * w for y in frames for s in (-1, 1))
    half_shell(p, profile, white, 16 if base < 2 else 24, .03 * k ** .5, ribbed, .09 * k ** .5, (y0 + .06 * k, y0 + .3 * k), orange)
    half_shell(p, [(y0, .625 * k), (y0 + .05 * k, .625 * k)], silver, 16 if base < 2 else 24, .1 * k ** .5)
    for i in range(1, 6):
        a = -math.pi / 2 + math.pi * i / 6
        r = Ro - .03 * k ** .5
        p.strip([(r * math.cos(a), y0 + .85 * k, r * math.sin(a)), (r * math.cos(a), barrel - .05 * k, r * math.sin(a))], .04 * k ** .5, .05 * k ** .5,
                silver, [(-math.cos(a), 0, -math.sin(a))] * 2, taper=False)
    # Latch housings along the split line, seen from outside as the seam's hardware.
    for y in (y0 + .55 * k, y0 + 1.05 * k, y0 + 1.55 * k):
        for z in (-1, 1):
            p.box((.03 * k, y, z * (Ro - .025 * k)), (.06 * k, .12 * k, .05 * k), dark, .008 * k)
    # Centre the box: the split plane becomes the -X face.
    for g in p.nodes.values():
        g['verts'] = [v - Vector((Ro / 2, 0, 0)) for v in g['verts']]
    p.export()
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(ROOT, 'assets-source', 'fairings.blend'))
