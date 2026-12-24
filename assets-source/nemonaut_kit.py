"""Shared modelling kit of the Nemonaut part generators (Blender Python, no add-ons).

Every generator starts with
    import os, sys; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    from nemonaut_kit import *
and is run as  blender --background --python assets-source/<generator>.py
(Blender does not put the script's directory on sys.path, hence the insert).
Set NEMONAUT_PREVIEW=1 to also render the generator's studio contact sheet (Cycles; slow).

Conventions
  * GAME coordinates everywhere: metres, +Y up / nose, +X starboard, +Z towards the viewer of a part whose
    service side faces the camera. The kit converts to Blender's Z-up when it builds the meshes, and the glTF
    exporter converts back, so the numbers in a generator are the numbers in the game.
  * A Part collects geometry per node (one exported object each: the part itself, or the named nodes the
    game moves: GimbalNozzle, EngineMount) and per material (one draw call each). Keep both counts low.
  * Part.export() scales the collected geometry to the catalogue size and centres it, as the game requires
    (tests/assets.test.mjs). Design stackable parts to their exact size so that the scale is (1, 1, 1) and the
    offset 0: anything else ovalises the body. export() prints both and marks what is off.
  * Shading comes from chamfers + face-weighted normals: an edge sharper than SHARP stays hard, anything
    softer blends, so a one-segment chamfer between two large faces reads as a rounded edge at the cost of
    two triangles per segment. Do not model detail below ~4 mm (one pixel at 5 m in 1080p), and no rivets or
    panel seams: the part shader draws those (src/part-materials.ts picks its recipe by MATERIAL NAME, so
    a new material name needs a recipe there).
  * THE STACK INTERFACE, the same at every diameter D (R = D / 2): a part ends exactly at +-size/2 in a flat
    titanium flange of radius R (its rim chamfered to ~0.99 R) with hex heads on its shoulder; the skin
    behind it has radius 0.955 R (skin_radius() in nemonaut_family.py), and nothing but flanges reaches
    R. A radial part placed at the nominal radius therefore stands 0.045 R off the skin (28 mm at
    1.25 m): its mounting face must be designed to be sunk that far (the catalogue's surfaceMount point
    lies inside the box by that depth).
  * Segment counts follow the diameter: segments(d) gives 32 / 48 / 64 for 0.625 / 1.25 / 2.5 m.
"""
import bpy, math, os, sys
from mathutils import Vector, Matrix

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'src', 'assets', 'parts')
PREVIEW = bool(os.environ.get('NEMONAUT_PREVIEW'))
SHARP = math.radians(50)
TAU = math.tau
UP = Vector((0, 1, 0))


# ---------------------------------------------------------------- materials
def material(name, color, metal=0.0, rough=0.4):
    """The named flat material (created once per Blender session)."""
    m = bpy.data.materials.get(name)
    if m:
        return m
    m = bpy.data.materials.new(name)
    m.diffuse_color = (*color, 1)
    m.use_nodes = True
    p = m.node_tree.nodes.get('Principled BSDF')
    p.inputs['Base Color'].default_value = (*color, 1)
    p.inputs['Metallic'].default_value = metal
    p.inputs['Roughness'].default_value = rough
    return m


def family_materials():
    """The eight materials of the main part family, by the names the game's shader recipes match."""
    return dict(
        white=material('Ceramic | warm white', (.78, .82, .82), .2, .32),
        dark=material('Graphite alloy', (.045, .065, .085), .75, .33),
        silver=material('Machined titanium', (.34, .42, .46), .82, .26),
        orange=material('Safety vermilion', (.95, .20, .035), .3, .3),
        blue=material('Optical blue', (.025, .21, .37), .65, .16),
        black=material('Heatshield & rubber', (.015, .022, .028), .05, .65),
        gold=material('Thermal foil', (.72, .4, .09), .8, .28),
        cell=material('Photovoltaic cobalt', (.018, .055, .21), .65, .22))


def reset_scene():
    """Empties the scene of a background Blender (never run a generator in a scene you care about)."""
    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.object.delete(use_global=False)
    bpy.context.scene.unit_settings.system = 'METRIC'


# ---------------------------------------------------------------- placement helpers
def segments(diameter):
    """Ring segments for a body of this diameter (a multiple of 8, so +-X and +-Z carry a vertex)."""
    return 32 if diameter < .9 else 48 if diameter < 1.9 else 64


def move(x=0, y=0, z=0):
    return Matrix.Translation((x, y, z))


def polar(theta, r=0, y=0):
    """Frame on a ring around the Y axis: origin at radius r, angle theta (from +X towards +Z), height y;
    local +Z points outwards, +Y up, +X along the tangent."""
    c, s = math.cos(theta), math.sin(theta)
    m = Matrix(((s, 0, c, r * c), (0, 1, 0, y), (-c, 0, s, r * s), (0, 0, 0, 1)))
    return m


def along(direction, origin=(0, 0, 0)):
    """Frame whose local +Y points along direction, at origin."""
    q = UP.rotation_difference(Vector(direction).normalized())
    return Matrix.Translation(origin) @ q.to_matrix().to_4x4()


