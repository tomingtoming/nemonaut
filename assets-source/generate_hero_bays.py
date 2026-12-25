"""What closes the foot of a stage round its engines (src/engine-bays.ts lays it out for each craft): engine-bay.glb.
  Blanket   quilted heat blanket on the base plate, radius 1, hanging down from Y = 0: battens, screws, an edge strip
  Boot      three folds of fabric round an engine's mounting, inner radius 1, with its clamp
  Feed      ring main of the propellants, radius 1, on its brackets
  FeedLine  a branch from the ring (X = 0) to an engine (X = 1), radius .1 of its length, with flanges and a bellows
"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from nemonaut_hero import *

reset_scene()
V = Vector


def engine_bay(level=0):
    p = Hero('engine-bay', (2, .3, 2), None, level)
    n = 96
    p.apart |= {'Boot', 'Feed', 'FeedLine'}
    if level:
        return light(p)
    drop = lambda r: -.012 - .012 * math.sin(math.pi * min(1, r))
    p.default = 'Blanket'
    # Rings close enough together to follow any section of the stage.
    with p.tone(soot=lambda v: .30 * max(0, 1 - math.hypot(v.x, v.z) / .9)):
        p.lathe([(drop(r), r) for r in (0, .12, .25, .4, .55, .7, .82, .92, .975)][::-1], 'ceramic', n, (False, False), flip=True)
    p.lathe([(-.03, .998), (-.03, .965), (-.012, .962)][::-1], 'aluminium', n, (False, False), flip=True)
    for a in angles(48):
        p.bolt(polar(a, .982, -.0305) @ turn('X', math.pi), .006)
    for a in angles(12, .13):
        path = [V((r * math.cos(a), drop(r) - .0015, r * math.sin(a))) for r in (.16, .35, .55, .75, .955)]
        p.strip(path, .018, .003, 'aluminium', [(0, -1, 0)] * 5, taper=False)
        for r in (.26, .45, .65, .85):
            p.bolt(move(r * math.cos(a), drop(r) - .0045, r * math.sin(a)) @ turn('X', math.pi), .005)
    with p.node('Boot'):
        folds = [(.0, 1.34), (-.05, 1.36, .02)]
        for i in range(3):
            y = -.07 - .16 * i
            folds += [(y, 1.16 - .04 * i), (y - .05, 1.30 - .06 * i), (y - .11, 1.30 - .06 * i)]
        folds += [(-.56, 1.04), (-.60, 1.0)]
        p.lathe(folds[::-1], 'fabric', 40, (False, False))
        p.lathe([(-.075, 1.38), (-.075, 1.44, .01), (-.02, 1.44, .01), (-.02, 1.38)], 'aluminium', 40, (False, False))
        p.lathe([(-.62, .99), (-.62, 1.06, .01), (-.55, 1.06, .01), (-.55, 1.0)], 'steel', 40, (False, False))
        for a in angles(16):
            p.bolt(polar(a, 1.41, -.075) @ turn('X', math.pi), .022)
    with p.node('Feed'):
        p.torus(1, .085, 0, 'foilSilver', 72, 14)
        for a in angles(8, .2):
            q = polar(a, 1, 0)
            t = turn('Y', -a)
            p.lathe([(-.03, .086), (-.03, .098, .004), (.03, .098, .004), (.03, .086)], 'steel', 20, (False, False), move(math.cos(a), 0, math.sin(a)) @ t @ turn('X', math.pi / 2))
            p.box((math.cos(a), .16, math.sin(a)), (.05, .2, .03), 'aluminium', .005)
    with p.node('FeedLine'):
        X = turn('Z', -math.pi / 2)
        p.lathe([(0, .07), (.30, .07)], 'foilSilver', 24, (False, False), X)
        folds = []
        for i in range(5):
            y = .34 + .032 * i
            folds += [(y - .008, .072), (y + .008, .094)]
        p.lathe(folds + [(.492, .072)], 'steel', 24, (False, False), X)
        p.lathe([(.52, .07), (1.0, .07)], 'foilSilver', 24, (False, False), X)
        for y in (.31, .50):
            p.lathe([(y - .014, .07), (y - .014, .108, .004), (y + .014, .108, .004), (y + .014, .07)], 'steel', 24, (False, False), X)
            for a in angles(8):
                p.bolt(X @ polar(a, .095, y + .014), .009)
        p.lathe([(.72, .071), (.72, .082, .003), (.76, .082, .003), (.76, .071)], 'steel', 24, (False, False), X)
        p.box((.74, .13, 0), (.04, .12, .03), 'aluminium', .004)
    return p


def light(p):
    """The same for the lighter tiers: a base has up to nine boots, each a hand wide in the picture."""
    p.default = 'Blanket'
    with p.tone(soot=lambda v: .30 * max(0, 1 - math.hypot(v.x, v.z) / .9)):
        p.lathe([(-.012 - .012 * math.sin(math.pi * r), r) for r in (0, .3, .6, .85, .975)][::-1], 'ceramic', 40, (False, False), flip=True)
    p.lathe([(-.03, .998), (-.03, .965), (-.012, .962)][::-1], 'aluminium', 40, (False, False), flip=True)
    with p.node('Boot'):
        p.lathe([(-.60, 1.0), (-.50, 1.16), (-.42, 1.08), (-.30, 1.26), (-.22, 1.12), (-.10, 1.32), (.0, 1.34)], 'fabric', 16, (False, False))
        p.lathe([(-.075, 1.30), (-.075, 1.44), (-.02, 1.44)], 'aluminium', 16, (False, False))
        p.lathe([(-.62, .99), (-.62, 1.06), (-.55, 1.06)], 'steel', 16, (False, False))
    with p.node('Feed'):
        p.torus(1, .085, 0, 'foilSilver', 32, 6)
    with p.node('FeedLine'):
        X = turn('Z', -math.pi / 2)
        p.lathe([(0, .07), (.33, .07), (.36, .092), (.47, .092), (.50, .07), (1.0, .07)], 'foilSilver', 8, (False, False), X)
    return p


for level in LEVELS if 'LEVELS' in globals() else (0, 1):
    engine_bay(level).export(reach=None, fit=True)
