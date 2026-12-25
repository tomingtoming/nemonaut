"""Hero parts: the parts the eye lands on (engines, jets, gear, cockpits), built on nemonaut_kit.py.

What a hero part has beyond a kit part
  * Machinery is one mesh per node. A material argument may be the NAME OF A FINISH (src/hero-finishes.ts,
    HERO_FINISHES: 'steel', 'cast', 'bell', 'fabric' ...); all finishes of a node share the material
    `Hero hardware`, one draw call, and each vertex carries its finish number. Surfaces a paint scheme may
    recolour use the PAINT names instead ('skin', 'trim', 'accent'): one more draw call each.
  * Every vertex carries heat tint, soot and baked openness (ambient occlusion, ray cast here against the
    whole part), packed with the finish number into the attribute _TONE (four normalized bytes).
  * Two levels: <ident>.glb (tier high) and <ident>.lod1.glb (medium, low; src/hero-parts.ts lists the
    parts that have one). Builders are written once: seg() lowers segment counts, and what only level 0
    shows stands under `if p.fine`.
  * STACK INTERFACE of hero parts: a closed face of the full catalogue diameter, the skin reaching R with a
    chamfer of 3 mm: no flange, no ribs, nothing standing out.
Work in frames: `with p.at(matrix)`, `with p.node('GimbalNozzle')`, `with p.tone(heat=..., soot=...)` (numbers or
functions of the position in part coordinates) apply to everything added inside them.
"""
import json, struct, contextlib, random
import numpy as np
from mathutils.bvhtree import BVHTree
from nemonaut_kit import *

FINISHES = [n for n in __import__('re').findall(r"^  \['(\w+)', \[", open(os.path.join(ROOT, 'src', 'hero-finishes.ts')).read(),
                                                __import__('re').M)]
PAINTS = {'cowl': ('Cowl enamel', (.78, .8, .8)), 'skin': ('Ceramic | warm white', (.78, .82, .82)), 'trim': ('Graphite alloy', (.045, .065, .085)),
          'accent': ('Safety vermilion', (.95, .20, .035)), 'glass': ('Hero canopy', (.03, .04, .05)),
          # The thick acrylic of a diving sphere.
          'dome': ('Dome clear glass', (.1, .24, .23))}
LEVELS = [int(v) for v in os.environ.get('NEMONAUT_LEVELS', '0,1').split(',')]
AO_RAYS = int(os.environ.get('NEMONAUT_AO', '72'))


def smooth(points, bend, steps=None, tight=None, degrees=15):
    """Polyline with its corners swept into circular arcs of radius `bend` (less where a leg is too short: the
    least radius used is appended to `tight`), a point every 15 degrees or `steps` to a corner."""
    pts = [Vector(q) for q in points]
    if bend <= 0 or len(pts) < 3:
        return pts
    legs = [(b - a).length for a, b in zip(pts, pts[1:])]
    angle = [0] + [(pts[i] - pts[i - 1]).angle(pts[i + 1] - pts[i], 0) for i in range(1, len(pts) - 1)] + [0]
    want = [bend * math.tan(min(a, 2.6) / 2) for a in angle]
    out = [pts[0]]
    for i in range(1, len(pts) - 1):
        if angle[i] < .02:
            out.append(pts[i])
            continue
        # A leg between two corners is shared in proportion to what they want.
        share = min(1, .98 * legs[i - 1] / max(1e-9, want[i - 1] + want[i]), .98 * legs[i] / max(1e-9, want[i] + want[i + 1]))
        t = want[i] * share
        radius = bend * share
        if tight is not None:
            tight.append(radius)
        q, a, b = pts[i], (pts[i - 1] - pts[i]).normalized(), (pts[i + 1] - pts[i]).normalized()
        centre = q + (a + b).normalized() * (radius / math.cos(angle[i] / 2))
        r0, r1 = q + a * t - centre, q + b * t - centre
        k = steps or max(2, math.ceil(math.degrees(angle[i]) / degrees))
        axis = a.cross(b)
        if axis.length < 1e-4 or angle[i] > 3.0:
            out.append(q)
            continue
        axis = axis.normalized() * (-1 if (Matrix.Rotation(angle[i], 3, a.cross(b)) @ r0 - r1).length > radius * .01 else 1)
        out.extend(centre + Matrix.Rotation(angle[i] * j / k, 3, axis) @ r0 for j in range(k + 1))
    return out + [pts[-1]]


def walk(path, distance):
    """(point, tangent) at a distance along a polyline."""
    for a, b in zip(path, path[1:]):
        step = (b - a).length
        if distance <= step:
            return a.lerp(b, distance / max(step, 1e-9)), (b - a).normalized()
        distance -= step
    return path[-1], (path[-1] - path[-2]).normalized()


def length_of(path):
    return sum((b - a).length for a, b in zip(path, path[1:]))