def turn(axis, angle):
    """Rotation by angle (radians) about 'X', 'Y' or 'Z' (or a vector)."""
    return Matrix.Rotation(angle, 4, axis)


def angles(count, phase=0.0):
    return [phase + TAU * i / count for i in range(count)]


# ---------------------------------------------------------------- profiles
def fillet(profile, radius=0.0, segs=1):
    """Rounds the corners of a 2D polyline [(a, b) or (a, b, cut)]: each interior corner is cut back by
    `cut` (its own third element, else `radius`) along both edges and bridged by `segs` segments of a
    parabola (segs=1: a chamfer, which the weighted normals shade round). A closed polyline (first point
    repeated last) is rounded at the joint too. Returns [(a, b)]."""
    points = [Vector((p[0], p[1])) for p in profile]
    cuts = [p[2] if len(p) > 2 else radius for p in profile]
    closed = len(points) > 2 and (points[0] - points[-1]).length < 1e-9
    if closed:
        points.pop()
        cuts[0] = max(cuts[0], cuts[-1]) if len(profile[0]) > 2 or len(profile[-1]) > 2 else radius
        cuts.pop()
    n = len(points)
    out = []
    for i, p in enumerate(points):
        if cuts[i] <= 0 or (not closed and i in (0, n - 1)):
            out.append((p.x, p.y))
            continue
        a, b = points[i - 1] - p, points[(i + 1) % n] - p
        t = min(cuts[i], .45 * a.length, .45 * b.length)
        if t < 1e-6:
            out.append((p.x, p.y))
            continue
        a, b = p + a.normalized() * t, p + b.normalized() * t
        for k in range(segs + 1):
            s = k / segs
            q = a * (1 - s) ** 2 + p * 2 * s * (1 - s) + b * s ** 2
            out.append((q.x, q.y))
    if closed:
        out.append(out[0])
    return out


def arc_profile(p0, p1, bulge, steps=6):
    """Points of a parabolic arc from p0 to p1 (2D), bulging `bulge` to the left of the direction of travel;
    for ogives, bells and domes. Excludes p1."""
    a, b = Vector(p0), Vector(p1)
    d = b - a
    normal = Vector((-d.y, d.x)).normalized()
    return [tuple(a + d * (i / steps) + normal * bulge * 4 * (i / steps) * (1 - i / steps)) for i in range(steps)]


def aerofoil(count=8, te=.02, thickness=1.0):
    """Closed symmetric NACA 00xx section as [(c, z)]: chord c from 0 (leading edge) to 1, half thickness
    +-thickness/2 at its maximum, a blunt trailing edge of relative thickness te. Starts at the upper
    trailing edge, runs forward over the top, round the nose and back underneath: 2*count points."""
    def half(t):
        return 5 * (.2969 * math.sqrt(t) - .126 * t - .3516 * t * t + .2843 * t ** 3 - .1036 * t ** 4)
    top = []
    for i in range(count + 1):
        t = 1 - math.cos(.5 * math.pi * i / count)
        top.append((t, thickness * (half(t) + te * .5 * t)))
    peak = max(z for _, z in top) * 2 / thickness
    top = [(c, z / peak) for c, z in top]  # full thickness exactly `thickness`
    upper = list(reversed(top))  # trailing edge -> nose
    lower = [(c, -z) for c, z in top[1:]]  # after the nose -> trailing edge
    return upper + lower


def fair(rings, step):
    """Resamples the rings of a loft along its length, every `step` metres or closer, on a monotone cubic
    through each point's stations: a hull drawn from a few sections becomes a fair surface instead of flat
    panels creased at each station. The given rings stay where they are, and no coordinate leaves the range
    of its two neighbouring stations, so the outline and the end faces are the designer's."""
    count = len(rings)
    if count < 3:
        return rings
    s = [0.0]
    for a, b in zip(rings, rings[1:]):
        s.append(s[-1] + max(1e-6, max(math.dist(p, q) for p, q in zip(a, b))))
    h = [s[j + 1] - s[j] for j in range(count - 1)]

    def tangents(v):
        d = [(v[j + 1] - v[j]) / h[j] for j in range(count - 1)]
        m = [d[0]] + [0.0 if d[j - 1] * d[j] <= 0 else
                      3 * (h[j - 1] + h[j]) / ((2 * h[j] + h[j - 1]) / d[j - 1] + (h[j] + 2 * h[j - 1]) / d[j])
                      for j in range(1, count - 1)] + [d[-1]]
        return m
    curves = []
    for i in range(len(rings[0])):
        curves.append([(v, tangents(v)) for v in ([ring[i][c] for ring in rings] for c in range(3))])
    out = []
    for j in range(count - 1):
        steps = max(1, math.ceil(h[j] / step))
        for k in range(steps):
            t = k / steps
            a, b, c, e = 2 * t ** 3 - 3 * t ** 2 + 1, t ** 3 - 2 * t ** 2 + t, -2 * t ** 3 + 3 * t ** 2, t ** 3 - t ** 2
            out.append([tuple(a * v[j] + b * h[j] * m[j] + c * v[j + 1] + e * h[j] * m[j + 1] for v, m in point)
                        for point in curves])
    out.append([tuple(p) for p in rings[-1]])
    return out


