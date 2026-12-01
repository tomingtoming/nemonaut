"""HS-20, 2 m convex ablative shield: a tiled dish (game -Y faces the flow) on a ribbed bulkhead with the
1.25 m stack flange. Run with  blender --background --python assets-source/generate_heat_shield.py
"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from nemonaut_kit import *

reset_scene()
char = material('Charcoal ablative substrate', (.043, .029, .022), 0, .94)
tiles = [material('Phenolic tile %d' % i, (.16 + i * .009, .092 + i * .006, .048 + i * .004), 0, .88) for i in range(5)]
metal = material('Titanium mounting rim', (.31, .34, .36), .85, .35)
ivory = material('Insulated rear bulkhead', (.74, .72, .64), .12, .55)

p = Part('heatShield', (2, .28, 2))
n = 64


def dish(r):
    """Height of the substrate's flow face at radius r; the tiles stand 14 mm proud of it."""
    return -.126 + .105 * r * r


LIFT = .014
p.lathe([(dish(0), 0)] + [(dish(r), r) for r in (.2, .4, .6, .8, .93)] + [(-.052, 1., .012), (.045, 1., .012), (.085, .955)], char, n,
        (False, False), flip=True)
p.lathe([(.085, .955), (.085, .93), (.102, .9, .01), (.102, .66)], ivory, n, (False, False))
p.flange(.14, .625, metal, .035, 1, 48, .59, 16, char)
p.lathe([(.102, .66), (.102, .59), (.11, .59)], char, 48, (False, False))
for a in angles(12, math.pi / 12):
    p.strip([(.67 * math.cos(a), .102, .67 * math.sin(a)), (.9 * math.cos(a), .102, .9 * math.sin(a))], .03, .018, ivory,
            [(0, 1, 0)] * 2)


def tile(lo, hi, start, end, m):
    """Raised tile over the annular sector [lo, hi] x [start, end]: top face and a skirt down to the dish."""
    segs = max(1, math.ceil((end - start) / math.radians(15)))
    top, foot = [], []
    outline = [(lo, start + (end - start) * i / segs) for i in range(segs + 1)] if lo > 0 else [(0, start)]
    outline += [(hi, end - (end - start) * i / segs) for i in range(segs + 1)]
    for r, a in outline:
        top.append((r * math.cos(a), dish(r) - LIFT, r * math.sin(a)))
        foot.append((r * math.cos(a), dish(r) + .002, r * math.sin(a)))
    count = len(outline)
    faces = [tuple(range(count))] if lo == 0 else [
        (i, i + 1, count - 2 - i, count - 1 - i) for i in range(segs)]
    faces += [(i, count + i, count + (i + 1) % count, (i + 1) % count) for i in range(count)]
    p.add(top + foot, faces, m)


for i in range(8):
    tile(0, .16, TAU * i / 8, TAU * (i + 1) / 8 + 1e-4, tiles[2])
for ring, (lo, hi, count) in enumerate([(.166, .3, 16), (.306, .45, 24), (.456, .6, 32), (.606, .75, 40), (.756, .88, 48), (.886, .985, 56)]):
    for i in range(count):
        a = TAU * i / count + ring * .087
        gap = .003 / lo
        tile(lo, hi, a + gap, a + TAU / count - gap, tiles[(i + ring * 2) % 5])
p.export()
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(ROOT, 'assets-source', 'heat-shield.blend'))