class Hero(Part):
    LEAN = set()  # idents whose light level is leaner than others'
    SHRINK = {}  # ident -> factor: built at another part's size by its builder, written that much smaller

    def __init__(self, ident, size, node=None, level=0, origins=None):
        super().__init__(ident, size, node, origins)
        self.shrink = self.SHRINK.get(ident, 1)
        # A light level of what stands in dozens and is seen small: the same silhouette with a third of the triangles.
        self.lean = level > 0 and ident in self.LEAN
        self.level, self.fine = level, level == 0
        self.thrift = .72 if self.shrink > .7 else .5  # share of the segments asked for that level 0 gets
        self._frame, self._heat, self._soot = Matrix.Identity(4), 0.0, 0.0
        self.tones = {}
        self.cull = True  # leave out what lies buried in the part (slow)
        self.fewer, self.small = 1, .14  # share of the segments that round things below this radius get on a very large part
        self.marks = {}  # empty nodes the game reads places from: name -> point
        self.bay_length = {}
        self._owner, self._owners, self._next, self.joints, self.tight = 0, {}, 1, [], []
        self.middle = Vector((0, 0, 0))  # where the model's box has its middle, if not at the part's (`drawn` in the catalogue)
        self.settle = False  # moved to the middle of its box, whose size is then the catalogue's to take
        self.flex = None  # (swinging node, vertex -> share of the swing): what bends between an engine and its base plate
        self.apart = set()  # nodes that swing away (doors): they neither shade the others nor are shaded by them
        self.dim = {}  # node -> share of the light that reaches it where the craft shades it, not the part
        self.soften = {}  # node -> exponent (< 1) that opens up its baked shading

    def seg(self, n):
        """Segments of a round thing asked for as `n`: 72 % of a large count at level 0, a third (at least 8) below."""
        if self.lean:
            return 24 if n >= 64 else max(6, round(n * .2 / 2) * 2)
        if not self.fine:
            # A multiple of four: the four points that make the size are among them.
            return max(8, round(n * .33 / 4) * 4)
        return max(6, round(n * (self.thrift if n > 16 else 1) / 2) * 2)

    # ---- contexts
    @contextlib.contextmanager
    def at(self, matrix):
        old = self._frame
        self._frame = old @ matrix
        yield self
        self._frame = old

    @contextlib.contextmanager
    def node(self, name):
        old = self.default
        self.default = name
        yield self
        self.default = old

    @contextlib.contextmanager
    def tone(self, heat=None, soot=None):
        old = self._heat, self._soot
        if heat is not None:
            self._heat = heat
        if soot is not None:
            self._soot = soot
        yield self
        self._heat, self._soot = old

    @contextlib.contextmanager
    def own(self):
        """What is added inside belongs together: a line and its fittings (finish_joints looks for OTHER bodies)."""
        old = self._owner
        if old == 0:
            self._owner, self._next = self._next, self._next + 1
        yield self._owner
        self._owner = old

    def world(self, v):
        return self._frame @ Vector(v)

    def add(self, verts, faces, m, at=None, node=None, solid=False, flat=False, flip=False):
        frame = self._frame if at is None else self._frame @ at
        super().add(verts, faces, m, frame, node, solid, flat, flip)
        if os.environ.get('NEMONAUT_COUNT'):
            stack = __import__('inspect').stack()
            line = next(f.lineno for f in stack if 'generate' in f.filename)
            line = next(('joint ' + str(f.frame.f_locals['kind']) for f in stack if f.function == 'finish_joints'), line)
            self.kinds = getattr(self, 'kinds', {})
            who = next(f.function for f in stack if f.function not in ('add', 'lathe', 'loft', 'sweep', 'bolt', 'bolts', '<module>', 'pipe', 'box', 'prism', 'cyl') or f.function == 'pipe')
            self.kinds[who] = self.kinds.get(who, 0) + sum(len(f) - 2 for f in faces)
            self.lines = getattr(self, 'lines', {})
            self.lines[line] = self.lines.get(line, 0) + sum(len(f) - 2 for f in faces)
        name = node or self.default
        self._owners.setdefault(name, []).extend([self._owner] * len(faces))
        store = self.tones.setdefault(name, [])
        for v in self.nodes[name]['verts'][len(store):]:
            store.append((self._heat(v) if callable(self._heat) else self._heat,
                          self._soot(v) if callable(self._soot) else self._soot))

    # ---- shading-aware primitives
    def box(self, center, size, m, cut=.008, *args, **named):
        super().box(center, size, m, cut if self.fine else 0, *args, **named)

    def lathe(self, profile, m, n=48, cap=(True, True), at=None, node=None, phase=0.0, flat=False, flip=False):
        """Kit lathe with extra rings on long straight runs: near both ends and along them, so that the dark of a
        joint stays at the joint."""
        if not self.fine:
            profile = [q[:2] for q in profile]  # chamfers are for the near view
        if self.lean and n > 8:
            n = min(n, 24)
        if self.fine and self.fewer < 1 and n >= 12 and max(q[1] for q in profile) < self.small:
            n = max(8, round(n * self.fewer / 2) * 2)
        if self.fine and not flat:
            pts = fillet(profile)
            out = [pts[0]]
            for a, b in zip(pts, pts[1:]):
                step = math.dist(a, b)
                r = max(a[1], b[1])
                if step > .8 * r and step > .02 and min(a[1], b[1]) > 1e-6:
                    e = min(.22 * step, .35 * r)
                    k = max(1, min(6, round(step / (1.6 * r))))
                    marks = sorted({round(e / step, 4), round(1 - e / step, 4), *[round(j / k, 4) for j in range(1, k)]})
                    out += [(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t) for t in marks]
                out.append(b)
            profile = out
        super().lathe(profile, m, n, cap, at, node, phase, flat, flip)

    def sweep(self, points, section, m, normals=None, cap=(True, True), at=None, node=None):
        """As the kit's; an open-ended tube is wound outwards (hero models are single sided)."""
        points = [Vector(q) for q in points]
        rings, normal = [], None
        for i, q in enumerate(points):
            tangent = (points[min(i + 1, len(points) - 1)] - points[max(i - 1, 0)]).normalized()
            normal = Vector(normals[i]) if normals else tangent.orthogonal() if normal is None else normal
            normal = (normal - tangent * normal.dot(tangent)).normalized()
            side = tangent.cross(normal)
            rings.append([q + side * a + normal * b for a, b in section])
        self.loft(rings, m, cap, at, node, flip=not all(cap))

    def bolts(self, radius, y, count, m, size=.014, up=1, phase=0.0, radial=False, at=None, node=None):
        """Circle of hex heads, 16 triangles each; none below level 0."""
        if not self.fine or size * self.shrink < .0042:
            return
        for a in angles(count, phase):
            frame = polar(a, radius, y) @ (turn('X', math.pi / 2) if radial else turn('X', 0 if up > 0 else math.pi))
            self.bolt(frame if at is None else at @ frame, size, 'fastener' if m == 'steel' else m, node)

    def bolt(self, frame, size, m='fastener', node=None):
        self.lathe([(0, size), (size * .75, size * .9)], m, 6, (False, True), frame, node, flat=True)

    # ---- tubes and lines
    # A pipe, strut or cable always says what its two ends are; finish_joints() builds the joint where the end meets
    # the other body and stops the generator if it meets none.
    #   'weld'    a fillet bead along the true line of intersection        'nut'     union nut on a hex boss
    #   'flange'  weld bead, then a bolted flange pair on the pipe           'plug'    round cable connector on a boss
    #   'port'    bolted flange pair right at the end, on another open end   'gland'   flanged gland (base plate)
    #   'lug'     eye end between two ears on a pad (struts)                 'outlet'  an open exhaust
    #   'in'      runs into a body the caller has modelled as its joint: only checked
    def pipe(self, points, radius, m, n=10, bend=None, ends=None, node=None, clamps=0, stand=None, bolts=8, steps=None, clamp_m='steel', joint_m=None):
        """Round line through the points with swept bends (1.6 diameters unless told otherwise)."""
        if ends is None:
            line = next(f.lineno for f in __import__('inspect').stack() if 'generate' in f.filename)
            raise SystemExit('%s: pipe at line %d does not say how it ends' % (self.ident, line))
        if not self.fine and radius < (.02 if self.lean else .0085) * min(self.size[0], 2.5):
            return [Vector(q) for q in points]
        ends = (ends, ends) if isinstance(ends, str) else ends
        tight = []
        path = smooth(points, radius * 3.2 if bend is None else bend, steps if self.fine else 2, tight, 20 if radius > .02 else 30)
        if tight and min(tight) < radius * 1.6 and radius > .008:
            self.tight.append((round(min(tight) / radius / 2, 2), round(radius, 3)))
        if self.fine:
            fine = [path[0]]
            for i, (a, b) in enumerate(zip(path, path[1:])):
                step = (b - a).length
                marks = []
                if i == 0 and step > 5 * radius:
                    marks.append(1.6 * radius / step)
                if step > 14 * radius and radius > .009:
                    k = max(1, min(6, int(step / (10 * radius))))
                    marks += [j / k for j in range(1, k) if 1.6 * radius / step < j / k < 1 - 1.6 * radius / step]
                if i == len(path) - 2 and step > 5 * radius:
                    marks.append(1 - 1.6 * radius / step)
                fine += [a.lerp(b, t) for t in marks] + [b]
            path = fine
        if self.fine and self.fewer < 1 and n >= 10:
            n = max(8, round(n * .75 / 2) * 2)
        with self.own() as owner:
            super().pipe(path, radius, m, (n if n <= 16 else max(16, self.seg(n))) if self.fine else max(4, min(n // 2 + 1, 12)), 0, (False, False), None, node)
            world = [self.world(q) for q in path]
            for kind, run in ((ends[0], world), (ends[1], world[::-1])):
                self.joints.append(dict(kind=kind, run=run, radius=radius, m=joint_m or m, owner=owner, node=node or self.default, bolts=bolts,
                                        tone=(self._heat, self._soot)))
            if clamps and self.fine:
                total = length_of(world)
                count = max(1, int(total / clamps))
                for i in range(count):
                    q, d = walk(world, total * (i + .5) / count)
                    side = stand(q) if callable(stand) else stand
                    self.joints.append(dict(kind='clamp', run=[q, q + d], radius=radius, m=clamp_m, owner=owner, node=node or self.default, bolts=0, side=side,
                                            tone=(0, 0)))
        return path

    def tube(self, a, b, radius, m, n=8, ends='lug', node=None):
        """Straight strut."""
        return self.pipe([a, b], radius, m, n, 0, ends, node)

    def line(self, points, radius, m='steel', bend=None, n=7, clamps=.24, stand=None, ends=('nut', 'nut')):
        """Small fluid line with nuts and stand-off clamps."""
        return self.pipe(points, radius, m, n, radius * 5 if bend is None else bend, ends, None, clamps, stand or (0, 0, 1), 0, 2 if radius < .012 else None)

    def harness(self, points, radius=.007, m='kapton', bend=None, ties=.13, ends=('plug', 'plug'), n=6, clamps=.3, stand=None):
        """Cable bundle: plugs, lacing, clamps."""
        path = self.pipe(points, radius, m, n, radius * 8 if bend is None else bend, ends, None, clamps, stand or (0, 0, 1))
        if self.fine:
            with self.own():
                total = length_of(path)
                for i in range(int(total / ties)):
                    q, d = walk(path, ties * (i + .7))
                    self.lathe([(-.003, radius), (-.003, radius + .0014), (.003, radius + .0014), (.003, radius)], 'cable', 6, (False, False), along(d, q))
        return path

    # ---- joints
    def _field(self):
        """BVH of all faces with the owner of each."""
        verts, faces, owners = [], [], []
        self._face_nodes = []
        for name, g in self.nodes.items():
            base = len(verts)
            verts += g['verts']
            for f, o in zip(g['faces'], self._owners[name]):
                for i in range(1, len(f) - 1):
                    faces.append((base + f[0], base + f[i], base + f[i + 1]))
                    owners.append(o)
                    self._face_nodes.append(name)
        return BVHTree.FromPolygons(verts, faces, all_triangles=True), owners

    def _meet(self, field, origin, direction, reach, owner, facing=True):
        """First hit of a ray on a body of another owner: (point, normal, distance)."""
        tree, owners = field
        q, gone = Vector(origin), 0.0
        d = Vector(direction).normalized()
        for _ in range(40):
            hit, normal, index, distance = tree.ray_cast(q, d, reach - gone)
            if hit is None:
                return None
            if owners[index] != owner and (not facing or normal.dot(d) < -.05):
                return hit, normal, gone + distance
            gone += distance + 2e-4
            if gone >= reach:
                return None
            q = Vector(origin) + d * gone
        return None

    def _inside(self, field, q, direction, owner):
        """Whether q lies in a body of another owner: most of the first faces seen from it show their backs."""
        d = Vector(direction).normalized()
        u = d.orthogonal().normalized()
        w = d.cross(u)
        tree, owners = field
        backs, ahead = 0, False
        for e in (d, -d, u, -u, w, -w):
            p_, gone = Vector(q), 0.0
            for _ in range(20):
                hit, normal, index, distance = tree.ray_cast(p_, e, 9)
                if hit is None:
                    break
                if owners[index] != owner:
                    backs += normal.dot(e) > 0
                    if e is d:
                        ahead = normal.dot(e) > 0
                    break
                p_ = hit + e * 2e-4
        return ahead and backs >= 4

    def _near(self, field, q, tolerance, owner):
        tree, owners = field
        return any(owners[index] != owner for _, _, index, _ in tree.find_nearest_range(q, tolerance))

    def finish_joints(self):
        """Builds the joint at every pipe end; a missing partner is an error."""
        field = self._field()
        jobs, self.joints = self.joints, []
        faults = []
        frame, self._frame = self._frame, Matrix.Identity(4)
        for j in jobs:
            kind, run, radius, node = j['kind'], j['run'], j['radius'], j['node']
            self._owner = j['owner']
            where = tuple(round(v, 3) for v in run[0])
            with self.node(node), self.tone(*j['tone']):
                if kind == 'clamp':
                    self._clamp(field, j)
                    continue
                if kind in ('outlet',):
                    continue
                if self.flex:
                    self._swing_check(field, run[0], radius, node, j['owner'], faults, kind)
                if kind in ('port', 'in', 'gland'):
                    if not self._near(field, run[0], radius * 1.7 + .006, j['owner']):
                        faults.append('%s end r=%.3f at %s touches nothing' % (kind, radius, where))
                    out = (run[1] - run[0]).normalized()
                    if kind == 'port':
                        self.flange_pair(run[0] + out * max(.006, radius * .14), out, radius, 'steel', j['bolts'])
                    elif kind == 'gland':
                        self.gland(run[0], out, radius)
                    continue
                # Come along the pipe towards the end until another body is met.
                total = length_of(run)
                hit = None
                # Not from too far (it would meet what it only passes), but from outside the body it ends in.
                for start in sorted({min(total * .97, v) for v in (max(radius * 7, .05), .07, .1, max(radius * 14, .16), .3, .6, 1.2, total * .66, total * .8, radius * 2.4, radius * 4) if v > radius * 2}):
                    marks, done = [start], 0.0
                    for u, v in zip(run, run[1:]):
                        done += (v - u).length
                        if done < start:
                            marks.append(done)
                    marks = sorted(set(marks), reverse=True) + [0.0]
                    q0 = walk(run, start)[0]
                    if self._inside(field, q0, run[0] - q0, j['owner']):
                        continue
                    for far, near in zip(marks, marks[1:]):
                        q, e = walk(run, far)[0], walk(run, near)[0]
                        if (e - q).length < 1e-6:
                            continue
                        extra = radius * 1.2 + .006 if near == 0 else 0
                        hit = self._meet(field, q, e - q, (e - q).length + extra, j['owner'])
                        if hit:
                            axis = (e - q).normalized()
                            break
                    if hit:
                        break
                if not hit:
                    faults.append('%s end r=%.3f at %s meets no body' % (kind, radius, where))
                    continue
                self._joint(field, kind, hit, axis, j)
        self._owner, self._frame = 0, frame
        if faults:
            print('\n'.join('JOINT FAULT %s: %s' % (self.ident, f) for f in faults), flush=True)
            if not os.environ.get('NEMONAUT_LOOSE'):
                raise SystemExit('%s: %d loose ends' % (self.ident, len(faults)))
        if self.tight:
            print('  tight bends (diameters, radius):', sorted(self.tight)[:8])

    def _swing_check(self, field, q, radius, node, owner, faults, kind):
        """An end on the swinging part of an engine may hold on to the fixed one only where nothing moves, and the other
        way round: anything else tears when the engine swings."""
        tree, owners = field
        moving, sway = self.flex
        near = {self._face_nodes[i] == moving for _, _, i, _ in tree.find_nearest_range(q, radius * 1.8 + .008) if owners[i] != owner}
        if near and (node == moving) not in near and sway(q) > .08:
            faults.append('%s end r=%.3f at %s tears off when the engine swings (%.2f)' % (kind, radius, tuple(round(v, 3) for v in q), sway(q)))

    def _joint(self, field, kind, hit, axis, j):
        point, normal, _ = hit
        radius, m = j['radius'], j['m']
        out = -axis
        if kind in ('weld', 'flange'):
            if not self.fine and radius < .02:
                return
            n = 12 if self.fine else 8
            side = axis.orthogonal().normalized()
            other = axis.cross(side)
            back = radius * 2.6 + .004
            low, mid, high = [], [], []
            leg = min(.55 * radius, .03) + .0015
            missed, feet = 0, []
            for i in range(n):
                a = TAU * i / n
                e = side * math.cos(a) + other * math.sin(a)
                got = self._meet(field, point + e * radius + out * back, axis, back * 2.4, j['owner'])
                foot = got[0] if got else point + e * radius
                missed += got is None
                feet.append((foot - point).dot(out))
                nrm = got[1] if got else normal
                spread_ = self._meet(field, point + e * (radius + leg) + out * back, axis, back * 2.4, j['owner'])
                far = spread_[0] if spread_ and (spread_[0] - foot).length < leg * 3.2 else foot + (e - nrm * e.dot(nrm)).normalized() * leg
                low.append(far - nrm * .0008)
                mid.append(foot + e * leg * .28 + nrm * leg * .28)
                high.append(foot + e * .0004 + out * leg)
            if missed or max(feet) - min(feet) > radius * 1.5:
                # A pipe as thick as what it runs into, or meeting it aslant: a forged branch fitting instead of a bead.
                r_, b = radius, along(out, point)
                self.lathe([(-r_ * .9, r_ * 1.18), (r_ * .55, r_ * 1.24, .002), (r_ * .8, r_ * 1.12), (r_ * 1.05, r_ * 1.0)], 'cast', self.seg(24), (True, False), b)
                if kind == 'flange':
                    self.flange_pair(point + out * (radius * 1.6 + .012), out, radius, 'steel', j['bolts'])
                return
            with self.tone(heat=max(.3, j['tone'][0] if not callable(j['tone'][0]) else .3)):
                self.loft([low, mid, high], m, (False, False), flip=self._winds(low, high, axis))
            if kind == 'flange':
                self.flange_pair(point + out * (leg + radius * .55 + .012), out, radius, 'steel', j['bolts'])
        elif kind == 'nut':
            if not self.fine:
                return
            base = along(normal, point)
            self.lathe([(-.004, radius * 1.9), (radius * .9, radius * 1.9), (radius * 1.1, radius * 1.6)], 'steel', 6, (False, True), base, flat=True)
            r_ = radius * 1.62
            q = point + out * radius * .9
            self.lathe([(0, r_), (r_ * 1.5, r_), (r_ * 1.7, r_ * .8), (r_ * 2.3, radius * 1.05)], 'brass' if radius < .008 else 'steel', 6, (False, False), along(out, q), flat=True)
        elif kind == 'plug':
            r_ = radius * 1.8
            if self.fine:
                self.lathe([(-.005, r_ * 1.35), (.003, r_ * 1.35, .001), (.003, r_ * 1.05), (.007, r_ * 1.05)], 'aluminium', 10, (False, False), along(normal, point))
            q = point + out * .003
            self.lathe([(0, r_), (r_ * .8, r_), (r_ * .85, r_ * 1.16), (r_ * 1.7, r_ * 1.16), (r_ * 1.75, r_ * .95), (r_ * 2.5, radius * 1.05)], 'anodBlack', 10 if self.fine else 6, (False, False), along(out, q))
        elif kind == 'lug':
            # Pad on the body, two ears, the strut's eye on a pin between them.
            t = max(.004, radius * .55)
            across = axis.cross(normal)
            across = across.normalized() if across.length > .05 else axis.orthogonal().normalized()
            up = normal
            third = up.cross(across)
            base = Matrix.Translation(point) @ Matrix((tuple(across), tuple(up), tuple(third))).transposed().to_4x4()
            h = radius * 1.7
            if self.fine:
                self.box((0, t * .3, 0), (radius * 4.6, t * 1.2, radius * 4.2), m, 0, at=base)
                for s_ in (-1, 1):
                    self.prism([(-radius * 1.5, 0), (radius * 1.5, 0), (radius * .7, h + radius * .8), (-radius * .7, h + radius * .8)], t, m,
                               at=base @ move(s_ * (radius * .72 + t / 2), 0, 0) @ turn('Y', math.pi / 2))
                self.cyl((0, h, 0), radius * .55, radius * 1.45 + 2 * t + .008, 'fastener', 6, 0, 'X', at=base, flat=True)
                self.cyl((0, h, 0), radius * 1.15, radius * 1.4, m, 8, 0, 'X', at=base)

    @staticmethod
    def _winds(low, high, axis):
        """Whether a ring strip built low to high needs turning so that it faces outwards."""
        c = sum(low, Vector()) / len(low)
        a, b, d = low[0], low[1], high[0]
        return (b - a).cross(d - a).dot(a - c) < 0

    def _clamp(self, field, j):
        """Band clamp on a post that reaches the nearest body on the side it is asked to stand on; none, no clamp."""
        q, d, radius = j['run'][0], (j['run'][1] - j['run'][0]).normalized(), j['radius']
        side = j['side'] or (0, 0, 1)
        best = None
        first = Vector(side)
        first = first - d * first.dot(d)
        if first.length < 1e-3:
            first = d.orthogonal()
        first.normalize()
        for i in range(8):
            e = turn(d, TAU * i / 8).to_3x3() @ first
            hit = self._meet(field, q, e, .075 + radius * 3, j['owner'])
            if hit and (best is None or hit[2] < best[0] * (.7 if i else 1)):
                best = (hit[2], e, hit[0], hit[1])
        if not best:
            return
        distance, e, foot, normal = best
        width = max(.008, radius * .8)
        self.lathe([(-width / 2, radius * .99), (-width / 2, radius + .002), (width / 2, radius + .002), (width / 2, radius * .99)], j['m'], 8, (False, False), along(d, q))
        if distance > radius + .002:
            third = d.cross(e)
            frame = Matrix.Translation(q + e * (radius + distance) / 2) @ Matrix((tuple(third), tuple(d), tuple(e))).transposed().to_4x4()
            self.box((0, 0, 0), (.0035, width, distance - radius + .004), j['m'], 0, at=frame)
            self.box((third.dot(third) * .006, 0, (distance - radius) / 2 - .001), (.014, width, .003), j['m'], 0, at=frame)

    def gland(self, point, out, r, m='steel'):
        """Where a line passes a base plate: a flanged gland with fasteners."""
        frame = along(out, point)
        self.lathe([(-.004, r * 2.1), (.005, r * 2.1, .002), (.005, r * 1.35), (.02, r * 1.25, .002), (.02, r * .95)], m, self.seg(16), (False, False), frame)
        if r > .009:
            self.bolts(r * 1.75, .005, 6, 'steel', max(.0035, r * .16), at=frame)

    def torus(self, radius, tube, y, m, n=48, k=8, at=None, node=None):
        return super().torus(radius, tube, y, m, n, 4 if self.lean else k, at, node)

    def flange_pair(self, point, direction, radius, m='steel', bolts=8, width=None, gasket=True):
        """Bolted joint of a duct of this radius: two discs, the gasket line between them, bolts through."""
        if self.lean:
            return
        t = max(.007, radius * .16)
        w = width or radius + max(.016, radius * .3)
        frame = along(direction, point)
        n = 14 if radius < .03 and self.fine else self.seg(22 if radius < .04 else 28 if radius < .09 else 36)
        g = .0016 if gasket and self.fine else 0
        for s in ((-1, 1) if self.fine else (0,)):
            lo, hi = (s * g if s > 0 else -t - g, t + g if s > 0 else -g) if s else (-t, t)
            edge = (.0016,) if radius > .055 else ()
            self.lathe([(lo, radius * .96), (lo, w, *edge), (hi, w, *edge), (hi, radius * .96)], m, n, (False, False), frame)
        if self.fine:
            if gasket and radius > .03:
                self.lathe([(-g, w - .003), (g, w - .003)], 'rubber', n, (False, False), frame)
            size = min(.0085, (w - radius) * .42)
            for side in (1, -1) if radius > .045 else (1,):
                self.bolts((w + radius) / 2 + .001, side * (t + g), bolts, 'steel', size, up=side, at=frame)

    def bellows(self, a, b, radius, m='steel', folds=5, depth=.18):
        """Metal bellows between two points."""
        a, b = Vector(a), Vector(b)
        length = (b - a).length
        frame = along(b - a, a)
        if not self.fine:
            return self.lathe([(0, radius), (0, radius * (1 + depth * .5)), (length, radius * (1 + depth * .5)), (length, radius)], m, self.seg(20),
                              (False, False), frame)
        profile = [(0, radius)]
        for i in range(folds):
            y0, y1 = length * i / folds, length * (i + 1) / folds
            h = y1 - y0
            profile += [(y0 + h * .2, radius * (1 + depth * .15)), (y0 + h * .35, radius * (1 + depth)), (y0 + h * .65, radius * (1 + depth)),
                        (y0 + h * .8, radius * (1 + depth * .15))]
        profile.append((length, radius))
        self.lathe(profile, m, 24, (False, False), frame)

    def taper(self, points, radii, m, n=12, cap=(True, True)):
        """Duct through the points whose radius changes from point to point."""
        points = [Vector(q) for q in points]
        if self.lean:
            n = min(n, 6)
        rings, normal = [], None
        for i, (q, r) in enumerate(zip(points, radii)):
            t = (points[min(i + 1, len(points) - 1)] - points[max(i - 1, 0)]).normalized()
            normal = t.orthogonal() if normal is None else normal
            normal = (normal - t * normal.dot(t)).normalized()
            side = t.cross(normal)
            rings.append([q + side * (r * math.cos(TAU * j / n)) + normal * (r * math.sin(TAU * j / n)) for j in range(n)])
        self.loft(rings, m, cap, flip=not all(cap))

    # ---- machine elements (local frames)
    def volute(self, pitch, r1, m, start=0.0, sweep=1.94 * math.pi, outlet=.1, hand=1, n=11, steps=22, y=0.0, exit_radius=None):
        """Scroll casing in the plane Y = y round the frame's axis: a round section that swells with the turn (area
        proportional to the angle) from a tongue hidden under the discharge, and leaves on the tangent. A
        cover disc closes its inner side. `outlet`: length of the discharge cone. Returns (end, direction)."""
        n, steps = (n, steps) if self.fine else (6, 8) if self.lean else (10, 14)
        inner = pitch * .82
        points, radii = [], []
        at = lambda a, r: Vector((math.cos(a) * (pitch + r * .62), y, math.sin(a) * (pitch + r * .62)))
        for i in range(steps + 1):
            s = i / steps
            r = r1 * math.sqrt(.04 + .96 * s)
            points.append(at(start + hand * sweep * s, r))
            radii.append(r)
        a = start + hand * sweep
        tangent = Vector((-math.sin(a), 0, math.cos(a))) * hand
        end = points[-1] + tangent * outlet
        last = exit_radius or r1
        for t in ((.25, .6, 1) if self.fine else (1,)):
            points.append(points[steps] + tangent * outlet * t)
            radii.append(r1 + (last - r1) * t)
        self.taper(points, radii, m, n)
        # Covers over the scroll's inner side, following its swelling only on average: flat rings with a lip.
        h = r1 * .78
        self.lathe([(y - h, inner * .55), (y - h, pitch + r1 * .16, .003), (y - h * .55, pitch + r1 * .34)], m, self.seg(36), (False, False))
        self.lathe([(y + h * .55, pitch + r1 * .34), (y + h, pitch + r1 * .16, .003), (y + h, inner * .55)], m, self.seg(36), (False, False))
        self.bolts(pitch * .96, y + h, 14, 'steel', max(.0035, r1 * .13))
        return end, tangent

    def clevis(self, point, axis, up, width=.05, size=.045, m='steel', pin=True, base=None, base_m=None):
        """Fork lug at `point` (the pin's centre): pin along `axis`, ears rising from a base on the side `up`
        points away from. `base` = distance from the pin to the mounting face."""
        axis, up = Vector(axis).normalized(), Vector(up).normalized()
        up = (up - axis * up.dot(axis)).normalized()
        third = axis.cross(up)
        frame = Matrix.Translation(point) @ Matrix((tuple(third), tuple(up), tuple(axis))).transposed().to_4x4()
        base = base or size * 1.5
        t = max(.006, size * .22)
        k = 8 if self.fine else 4
        ear = [(size * .5 * math.cos(math.pi * i / k), size * .5 * math.sin(math.pi * i / k)) for i in range(k + 1)]
        ear += [(-size * .62, -base), (size * .62, -base)]
        if not self.fine:
            return self.box((0, (size * .5 - base) / 2, 0), (size * 1.1, base + size * .5, width + 2 * t), m, 0, at=frame)
        with self.at(frame):
            for s in (-1, 1):
                self.prism(ear, t, m, move(0, 0, s * (width / 2 + t / 2)))
            self.box((0, -base + t * .4, 0), (size * 1.9, t * .9, width + size * 1.3), base_m or m, .003)
            if pin:
                self.cyl((0, 0, 0), size * .2, width + 2 * t + .012, 'chrome', self.seg(12), .002, 'Z')
                if self.fine:
                    for s in (-1, 1):
                        self.cyl((0, 0, s * (width / 2 + t + .004)), size * .3, .006, 'steel', 6, .001, 'Z', flat=True)
                    for sx in (-1, 1):
                        for sz in (-1, 1):
                            self.bolt(move(sx * size * .72, -base + t * .85, sz * (width / 2 + size * .42)), .0072)

    def actuator(self, a, b, radius=.028, name='Actuator0', m='white', pin_axis=None):
        """Linear actuator from the fixed clevis pin at `a` to the moving one at `b`. At level 0 its body and rod
        are nodes with their origins at the two pins, which the game aims at each other (actuators.ts)."""
        a, b = Vector(a), Vector(b)
        L = (b - a).length
        body, rod = (name + 'Body', name + 'Rod') if self.fine else (None, None)
        if self.fine:
            self.origins[body], self.origins[rod] = tuple(self.world(a)), tuple(self.world(b))
        fa, fb = along(b - a, a), along(a - b, b)
        r, n = radius, self.seg(20)
        if not self.fine:
            end = L * .6
            self.lathe([(-r * .4, r * .5), (r * 1.0, r * .6), (r * 1.0, r * 1.05), (r * 1.9, r * 1.05)], 'aluminium', 8, (True, False), fa)
            self.lathe([(r * 1.9, r * .92), (end - r, r * .92)], m, 8, (False, False), fa)
            self.lathe([(end - r, r * 1.05), (end - r * .1, r * 1.05), (end, r * .5)], 'aluminium', 8, (False, False), fa)
            return self.lathe([(-r * .4, r * .5), (r * .6, r * .42), (L - end + r, r * .42)], 'chrome', 6, (True, False), fb)
        # Body: rod end eye, motor end cap, barrel, gland with tie rods.
        self.sphere((0, 0, 0), (r * .62, r * .62, r * .42), 'steel', 10, 6 if self.fine else 4, fa, body)
        self.lathe([(r * .3, r * .3), (r * .9, r * .42), (r * 1.0, r * 1.05, .003), (r * 1.9, r * 1.05, .003), (r * 1.95, r * .92)], 'aluminium', n,
                   (True, False), fa, body)
        end = L * .6
        self.lathe([(r * 1.9, r * .9), (end - r * .9, r * .9)], m, n, (False, False), fa, body)
        self.lathe([(end - r * .95, r * .85), (end - r * .95, r * 1.08, .003), (end - r * .1, r * 1.08, .003), (end, r * .7), (end, r * .45)], 'aluminium', n,
                   (False, False), fa, body)
        if self.fine:
            for k in angles(4, math.pi / 4):
                self.lathe([(r * 1.7, r * .1), (end - r * .8, r * .1)], 'steel', 5, (False, False), fa @ move(r * math.cos(k), 0, r * math.sin(k)), body, flat=True)
            # Motor beside the barrel, its connector, the position sensor's tube.
            self.lathe([(r * 1.9, 0), (r * 1.9, r * .66, .003), (r * 4.2, r * .66, .003), (r * 4.3, r * .4), (r * 4.7, r * .4), (r * 4.7, 0)], 'graphite', 16,
                       (True, True), fa @ move(0, 0, r * 1.62), body)
            self.box((0, r * 2.7, r * 1.0), (r * .9, r * 1.1, r * .9), 'aluminium', .002, fa, body)
            self.cyl((r * .7, r * 3.6, r * 1.62), r * .28, r * .8, 'aluminium', 10, .002, 'X', fa, body)
        # Rod: polished shaft into the gland, eye, lock nut.
        self.lathe([(r * .5, r * .42), (L - end + r * 1.2, r * .42)], 'chrome', self.seg(14), (False, False), fb, rod)
        self.lathe([(r * .45, r * .3), (r * .7, r * .55), (r * 1.25, r * .55)], 'steel', 6, (True, True), fb, rod, flat=True)
        self.sphere((0, 0, 0), (r * .62, r * .62, r * .42), 'steel', 10, 6 if self.fine else 4, fb, rod)

    def label(self, center, size, m='tag', at=None):
        self.box(center, size, m, .0008, at)

    # ---- finishing
    def export(self, filename=None, fit=False, quiet=False, reach=None):
        """Bakes and writes src/assets/parts/<ident>[.lod1].glb. The part must be designed to its size."""
        self.finish_joints()
        if self.shrink != 1:
            k = self.shrink
            for g in self.nodes.values():
                g['verts'] = [v * k for v in g['verts']]
            self.origins = {n: tuple(c * k for c in q) for n, q in self.origins.items()}
            self.marks = {n: tuple(c * k for c in q) for n, q in self.marks.items()}
            self.size = tuple(c * k for c in self.size)
            if self.flex:
                full = self.flex[1]
                self.flex = (self.flex[0], lambda q: full(q / k))
        if any(n.startswith(('GearWheel', 'RoverWheel')) for n in self.nodes):
            # A leg's size is its wheels': what the physics rolls on.
            keep, self.nodes = self.nodes, {n: g for n, g in self.nodes.items() if n.startswith(('GearWheel', 'RoverWheel'))}
            lo, hi = self.bounds()
            self.nodes = keep
        else:
            # A saddle is bent to whatever it is mounted on, and a `Reach...` node goes into it: not part of the size.
            keep, self.nodes = self.nodes, {n: g for n, g in self.nodes.items() if n != 'Saddle' and not n.startswith('Reach')}
            lo, hi = self.bounds()
            self.nodes = keep
            if self.settle:
                c = (lo + hi) / 2
                for g in self.nodes.values():
                    g['verts'] = [v - c for v in g['verts']]
                self.origins = {n: tuple(V_ - o for V_, o in zip(q, c)) for n, q in self.origins.items()}
                lo, hi = lo - c, hi - c
        size = hi - lo
        center = (lo + hi) / 2 - self.middle
        off = max(abs(size[i] - self.size[i]) for i in range(3)) > .0015 or center.length > .0015
        if off and not any(n.startswith('Gear') for n in self.nodes):
            half = Vector(self.size) / 2 + Vector((.0012,) * 3)
            seen = {}
            for name, g in self.nodes.items():
                for fi, (face, slot) in enumerate(zip(g['faces'], g['mats'])):
                    v = g['verts'][face[0]]
                    if any(abs(v[i]) > half[i] for i in range(3)):
                        seen.setdefault((name, str(g['slots'][slot])), tuple(round(c, 3) for c in v))
            print('  outside the box:', seen)
        meshes = {name: self._mesh(name, g) for name, g in self.nodes.items()}
        self._bake(meshes, reach or max(self.size) * .3)
        if self.cull:
            self._cull(meshes)
        for m in meshes.values():
            # A bay's patch keeps the length of its box where others keep their openness.
            for i, s in enumerate(m['slots']):
                if s in ('bayZ', 'bayX'):
                    m['open'][m['slot'] == i] = self.bay_length[s] / 8
        if os.environ.get('NEMONAUT_COUNT'):
            print('   by function:', sorted(self.kinds.items(), key=lambda q: -q[1])[:16])
            print('   by line:', sorted(self.lines.items(), key=lambda q: -q[1])[:18])
        path = os.path.join(OUT, (filename or self.ident) + ('' if self.fine else '.lod1') + '.glb')
        stats = write_glb(path, self, meshes)
        print('HERO %-20s L%d %6d tris %6d verts %2d draws %5d kB%s' % (
            self.ident, self.level, *stats, '  <-- NOT TO SIZE: %s centre %s' % (tuple(round(v, 4) for v in size), tuple(round(v, 4) for v in center))
            if off else ''), flush=True)
        return self

    def _mesh(self, name, g):
        """Corner arrays of a node: positions, weighted normals, tone (openness to come), slot."""
        mesh = bpy.data.meshes.new(name)
        mesh.from_pydata([(v.x, -v.z, v.y) for v in g['verts']], [], g['faces'])
        mesh.polygons.foreach_set('use_smooth', [not f for f in g['flat']])
        mesh.polygons.foreach_set('material_index', g['mats'])
        for slot in g['slots']:
            mesh.materials.append(material(slot if isinstance(slot, str) else slot.name, (.5, .5, .5)))
        if os.environ.get('NEMONAUT_COUNT'):
            tally = {}
            for f, k in zip(g['faces'], g['mats']):
                tally[g['slots'][k]] = tally.get(g['slots'][k], 0) + len(f) - 2
            print('   ', name, sorted(tally.items(), key=lambda q: -q[1])[:14])
        tone = mesh.attributes.new('tone_', 'FLOAT_VECTOR', 'POINT')
        tone.data.foreach_set('vector', [c for t in self.tones[name] for c in (*t, 0)])
        mesh.update()
        mesh.set_sharp_from_angle(angle=SHARP)
        ob = bpy.data.objects.new(name, mesh)
        bpy.context.collection.objects.link(ob)
        mod = ob.modifiers.new('Weighted normals', 'WEIGHTED_NORMAL')
        mod.keep_sharp, mod.weight = True, 50
        tri = ob.modifiers.new('Triangles', 'TRIANGULATE')
        tri.keep_custom_normals = True
        done = ob.evaluated_get(bpy.context.evaluated_depsgraph_get()).to_mesh()
        count = len(done.loops)
        index = np.empty(count, np.int32); done.loops.foreach_get('vertex_index', index)
        co = np.empty(len(done.vertices) * 3, np.float32); done.vertices.foreach_get('co', co)
        nrm = np.empty(count * 3, np.float32); done.corner_normals.foreach_get('vector', nrm)
        t = np.empty(len(done.vertices) * 3, np.float32); done.attributes['tone_'].data.foreach_get('vector', t)
        slots = np.empty(len(done.polygons), np.int32); done.polygons.foreach_get('material_index', slots)
        co, nrm, t = co.reshape(-1, 3)[index], nrm.reshape(-1, 3), t.reshape(-1, 3)[index]
        game = lambda a: np.stack([a[:, 0], a[:, 2], -a[:, 1]], 1)
        out = dict(pos=game(co), nrm=game(nrm), tone=t[:, :2], slot=np.repeat(slots, 3), slots=g['slots'])
        bpy.data.objects.remove(ob, do_unlink=True)
        # Drop triangles without area (poles, collapsed chamfers).
        p = out['pos'].reshape(-1, 3, 3)
        good = np.linalg.norm(np.cross(p[:, 1] - p[:, 0], p[:, 2] - p[:, 0]), axis=1) > 1e-9
        keep = np.repeat(good, 3)
        for k in ('pos', 'nrm', 'tone', 'slot'):
            out[k] = out[k][keep]
        return out

    def _cull(self, meshes):
        """Leaves out the triangles nobody can see from any side: buried in other solids of the same node, whatever the
        node does. A surface seen from behind is not drawn and so hides nothing."""
        dirs = []
        for i in range(96):
            z, a = 1 - 2 * (i + .5) / 96, i * 2.399963
            dirs.append(Vector((math.sqrt(1 - z * z) * math.cos(a), math.sqrt(1 - z * z) * math.sin(a), z)))
        for name, m in meshes.items():
            count = len(m['pos']) // 3
            points = [Vector(map(float, v)) for v in m['pos']]
            clear = [i for i, s in enumerate(m['slots']) if s in ('glass', 'dome')]
            solid = [t for t in range(count) if m['slot'][3 * t] not in clear]
            tree = BVHTree.FromPolygons(points, [(3 * t, 3 * t + 1, 3 * t + 2) for t in solid], all_triangles=True)
            face = lambda t: (points[3 * t + 1] - points[3 * t]).cross(points[3 * t + 2] - points[3 * t])
            normals = [face(t).normalized() for t in range(count)]

            def escapes(q, d):
                for _ in range(12):
                    where, _, k, _ = tree.ray_cast(q, d)
                    if where is None:
                        return True
                    if normals[solid[k]].dot(d) > 0:  # its drawn side looks outwards, at whoever looks in
                        return False
                    q = where + d * 1e-5
                return True
            keep = np.ones(count, bool)
            # (The walls of a cabin are large and seen through small windows: five places on each would miss them.)
            walls = {i for i, s in enumerate(m['slots']) if s == 'cabinLit'}
            for t in range(count):
                if m['slot'][3 * t] in walls:
                    continue
                a, b, c = points[3 * t:3 * t + 3]
                n = normals[t]
                if n.length < .5:
                    continue
                middle = (a + b + c) / 3
                front = [d for d in dirs if d.dot(n) > .02]
                keep[t] = any(escapes(q + n * 2e-4, d) for q in (middle, middle.lerp(a, .85), middle.lerp(b, .85), middle.lerp(c, .85)) for d in front)
            corners = np.repeat(keep, 3)
            size = len(m['pos'])
            for key, value in m.items():
                if isinstance(value, np.ndarray) and len(value) == size:
                    m[key] = value[corners]
            if count - keep.sum():
                print('  %s %s: %d of %d triangles out of sight' % (self.ident, name, count - keep.sum(), count))

    def _bake(self, meshes, reach):
        """Openness per corner: cosine-weighted rays against the whole part, near hits counting most."""
        pos = np.concatenate([m['pos'] for m in meshes.values()])
        faces = np.arange(len(pos)).reshape(-1, 3)
        # A canopy lets the light through to what it covers.
        clear = np.concatenate([np.isin(m['slot'], [i for i, s in enumerate(m['slots']) if s in ('glass', 'dome')])[::3] for m in meshes.values()])
        names = np.concatenate([np.full(len(m['pos']) // 3, i) for i, m in enumerate(meshes.values())])
        points = [tuple(map(float, v)) for v in pos]
        apart = [i for i, n in enumerate(meshes) if n in self.apart]
        plant = lambda pick: BVHTree.FromPolygons(points, [tuple(map(int, f)) for f in faces[pick & ~clear]], all_triangles=True)
        trees = {None: plant(~np.isin(names, apart)), **{i: plant(names == i) for i in apart}}
        dirs = []
        for i in range(AO_RAYS):
            u, a = (i + .5) / AO_RAYS, i * 2.399963
            r = math.sqrt(u) * .985
            dirs.append((r * math.cos(a), r * math.sin(a), math.sqrt(1 - r * r)))
        dirs = np.array(dirs)
        for number, (name, m) in enumerate(meshes.items()):
            cast = trees[number if number in trees else None].ray_cast
            cache = {}
            out = np.empty(len(m['pos']), np.float32)
            keys = np.concatenate([np.round(m['pos'] * 5000), np.round(m['nrm'] * 40)], 1).astype(np.int32)
            for i, key in enumerate(map(bytes, keys)):
                got = cache.get(key)
                if got is None:
                    n = m['nrm'][i].astype(float)
                    n /= max(1e-9, np.linalg.norm(n))
                    ref = np.array((0., 1., 0.)) if abs(n[1]) < .9 else np.array((1., 0., 0.))
                    t = np.cross(ref, n); t /= np.linalg.norm(t)
                    b = np.cross(n, t)
                    world = dirs @ np.stack([t, b, n])
                    origin = Vector(m['pos'][i].astype(float) + n * .0015)
                    total = 0.0
                    for d in world.tolist():
                        hit = cast(origin, d, reach)[3]
                        total += 1.0 if hit is None else min(1.0, hit / reach) ** .6
                    # The lower level has too few vertices to keep a joint's dark at the joint: soften it.
                    got = cache[key] = (total / AO_RAYS) ** (1 if self.fine else .55)
                out[i] = got
            # Smoothed over neighbours that share an edge: single vertices that happen to sit in a joint would
            # blotch the surface round them.
            _, ids = np.unique(keys, axis=0, return_inverse=True)
            ids = ids.reshape(-1)
            count = ids.max() + 1 if len(ids) else 0
            value = np.zeros(count); value[ids] = out
            t = ids.reshape(-1, 3)
            ea, eb = np.concatenate([t[:, 0], t[:, 1], t[:, 2], t[:, 1], t[:, 2], t[:, 0]]), np.concatenate([t[:, 1], t[:, 2], t[:, 0], t[:, 0], t[:, 1], t[:, 2]])
            degree = np.maximum(1, np.bincount(ea, minlength=count))
            for _ in range(2):
                value = .55 * value + .45 * np.bincount(ea, weights=value[eb], minlength=count) / degree
            m['open'] = value[ids] ** self.soften.get(name, 1) * self.dim.get(name, 1)


def write_glb(path, part, meshes):
    """GLB with one named node per mesh, one primitive per material; positions float, normals 16 bit, tone 8 bit
    (KHR_mesh_quantization)."""
    buffers, views, accessors, nodes, gl_meshes, materials = [], [], [], [], [], []
    offset = 0
    names = {}

    def blob(data, target):
        nonlocal offset
        raw = data.tobytes()
        raw += b'\0' * (-len(raw) % 4)
        views.append(dict(buffer=0, byteOffset=offset, byteLength=len(raw), target=target))
        buffers.append(raw)
        offset += len(raw)
        return len(views) - 1

    def material_index(key):
        name, color = PAINTS[key] if key in PAINTS else ('Hero hardware', (.5, .5, .5))
        if name not in names:
            names[name] = len(materials)
            materials.append(dict(name=name, pbrMetallicRoughness=dict(baseColorFactor=[*color, 1], metallicFactor=0.2, roughnessFactor=.45)))
        return names[name]

    triangles = vertices = draws = 0
    for node_name, m in meshes.items():
        origin = np.array(part.origins.get(node_name, (0, 0, 0)), np.float32)
        slots = [s if isinstance(s, str) else s.name for s in m['slots']]
        mats = np.array([material_index(s) for s in slots])
        finish = np.array([0 if s in PAINTS else FINISHES.index(s) for s in slots])
        tone = np.stack([np.clip(m['tone'][:, 0], 0, 1) * 255, np.clip(m['tone'][:, 1], 0, 1) * 255, finish[m['slot']],
                         np.clip(m['open'], 0, 1) * 255], 1).round().astype(np.uint8)
        nrm = (np.clip(m['nrm'], -1, 1) * 32767).round().astype(np.int16)
        pos = (m['pos'] - origin).astype(np.float32)
        sway = None
        if part.flex and node_name == part.flex[0]:
            known = {}
            sway = np.empty(len(pos), np.uint8)
            for i, q in enumerate(m['pos']):
                k = q.tobytes()
                if k not in known:
                    known[k] = round(255 * part.flex[1](Vector(map(float, q))))
                sway[i] = known[k]
        primitives = []
        for mat in sorted(set(mats.tolist())):
            pick = mats[m['slot']] == mat
            P, N, T = pos[pick], nrm[pick], tone[pick]
            key = np.concatenate([np.round(P * 20000).astype(np.int32), (N // 64).astype(np.int32), T.astype(np.int32)], 1)
            _, first, inverse = np.unique(key, axis=0, return_index=True, return_inverse=True)
            inverse = inverse.reshape(-1)
            order = np.full(len(first), -1, np.int64)
            # Vertices in the order of first use.
            rank = np.argsort(np.argsort(first))
            index = rank[inverse]
            pick_order = np.sort(first)
            P, N, T = P[pick_order], N[pick_order], T[pick_order]
            S = sway[pick][pick_order] if sway is not None else None
            tri = index.reshape(-1, 3)
            tri = tri[(tri[:, 0] != tri[:, 1]) & (tri[:, 1] != tri[:, 2]) & (tri[:, 0] != tri[:, 2])]
            index = tri.reshape(-1)
            N4 = np.concatenate([N, np.zeros((len(N), 1), np.int16)], 1)
            small = len(P) < 65536
            v = [blob(P, 34962), blob(N4, 34962), blob(T, 34962), blob(index.astype(np.uint16 if small else np.uint32), 34963)]
            views[v[1]]['byteStride'] = 8
            base = len(accessors)
            accessors.extend([
                dict(bufferView=v[0], componentType=5126, count=len(P), type='VEC3', min=P.min(0).tolist(), max=P.max(0).tolist()),
                dict(bufferView=v[1], componentType=5122, count=len(P), type='VEC3', normalized=True),
                dict(bufferView=v[2], componentType=5121, count=len(P), type='VEC4', normalized=True),
                dict(bufferView=v[3], componentType=5123 if small else 5125, count=len(index), type='SCALAR')])
            attributes = dict(POSITION=base, NORMAL=base + 1, _TONE=base + 2)
            if S is not None:
                attributes['_SWAY'] = len(accessors)
                view = blob(np.stack([S, 255 - S, S * 0, S * 0], 1).astype(np.uint8), 34962)
                accessors.append(dict(bufferView=view, componentType=5121, count=len(P), type='VEC4', normalized=True))
            primitives.append(dict(attributes=attributes, indices=base + 3, material=mat))
            triangles += len(tri); vertices += len(P); draws += 1
        gl_meshes.append(dict(name=node_name, primitives=primitives))
        node = dict(name=node_name, mesh=len(gl_meshes) - 1)
        if np.abs(origin).max() > 0:
            node['translation'] = origin.tolist()
        nodes.append(node)
    for name, at_ in part.marks.items():
        nodes.append(dict(name=name, translation=[float(c) for c in at_]))
    gltf = dict(asset=dict(version='2.0', generator='nemonaut_hero.py'), extensionsUsed=['KHR_mesh_quantization'],
                extensionsRequired=['KHR_mesh_quantization'], scene=0, scenes=[dict(nodes=list(range(len(nodes))))], nodes=nodes,
                meshes=gl_meshes, materials=materials, accessors=accessors, bufferViews=views, buffers=[dict(byteLength=offset)])
    text = json.dumps(gltf, separators=(',', ':')).encode()
    text += b' ' * (-len(text) % 4)
    body = b''.join(buffers)
    with open(path, 'wb') as f:
        f.write(struct.pack('<4sII', b'glTF', 2, 28 + len(text) + len(body)))
        f.write(struct.pack('<I4s', len(text), b'JSON') + text + struct.pack('<I4s', len(body), b'BIN\0') + body)
    return triangles, vertices, draws, (28 + len(text) + len(body)) // 1024


def build_all(builders):
    """Runs {ident: builder(ident, level)} for the wanted levels; NEMONAUT_ONLY=a,b limits the parts."""
    only = set(filter(None, os.environ.get('NEMONAUT_ONLY', '').split(',')))
    for ident, build in builders.items():
        if not only or ident in only:
            for level in LEVELS:
                build(ident, level).export()