def rounded_rect(w, h, corner, k=3):
    """Counter-clockwise outline of a w x h rectangle with rounded corners, k segments each."""
    corner = max(1e-5, min(corner, .499 * w, .499 * h))
    out = []
    for q, (sx, sy) in enumerate([(1, 1), (-1, 1), (-1, -1), (1, -1)]):
        cx, cy = sx * (w / 2 - corner), sy * (h / 2 - corner)
        for i in range(k + 1):
            a = (q + i / k) * math.pi / 2
            out.append((cx + corner * math.cos(a), cy + corner * math.sin(a)))
    return out


# ---------------------------------------------------------------- surfaces for conformal panels
class Rev:
    """Surface of revolution about Y through a profile [(y, r)] sorted by y: S(theta, y)."""
    sign = -1

    def __init__(self, profile):
        self.profile = sorted((p[0], p[1]) for p in profile)

    def r(self, y):
        p = self.profile
        if y <= p[0][0]:
            return p[0][1]
        for (y0, r0), (y1, r1) in zip(p, p[1:]):
            if y <= y1:
                return r0 + (r1 - r0) * (y - y0) / max(1e-9, y1 - y0)
        return p[-1][1]

    def __call__(self, theta, y):
        r = self.r(y)
        return Vector((r * math.cos(theta), y, r * math.sin(theta)))


class Flat:
    """Plane through origin spanned by u and v (unit vectors): S(a, b) = origin + a u + b v; faces u x v."""
    sign = 1

    def __init__(self, origin, u, v):
        self.origin, self.u, self.v = Vector(origin), Vector(u).normalized(), Vector(v).normalized()

    def __call__(self, a, b):
        return self.origin + self.u * a + self.v * b


class Sheet:
    """Any parametric surface S(u, v) given as a function; `sign` flips the normal du x dv outwards."""

    def __init__(self, fn, sign=1):
        self.fn, self.sign = fn, sign

    def __call__(self, u, v):
        return Vector(self.fn(u, v))


def surface_frame(surface, u, v, e=1e-3):
    """(point, unit normal, metres per unit u, metres per unit v) of a surface at (u, v)."""
    du = (surface(u + e, v) - surface(u - e, v)) / (2 * e)
    dv = (surface(u, v + e) - surface(u, v - e)) / (2 * e)
    return surface(u, v), du.cross(dv).normalized() * surface.sign, du.length, dv.length


# ---------------------------------------------------------------- the part under construction
class Part:
    """Geometry of one catalogue part. Methods add primitives; `m` is a material, `at` a placement matrix
    (see move/polar/along), `node` the exported node (default: the part's own)."""

    def __init__(self, ident, size, node=None, origins=None):
        self.ident, self.size, self.default = ident, size, node or ident
        self.nodes = {}
        self.origins = origins or {}  # node -> its own origin (game coordinates), for nodes the game scales

    # -- raw geometry
    def add(self, verts, faces, m, at=None, node=None, solid=False, flat=False, flip=False):
        """Appends faces. `solid`: a closed shell, wound outwards whatever the input order (and whatever
        mirror `at` holds). Open surfaces must come wound counter-clockwise seen from outside; `flip`
        reverses them. `flat`: faceted, for hex heads and the like."""
        verts = [Vector(v) for v in verts]
        if at is not None:
            verts = [at @ v for v in verts]
            if not solid and at.determinant() < 0:
                flip = not flip
        if solid:
            volume = 0.0
            for f in faces:
                a = verts[f[0]]
                for i in range(1, len(f) - 1):
                    volume += a.dot(verts[f[i]].cross(verts[f[i + 1]]))
            flip = volume < 0
        g = self.nodes.setdefault(node or self.default, dict(verts=[], faces=[], mats=[], flat=[], slots=[]))
        if m not in g['slots']:
            g['slots'].append(m)
        base, slot = len(g['verts']), g['slots'].index(m)
        g['verts'].extend(verts)
        for f in faces:
            f = [base + i for i in f]
            g['faces'].append(f[::-1] if flip else f)
            g['mats'].append(slot)
            g['flat'].append(flat)

    # -- solids of revolution
    def lathe(self, profile, m, n=48, cap=(True, True), at=None, node=None, phase=0.0, flat=False, flip=False):
        """Revolves [(y, r) or (y, r, cut)] about Y (corners with a cut are filleted, see fillet()). A point
        with r = 0 becomes a pole; a closed profile makes a ring-shaped solid (a wall with thickness); an
        open one is capped at its ends where `cap` says so. An uncapped open profile is a single-sided
        skin: run it bottom-up for outward normals."""
        points = fillet(profile)
        closed = len(points) > 2 and abs(points[0][0] - points[-1][0]) + abs(points[0][1] - points[-1][1]) < 1e-9
        if closed:
            points = points[:-1]
        verts, rings = [], []
        for y, r in points:
            if r < 1e-6:
                rings.append([len(verts)])
                verts.append((0, y, 0))
            else:
                rings.append(list(range(len(verts), len(verts) + n)))
                verts.extend((r * math.cos(phase + TAU * i / n), y, r * math.sin(phase + TAU * i / n))
                             for i in range(n))
        faces = []
        count = len(rings)
        for j in range(count if closed else count - 1):
            a, b = rings[j], rings[(j + 1) % count]
            if len(a) == 1 and len(b) == 1:
                continue
            for i in range(n):
                k = (i + 1) % n
                if len(a) == 1:
                    faces.append((a[0], b[i], b[k]))
                elif len(b) == 1:
                    faces.append((a[i], b[0], a[k]))
                else:
                    faces.append((a[i], b[i], b[k], a[k]))
        solid = closed
        if not closed:
            ends = [len(rings[0]) == 1 or cap[0], len(rings[-1]) == 1 or cap[1]]
            if cap[0] and len(rings[0]) > 1:
                faces.append(tuple(rings[0]))
            if cap[1] and len(rings[-1]) > 1:
                faces.append(tuple(reversed(rings[-1])))
            solid = all(ends)
        self.add(verts, faces, m, at, node, solid=solid, flat=flat, flip=flip)

    def cyl(self, center, r, h, m, n=24, chamfer=0.0, axis='Y', at=None, node=None, cap=(True, True), flat=False):
        """Cylinder of radius r and height h about `axis` through center, its rims chamfered."""
        c = min(chamfer, .45 * r, .45 * h)
        profile = [(-h / 2, r - c), (-h / 2 + c, r), (h / 2 - c, r), (h / 2, r - c)] if c > 0 else [(-h / 2, r), (h / 2, r)]
        frame = move(*center)
        if axis == 'X':
            frame = frame @ turn('Z', -math.pi / 2)
        elif axis == 'Z':
            frame = frame @ turn('X', math.pi / 2)
        self.lathe(profile, m, n, cap, frame if at is None else at @ frame, node, flat=flat)

    def torus(self, radius, tube, y, m, n=48, k=8, at=None, node=None):
        """Ring of circular section in the plane Y = y."""
        profile = [(y + tube * math.sin(TAU * i / k), radius + tube * math.cos(TAU * i / k)) for i in range(k)]
        self.lathe(profile + [profile[0]], m, n, at=at, node=node)

    def sphere(self, center, radii, m, n=16, k=8, at=None, node=None):
        """Ellipsoid with semi-axes radii = (x, y, z), poles on Y."""
        profile = [(-math.cos(math.pi * j / k), math.sin(math.pi * j / k)) for j in range(k + 1)]
        frame = move(*center) @ Matrix.Diagonal((radii[0], radii[1], radii[2], 1))
        self.lathe(profile, m, n, at=frame if at is None else at @ frame, node=node)

    def bolts(self, radius, y, count, m, size=.014, up=1, phase=0.0, radial=False, at=None, node=None):
        """Circle of hex heads of across-corner radius `size`: standing on a shoulder (pointing up or
        down, `up` = +-1) or, with `radial`, on the cylindrical face pointing outwards."""
        for a in angles(count, phase):
            frame = polar(a, radius, y)
            frame = frame @ (turn('X', math.pi / 2) if radial else turn('X', 0 if up > 0 else math.pi))
            self.lathe([(0, size), (size * .62, size), (size * .8, size * .7)], m, 6, (False, True),
                       frame if at is None else at @ frame, node, flat=True)

    # -- boxes and prisms
    def box(self, center, size, m, chamfer=.008, at=None, node=None):
        """Box with chamfered edges and corners (44 triangles; 12 without chamfer)."""
        hx, hy, hz = (s / 2 for s in size)
        c = min(chamfer, .45 * hx, .45 * hy, .45 * hz)
        frame = move(*center)
        at = frame if at is None else at @ frame
        signs = [(sx, sy, sz) for sx in (-1, 1) for sy in (-1, 1) for sz in (-1, 1)]
        if c <= 0:
            verts = [(sx * hx, sy * hy, sz * hz) for sx, sy, sz in signs]
            faces = [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)]
            return self.add(verts, faces, m, at, node, solid=True)
        half = (hx, hy, hz)
        verts, index = [], {}
        for s in signs:
            for axis in range(3):
                index[s, axis] = len(verts)
                verts.append(tuple(s[i] * (half[i] - (0 if i == axis else c)) for i in range(3)))
        faces = []
        for axis in range(3):
            b, d = (axis + 1) % 3, (axis + 2) % 3
            for sign in (-1, 1):
                corner = []
                for sb, sd in [(-1, -1), (1, -1), (1, 1), (-1, 1)]:
                    s = [0, 0, 0]
                    s[axis], s[b], s[d] = sign, sb, sd
                    corner.append(index[tuple(s), axis])
                faces.append(corner)
            for sb in (-1, 1):
                for sd in (-1, 1):
                    lo, hi = [0, 0, 0], [0, 0, 0]
                    lo[axis], lo[b], lo[d] = -1, sb, sd
                    hi[axis], hi[b], hi[d] = 1, sb, sd
                    lo, hi = tuple(lo), tuple(hi)
                    faces.append((index[lo, b], index[hi, b], index[hi, d], index[lo, d]))
        for s in signs:
            faces.append((index[s, 0], index[s, 1], index[s, 2]))
        # Faces come in mixed winding: orient each away from the centre (the solid is convex).
        oriented = []
        for f in faces:
            p = [Vector(verts[i]) for i in f]
            normal = (p[1] - p[0]).cross(p[2] - p[0])
            oriented.append(f if normal.dot(p[0] + p[2]) > 0 else f[::-1])
        self.add(verts, oriented, m, at, node)

    def prism(self, outline, depth, m, at=None, node=None, taper=1.0):
        """Extrudes a 2D outline [(x, y)] (counter-clockwise, in the local XY plane) by depth along local Z,
        centred on Z = 0; the far face is scaled by `taper`. For lugs, gussets, brackets and fins."""
        n = len(outline)
        verts = [(x, y, -depth / 2) for x, y in outline] + [(x * taper, y * taper, depth / 2) for x, y in outline]
        faces = [tuple(reversed(range(n))), tuple(range(n, 2 * n))]
        faces += [(i, (i + 1) % n, n + (i + 1) % n, n + i) for i in range(n)]
        self.add(verts, faces, m, at, node, solid=True)

    # -- sweeps
    def loft(self, rings, m, cap=(True, True), at=None, node=None, closed=True, mats=None, flip=False):
        """Skins a list of rings (each a list of points, all of the same length; `closed` rings wrap
        round). Capped at both ends it is a solid. `mats(j, i)` may give a material per quad (j: between
        ring j and j+1, i: around)."""
        n = len(rings[0])
        verts = [p for ring in rings for p in ring]
        span = n if closed else n - 1
        solid = closed and all(cap)
        groups = {}
        for j in range(len(rings) - 1):
            for i in range(span):
                a, b = j * n + i, j * n + (i + 1) % n
                groups.setdefault(mats(j, i) if mats else m, []).append((a, b, b + n, a + n))
        if closed and cap[0]:
            groups.setdefault(m, []).append(tuple(reversed(range(n))))
        if closed and cap[1]:
            groups.setdefault(m, []).append(tuple(range((len(rings) - 1) * n, len(rings) * n)))
        if len(groups) == 1 and solid:
            return self.add(verts, groups[m], m, at, node, solid=True)
        # Several materials: orient by the whole shell, then split.
        all_faces = [f for faces in groups.values() for f in faces]
        if solid:
            points = [Vector(v) for v in verts]
            volume = sum(points[f[0]].dot(points[f[i]].cross(points[f[i + 1]]))
                         for f in all_faces for i in range(1, len(f) - 1))
            flip = volume < 0
        for material_, faces in groups.items():
            used = sorted({i for f in faces for i in f})
            remap = {v: k for k, v in enumerate(used)}
            self.add([verts[i] for i in used], [[remap[i] for i in f] for f in faces], material_, at, node, flip=flip)

    def sweep(self, points, section, m, normals=None, cap=(True, True), at=None, node=None):
        """Sweeps a closed 2D section [(a, b)] along a polyline: `a` lies across the path, `b` along the
        normal. Without `normals` (one per point, e.g. the outward direction of the skin a strip lies on)
        the frame is carried along the path without twist."""
        points = [Vector(p) for p in points]
        rings, normal = [], None
        for i, p in enumerate(points):
            tangent = (points[min(i + 1, len(points) - 1)] - points[max(i - 1, 0)]).normalized()
            if normals:
                normal = Vector(normals[i])
            elif normal is None:
                normal = tangent.orthogonal()
            normal = (normal - tangent * normal.dot(tangent)).normalized()
            side = tangent.cross(normal)
            rings.append([p + side * a + normal * b for a, b in section])
        self.loft(rings, m, cap, at, node)

    def pipe(self, points, radius, m, n=8, bend=0.0, cap=(True, True), at=None, node=None):
        """Round pipe through the points, its corners turned into elbows of radius ~bend (3 segments)."""
        pts = [Vector(p) for p in points]
        if bend > 0 and len(pts) > 2:
            out = [pts[0]]
            for i in range(1, len(pts) - 1):
                p, a, b = pts[i], pts[i - 1] - pts[i], pts[i + 1] - pts[i]
                t = min(bend, .45 * a.length, .45 * b.length)
                a, b = p + a.normalized() * t, p + b.normalized() * t
                out.extend(a * (1 - s) ** 2 + p * 2 * s * (1 - s) + b * s ** 2 for s in (0, 1 / 3, 2 / 3, 1))
            pts = out + [pts[-1]]
        section = [(radius * math.cos(TAU * i / n), radius * math.sin(TAU * i / n)) for i in range(n)]
        self.sweep(pts, section, m, None, cap, at, node)

    def tube(self, a, b, radius, m, n=8, at=None, node=None, cap=(True, True)):
        """Straight round member from a to b."""
        self.pipe([a, b], radius, m, n, 0, cap, at, node)

    def strip(self, points, width, height, m, normals=None, at=None, node=None, sink=.003, taper=True):
        """Raised rectangular rib (stringer, raceway, frame) of the given width and height standing on a skin
        along the points; `normals` are the skin's outward directions there. It sinks a little into the
        skin, and its ends slope down to it."""
        section = [(-width / 2, -sink), (width / 2, -sink), (width / 2, height), (-width / 2, height)]
        pts = [Vector(p) for p in points]
        if taper and len(pts) >= 2:
            # Sloped run-outs: an extra pair of points one height in from each end, the ends sunk.
            a = pts[0] + (pts[1] - pts[0]).normalized() * min(height * 1.5, (pts[1] - pts[0]).length * .4)
            b = pts[-1] + (pts[-2] - pts[-1]).normalized() * min(height * 1.5, (pts[-2] - pts[-1]).length * .4)
            ns = list(normals) if normals else None
            full = [pts[0], a] + pts[1:-1] + [b, pts[-1]]
            if ns:
                ns = [ns[0], ns[0]] + ns[1:-1] + [ns[-1], ns[-1]]
            rings, normal = [], None
            for i, p in enumerate(full):
                tangent = (full[min(i + 1, len(full) - 1)] - full[max(i - 1, 0)]).normalized()
                normal = Vector(ns[i]) if ns else (tangent.orthogonal() if normal is None else normal)
                normal = (normal - tangent * normal.dot(tangent)).normalized()
                side = tangent.cross(normal)
                top = -sink if i in (0, len(full) - 1) else height
                rings.append([p + side * a_ + normal * (b_ if b_ < 0 else top) for a_, b_ in section])
            return self.loft(rings, m, (True, True), at, node)
        self.sweep(pts, section, m, normals, (True, True), at, node)

    # -- conformal panels
    def panel(self, surface, u, v, w, h, border, fill=None, corner=.02, k=3, rings=2, at=None, node=None):
        """Panel following a surface (Rev, Flat, Sheet) around the point (u, v): a w x h metre rounded
        rectangle whose rim is the list `border` = [(inset, height, material), ...] from the outside in
        (insets in metres from the outline, heights along the normal; the material is that of the strip
        ending there), then `fill` = (height, material) closes the middle, following the surface.
          raised pad:      border=[(0, -.004, m), (0, .006, m), (.004, .01, m)], fill=(.01, m)
          framed window:   ... (rim, .012, frame), (rim + .004, .004, frame)], fill=(.004, glass)"""
        _, _, su, sv = surface_frame(surface, u, v)

        def point(a, b, height):
            p, n, _, _ = surface_frame(surface, u + a / su, v + b / sv)
            return p + n * height

        loops = []
        for inset, height, _ in border:
            outline = rounded_rect(w - 2 * inset, h - 2 * inset, corner - inset, k)
            loops.append([point(a, b, height) for a, b in outline])
        count = len(loops[0])
        _, normal, _, _ = surface_frame(surface, u, v)
        tangent = (surface(u + 1e-3, v) - surface(u - 1e-3, v)).normalized()
        # The outline runs counter-clockwise in (a, b); seen from outside that is counter-clockwise when
        # (du, dv, normal) is right-handed.
        handed = tangent.cross((surface(u, v + 1e-3) - surface(u, v - 1e-3)).normalized()).dot(normal) > 0
        for j in range(1, len(loops)):
            faces = [(i, (i + 1) % count, count + (i + 1) % count, count + i) for i in range(count)]
            self.add(loops[j - 1] + loops[j], faces, border[j][2], at, node, flip=not handed)
        if fill:
            inset = border[-1][0]
            outline = rounded_rect(w - 2 * inset, h - 2 * inset, corner - inset, k)
            verts = []
            for j in range(rings):
                s = 1 - j / rings
                verts.extend(point(a * s, b * s, fill[0]) for a, b in outline)
            verts.append(point(0, 0, fill[0]))
            faces = []
            for j in range(rings - 1):
                faces += [(j * count + i, j * count + (i + 1) % count, (j + 1) * count + (i + 1) % count,
                           (j + 1) * count + i) for i in range(count)]
            last = (rings - 1) * count
            faces += [(last + i, last + (i + 1) % count, len(verts) - 1) for i in range(count)]
            self.add(verts, faces, fill[1], at, node, flip=not handed)

    def pad(self, surface, u, v, w, h, m, lift=.008, corner=.02, chamfer=.004, **kw):
        """Raised plate with a chamfered rim on a surface (access panel, doubler, hatch)."""
        self.panel(surface, u, v, w, h, [(0, -.004, m), (0, lift - chamfer, m), (chamfer, lift, m)],
                   (lift, m), corner, **kw)

    def window(self, surface, u, v, w, h, frame, glass, rim=.022, lift=.012, recess=.008, corner=.04, **kw):
        """Window: a raised frame around glass set back into it."""
        self.panel(surface, u, v, w, h,
                   [(0, -.004, frame), (0, lift - .004, frame), (.004, lift, frame), (rim, lift, frame),
                    (rim + .003, lift - recess, frame)], (lift - recess, glass), corner, **kw)

    def grille(self, surface, u, v, w, h, frame, slat, slats=5, lift=.006, **kw):
        """Vent: a dark recessed panel crossed by raised slats (along u)."""
        self.panel(surface, u, v, w, h, [(0, -.004, frame), (0, lift, frame), (.006, lift, frame),
                                         (.009, .001, frame)], (.001, frame), corner=.012, rings=1, **kw)
        _, _, su, sv = surface_frame(surface, u, v)
        for i in range(slats):
            b = (i + .5) / slats * (h - .03) - (h - .03) / 2
            points, normals = [], []
            for a in (-w / 2 + .012, 0, w / 2 - .012):
                p, n, _, _ = surface_frame(surface, u + a / su, v + b / sv)
                points.append(p)
                normals.append(n)
            self.strip(points, (h - .03) / slats * .45, lift * .8, slat, normals, taper=False,
                       at=kw.get('at'), node=kw.get('node'))

    # -- recurring hardware of the family
    def flange(self, y, radius, m, height=.035, up=1, n=48, neck=None, bolts=0, bolt_m=None, node=None,
               hollow=0.0):
        """Mating flange whose flat face lies at Y = y and whose body extends `height` towards -up: full
        nominal radius, chamfered rim, then a neck (default radius - height) half as tall. `bolts` hex
        heads stand on the shoulder. `hollow` > 0 leaves a hole of that radius (no end cap)."""
        neck = radius - height * .9 if neck is None else neck
        c = height * .18
        d = -up
        profile = [(y, radius - c), (y + d * c, radius), (y + d * (height - c), radius),
                   (y + d * height, radius - c), (y + d * height, neck), (y + d * height * 1.5, neck)]
        if hollow > 0:
            profile = [(y, hollow)] + profile + [(y + d * height * 1.5, hollow), (y, hollow)]
            self.lathe(profile, m, n, node=node)
        else:
            self.lathe(profile if up < 0 else profile[::-1], m, n, (up < 0, up > 0), node=node)
        if bolts:
            self.bolts((radius + neck) / 2 - c * .3, y + d * height, bolts, bolt_m or m,
                       min(.016, (radius - neck) * .42), up=d, node=node)

    # -- finishing
    def bounds(self):
        verts = [v for g in self.nodes.values() for v in g['verts']]
        lo = Vector(tuple(min(v[i] for v in verts) for i in range(3)))
        hi = Vector(tuple(max(v[i] for v in verts) for i in range(3)))
        return lo, hi

    def export(self, filename=None, fit=True, quiet=False):
        """Scales and centres the geometry to the catalogue size (`fit`), builds one object per node with
        weighted normals, writes src/assets/parts/<ident>.glb, and returns the objects (renamed to
        '<ident>.<node>' afterwards, so node names stay free for the next part)."""
        lo, hi = self.bounds()
        center = (lo + hi) / 2 if fit else Vector((0, 0, 0))
        scale = Vector(tuple(self.size[i] / (hi[i] - lo[i]) for i in range(3))) if fit else Vector((1, 1, 1))
        off = max(abs(s - 1) for s in scale) > 2e-4 or center.length > 2e-4
        triangles = sum(len(f) - 2 for g in self.nodes.values() for f in g['faces'])
        if not quiet:
            print('PART %-20s %6d tris  scale (%.4f %.4f %.4f)  offset (%.4f %.4f %.4f)%s' % (
                self.ident, triangles, *scale, *center, '  <-- not designed to size' if off else ''))
        objects = []
        for name, g in self.nodes.items():
            mesh = bpy.data.meshes.new(name)
            o = Vector(self.origins.get(name, (0, 0, 0)))
            verts = [((v.x - center.x) * scale.x - o.x, -(v.z - center.z) * scale.z + o.z, (v.y - center.y) * scale.y - o.y)
                     for v in g['verts']]
            mesh.from_pydata(verts, [], g['faces'])
            for m in g['slots']:
                mesh.materials.append(m)
            mesh.polygons.foreach_set('material_index', g['mats'])
            mesh.polygons.foreach_set('use_smooth', [not f for f in g['flat']])
            mesh.update()
            mesh.set_sharp_from_angle(angle=SHARP)
            ob = bpy.data.objects.new(name, mesh)
            bpy.context.collection.objects.link(ob)
            ob.name = name
            ob.location = (o.x, -o.z, o.y)
            mod = ob.modifiers.new('Weighted normals', 'WEIGHTED_NORMAL')
            mod.keep_sharp = True
            mod.weight = 50
            objects.append(ob)
        bpy.ops.object.select_all(action='DESELECT')
        for ob in objects:
            ob.select_set(True)
            bpy.context.view_layer.objects.active = ob
            bpy.ops.object.modifier_apply(modifier='Weighted normals')
        bpy.ops.object.select_all(action='DESELECT')
        for ob in objects:
            ob.select_set(True)
        export_glb(os.path.join(OUT, (filename or self.ident) + '.glb'))
        for ob in objects:
            ob.name = self.ident + '.' + ob.name
        self.objects = objects
        return objects


def export_glb(path, selection=True):
    """Writes the selected objects as a GLB: Y up, positions and normals only (the game's part shader
    needs no UVs, and leaving them out saves a fifth of the bytes)."""
    bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', use_selection=selection, export_yup=True,
                              export_texcoords=False, export_apply=True, export_animations=False)


def studio_render(path, placements, ortho=22, eye=(9, -16, 20), samples=32, resolution=(1600, 1200)):
    """Contact sheet: `placements` = [(objects, (x, y, z) in Blender space, label or None)]. Only with
    NEMONAUT_PREVIEW set; saves nothing else."""
    if not PREVIEW:
        return
    white = material('Ceramic | warm white', (.78, .82, .82), .2, .32)
    for objects, position, label in placements:
        for ob in objects:
            ob.location = Vector(position)
        if label:
            font = bpy.data.curves.new(label + ' label', 'FONT')
            font.body, font.align_x, font.size = label, 'CENTER', .22
            text = bpy.data.objects.new(label + ' label', font)
            bpy.context.collection.objects.link(text)
            text.location = (position[0], position[1] - 1.4, .03)
            text.data.materials.append(white)
    bpy.ops.mesh.primitive_plane_add(size=200)
    bpy.context.object.data.materials.append(material('Studio slate', (.022, .035, .052), .15, .5))
    scene = bpy.context.scene
    scene.world = scene.world or bpy.data.worlds.new('Studio')
    scene.world.use_nodes = True
    background = scene.world.node_tree.nodes['Background']
    background.inputs[0].default_value = (.16, .21, .29, 1)
    background.inputs[1].default_value = .5
    for position, power, size in [((2, -6, 14), 2600, 9), ((-8, -2, 9), 1800, 8), ((1, 9, 12), 3000, 8)]:
        bpy.ops.object.light_add(type='AREA', location=position)
        light = bpy.context.object
        light.data.energy, light.data.shape, light.data.size = power, 'DISK', size
        light.rotation_euler = (-light.location).to_track_quat('-Z', 'Y').to_euler()
    bpy.ops.object.camera_add(location=eye)
    camera = bpy.context.object
    camera.rotation_euler = (Vector((0, 0, 1)) - camera.location).to_track_quat('-Z', 'Y').to_euler()
    camera.data.type, camera.data.ortho_scale = 'ORTHO', ortho
    scene.camera = camera
    scene.render.engine = 'CYCLES'
    scene.cycles.samples = samples
    scene.render.resolution_x, scene.render.resolution_y = resolution
    scene.render.resolution_percentage = 100
    scene.render.filepath = path
    bpy.ops.render.render(write_still=True)


def scaled_copy(ident, source, scale, node=None, axial=None):
    """A catalogue part that is another part's GLB scaled up: imports src/assets/parts/<source>.glb, bakes
    the scale into one joined mesh (custom normals survive a uniform scale) and exports it as <ident>.glb.
    `axial` scales the part's Y axis (its length) apart from `scale` across it; the normals are then
    rebuilt as export() builds them. Returns the object, renamed '<ident>' so that `node` stays free."""
    bpy.ops.object.select_all(action='DESELECT')
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=os.path.join(OUT, source + '.glb'))
    imported = set(bpy.data.objects) - before
    meshes = [o for o in imported if o.type == 'MESH']
    bpy.context.view_layer.update()
    for o in meshes:
        # The part's Y axis is Blender's Z once imported.
        stretch = Matrix.Scale(scale, 4) if axial is None else Matrix.Diagonal((scale, scale, axial, 1))
        transform = stretch @ o.matrix_world.copy()
        o.data = o.data.copy()
        o.data.transform(transform)
        o.parent = None
        o.matrix_world = Matrix.Identity(4)
    for o in imported:
        if o.type != 'MESH':
            bpy.data.objects.remove(o, do_unlink=True)
    bpy.ops.object.select_all(action='DESELECT')
    for o in meshes:
        o.select_set(True)
    bpy.context.view_layer.objects.active = meshes[0]
    if len(meshes) > 1:
        bpy.ops.object.join()
    ob = bpy.context.object
    if axial is not None and abs(axial - scale) > 1e-9:
        mesh = ob.data
        if mesh.has_custom_normals:
            bpy.ops.mesh.customdata_custom_splitnormals_clear()
        mesh.set_sharp_from_angle(angle=SHARP)
        mod = ob.modifiers.new('Weighted normals', 'WEIGHTED_NORMAL')
        mod.keep_sharp = True
        mod.weight = 50
        bpy.ops.object.modifier_apply(modifier='Weighted normals')
    ob.name = node or ident
    export_glb(os.path.join(OUT, ident + '.glb'))
    ob.name = ident
    return ob
