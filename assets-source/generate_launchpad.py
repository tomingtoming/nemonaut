"""Launch complex 01: original editable Blender scenery, metre scale.

Run headless: blender -b -P assets-source/generate_launchpad.py, then generate_space_center.py (the campus
embeds these meshes and the tests compare the two files).

The launch deck stays flush with the existing ground and the central 16 m is clear from above: craft of any
size stand there, and the physics floor is a plane. Blender axes: x east, y north, z up (glTF: z = -y).
The game's first view of a flight is from the south (-y), so the tall things stand north of the deck.

Seven meshes leave this file, one per material. Colours that differ inside one mesh are vertex colours
(attribute "Col") on a white or pale base, so the whole steelwork is one draw call:
  Weathered warm concrete  foundation, slabs (each its own tone), blast walls, deflectors, footings
  Scorched graphite        flat burnt surfaces: deck, exhaust channels, grates
  Oxidised blue steel      every steel member whatever its paint (white base; scenery-materials.ts
                           paints the tower's obstruction bands on vertices that are bluish)
  Warm white paint         clad or plated volumes: water tower tank, pump house, cabinets
  Safety ochre             paint lying on the ground: ring, chevrons, lettering, road lines
  Service road             asphalt
  Warm floodlight          lamp lenses (emissive)
Set NEMONAUT_PREVIEW=/abs/dir to write quick workbench renders there; NEMONAUT_STUDIO=1 renders the
Cycles studio picture into artifacts/.
"""
import bpy, math, os, random
from mathutils import Vector

root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.context.scene.unit_settings.system = 'METRIC'


def mat(name, color, metal=0, rough=.7, emission=0):
    m = bpy.data.materials.new(name)
    m.diffuse_color = (*color, 1)
    m.use_nodes = True
    p = m.node_tree.nodes.get('Principled BSDF')
    p.inputs['Base Color'].default_value = (*color, 1)
    p.inputs['Metallic'].default_value = metal
    p.inputs['Roughness'].default_value = rough
    if emission:
        p.inputs['Emission Color'].default_value = (*color, 1)
        p.inputs['Emission Strength'].default_value = emission
    return m


concrete = mat('Weathered warm concrete', (.48, .49, .44))
dark = mat('Scorched graphite', (.035, .043, .043))
steel = mat('Oxidised blue steel', (1, 1, 1), .65)
white = mat('Warm white paint', (.78, .78, .67), .25)
ochre = mat('Safety ochre', (1, 1, 1))
asphalt = mat('Service road', (.08, .095, .09))
lamp = mat('Warm floodlight', (.98, .75, .35), 0, .3, 4)

# Vertex colours (linear). Steelwork:
BLUE = (.12, .21, .23)        # structural steel: the shader bands it red and white on the tower
GALV = (.36, .40, .41)        # galvanised: lightning masts, pipe racks, fence
PIPE = (.20, .30, .33)        # water mains
YELLOW = (.92, .52, .07)      # railings, bollards
PAINT = (.78, .78, .67)       # white painted steel
RED = (.72, .05, .03)
SOOT = (.05, .055, .055)      # lamp housings, lift shaft, hoses
RUST = (.30, .13, .055)
PLATE = (.07, .078, .082)     # floor plates: grate frames, trench covers
# Ground paint:
MARK_Y = (.92, .52, .07)
MARK_W = (.78, .78, .67)


def tint(o, color):
    """Paints the whole object in one vertex colour (multiplied with its material's base colour)."""
    attribute = o.data.color_attributes.new('Col', 'FLOAT_COLOR', 'POINT')
    for d in attribute.data:
        d.color = (*color, 1)
    return o


def finish(o, name, m, color=None):
    o.name = name
    o.data.materials.append(m)
    return tint(o, color or (1, 1, 1))


def box(name, p, d, m, color=None, bevel=0, turn=0):
    bpy.ops.mesh.primitive_cube_add(size=1, location=p)
    o = bpy.context.object
    o.dimensions = d
    o.rotation_euler[2] = turn
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    if bevel:
        b = o.modifiers.new('Worn edges', 'BEVEL')
        b.width = bevel
        b.segments = 2
        bpy.context.view_layer.objects.active = o
        bpy.ops.object.modifier_apply(modifier=b.name)
    return finish(o, name, m, color)


def cyl(name, p, r, h, m, color=None, n=24, top=None, caps=True):
    """Upright cylinder, or a cone frustum when `top` (the upper radius) is given."""
    fill = 'NGON' if caps else 'NOTHING'
    if top is None:
        bpy.ops.mesh.primitive_cylinder_add(vertices=n, radius=r, depth=h, location=p, end_fill_type=fill)
    else:
        bpy.ops.mesh.primitive_cone_add(vertices=n, radius1=r, radius2=top, depth=h, location=p, end_fill_type=fill)
    o = bpy.context.object
    for f in o.data.polygons:
        f.use_smooth = len(f.vertices) == 4
    return finish(o, name, m, color)


def beam(name, a, b, r, m=None, color=BLUE, n=6, caps=False):
    """A round member between two points; its ends are open (they meet other members)."""
    va, vb = Vector(a), Vector(b)
    o = cyl(name, (va + vb) / 2, r, (vb - va).length, m or steel, color, n, caps=caps)
    o.rotation_euler = (vb - va).to_track_quat('Z', 'Y').to_euler()
    return o


def run(name, points, r, color=PIPE, n=8):
    """A pipe through the points, with a ball at every bend."""
    for a, b in zip(points, points[1:]):
        beam(name, a, b, r, steel, color, n)
    for p in points[1:-1]:
        bpy.ops.mesh.primitive_uv_sphere_add(segments=n, ring_count=4, radius=r * 1.12, location=p)
        finish(bpy.context.object, name + ' elbow', steel, color)


def stencil(text, p, size, color):
    cu = bpy.data.curves.new(text, 'FONT')
    cu.body = text
    cu.size = size
    cu.align_x = 'CENTER'
    cu.extrude = .001
    ob = bpy.data.objects.new(text, cu)
    bpy.context.collection.objects.link(ob)
    ob.location = p
    bpy.ops.object.select_all(action='DESELECT')
    ob.select_set(True)
    bpy.context.view_layer.objects.active = ob
    bpy.ops.object.convert(target='MESH')
    finish(bpy.context.object, 'Stencil ' + text, ochre, color)


rng = random.Random(166)

# --- Deck at ground level: slabs of slightly different pours, a heat-stained centre, exhaust channels. ---
box('Apron foundation', (0, 0, -.18), (72, 76, .4), concrete, (.88, .9, .9), .1)
for x in range(-30, 36, 6):
    for y in range(-30, 36, 6):
        tone = rng.uniform(.84, 1)
        box('Individual apron slab', (x, y, .027), (5.96, 5.96, .012), concrete, (tone, tone, tone * rng.uniform(.97, 1)))
cyl('Blast stained launch deck', (0, 0, .043), 8, .014, dark, n=64)
for x in [-4.5, 4.5]:
    box('Exhaust grid frame', (x, 0, .059), (2.8, 11, .018), steel, PLATE)
    for y in range(-5, 6):
        box('Refractory grate slat', (x, y, .073), (2.7, .17, .015), dark)
for a in range(0, 360, 10):
    theta = math.radians(a)
    box('Segmented safety ring', (9 * math.cos(theta), 9 * math.sin(theta), .052), (.95, .16, .015), ochre, MARK_Y,
        turn=theta + math.pi / 2)
stencil('01', (0, -16, .06), 6, MARK_W)
stencil('LAUNCH COMPLEX', (0, -19, .06), 1, MARK_W)
for x in [-11, 11]:
    for y in range(-8, 10, 2):
        box('Keep clear chevron', (x, y, .054), (1.5, .42, .012), ochre, MARK_Y, turn=math.pi / 4)
# Exhaust channels between pairs of blast walls. Each wall has a coping, buttresses on the face away from
# the flame, and at the north end a raked deflector that throws the exhaust up and away from the gate.
for x in [-14, 14]:
    box('Refractory exhaust channel', (x, 0, .04), (5, 22, .05), dark)
    for y in [-8, -4, 0, 4, 8]:
        box('Channel expansion seam', (x, y, .08), (5, .08, .015), steel, RUST)
    for dx in [-2.8, 2.8]:
        box('Blast wall', (x + dx, 0, .9), (.5, 24, 1.8), concrete, None, .12)
        box('Blast wall coping', (x + dx, 0, 1.86), (.78, 24.3, .13), concrete, (.93, .93, .93))
        for y in range(-10, 11, 4):
            box('Blast wall buttress', (x + dx + math.copysign(.44, dx), y, .63), (.42, .5, 1.25), concrete)
    # Deflector: a wedge of refractory-faced concrete across the channel's north end.
    m = bpy.data.meshes.new('Flame deflector')
    w, y0, y1, h = 2.55, 12.2, 16.4, 3.1
    profile = [(y0, .05), (y0 + 1.2, .35), (y0 + 2.4, 1.2), (y0 + 3.3, 2.3), (y1 - .5, h), (y1, h), (y1, .05)]
    v = [(x - w, y, z) for y, z in profile] + [(x + w, y, z) for y, z in profile]
    k = len(profile)
    f = [tuple(range(k - 1, -1, -1)), tuple(range(k, 2 * k))] + [(i, (i + 1) % k, k + (i + 1) % k, k + i) for i in range(k)]
    m.from_pydata(v, [], f)
    m.update()
    o = bpy.data.objects.new('Flame deflector', m)
    bpy.context.collection.objects.link(o)
    finish(o, 'Flame deflector', concrete, (.8, .78, .76))
    for dx in [-2.8, 2.8]:
        box('Deflector cheek wall', (x + dx, 14.4, 1.75), (.5, 4.6, 3.5), concrete, None, .1)
# Deluge nozzles at the deck's corners, outside the clear circle.
for sx in [-1, 1]:
    for sy in [-1, 1]:
        x, y = sx * 9.6, sy * 9.6
        beam('Deluge nozzle riser', (x, y, 0), (x, y, 1.5), .16, color=PIPE, n=8)
        beam('Deluge nozzle head', (x, y, 1.5), (x - sx * .55, y - sy * .55, 1.95), .2, color=RED, n=8, caps=True)
        cyl('Deluge nozzle flange', (x, y, .09), .34, .14, steel, GALV, 10)

# --- Service tower north-west of the deck: lattice, stair flights, lift shaft, arms, hammerhead crane. ---
tx, ty = -22, 12
toward = Vector((-tx, -ty, 0)).normalized()  # from the tower to the deck centre
for x in [tx - 2.5, tx + 2.5]:
    for y in [ty - 2.5, ty + 2.5]:
        box('Tower footing', (x, y, .45), (2, 2, .9), concrete, None, .1)
        beam('Main gantry chord', (x, y, .6), (x, y, 34), .22, n=8)
for z in range(2, 31, 4):
    for y in [ty - 2.5, ty + 2.5]:
        beam('Gantry cross brace', (tx - 2.5, y, z), (tx + 2.5, y, z + 3.8), .09)
        beam('Gantry cross brace', (tx + 2.5, y, z), (tx - 2.5, y, z + 3.8), .09)
    for x in [tx - 2.5, tx + 2.5]:
        beam('Tower side brace', (x, ty - 2.5, z), (x, ty + 2.5, z + 3.8), .09)
    box('Service platform', (tx, ty, z), (6.6, 6.6, .18), steel, BLUE)
    for y in [ty - 3.2, ty + 3.2]:
        beam('Platform railing', (tx - 3.2, y, z + 1.1), (tx + 3.2, y, z + 1.1), .045, color=YELLOW)
        beam('Platform mid rail', (tx - 3.2, y, z + .55), (tx + 3.2, y, z + .55), .03, color=YELLOW, n=4)
        for x in [tx - 3.2, tx, tx + 3.2]:
            beam('Railing post', (x, y, z), (x, y, z + 1.1), .045, color=YELLOW, n=4)
    for x in [tx - 3.2, tx + 3.2]:
        beam('Platform railing', (x, ty - 3.2, z + 1.1), (x, ty + 3.2, z + 1.1), .045, color=YELLOW)
    for i in range(12):
        box('Gantry stair tread', (tx - 1.5 + i * .24, ty - 1, z + i / 3), (1.2, .8, .08), steel, PAINT)
    beam('Stair stringer', (tx - 1.6, ty - 1.45, z), (tx + 1.3, ty - 1.45, z + 3.9), .05, color=YELLOW, n=4)
box('Lift shaft', (tx - 1, ty + 1, 17), (1.3, 1.3, 32), steel, SOOT)
box('Lift machine room', (tx - 1, ty + 1, 35.2), (2.4, 2.4, 2.2), steel, PAINT, .08)
box('Tower crown platform', (tx, ty, 34), (6.6, 6.6, .18), steel, BLUE)
# Weather screens on the north and west faces of three levels: the lattice is not see-through everywhere.
for z in [6, 18, 26]:
    box('Weather screen', (tx, ty + 3.25, z + 1.9), (6.2, .08, 3.4), steel, PAINT)
    box('Weather screen', (tx - 3.25, ty, z + 1.9), (.08, 6.2, 3.4), steel, PAINT)
# Swing arms toward the vehicle: a trussed box girder with an umbilical plate, drooping hoses behind it.
side = Vector((-toward.y, toward.x, 0))
for z, reach in [(10, 7.5), (22, 8.5), (30, 6)]:
    start = Vector((tx, ty, z)) + toward * 3.3
    end = start + toward * reach
    for s in [-.45, .45]:
        for dz in [0, .9]:
            beam('Swing arm chord', start + side * s + Vector((0, 0, dz)), end + side * s + Vector((0, 0, dz)), .07, color=GALV)
    steps = int(reach / 1.5)
    for i in range(steps):
        a = start + toward * (reach * i / steps)
        b = start + toward * (reach * (i + 1) / steps)
        for s in [-.45, .45]:
            beam('Swing arm lacing', a + side * s, b + side * s + Vector((0, 0, .9)), .035, n=4, color=GALV)
        beam('Swing arm tie', b + side * -.45, b + side * .45, .035, n=4, color=GALV)
    box('Umbilical plate', end + Vector((0, 0, .45)), (.3, 1.5, 1.4), steel, PAINT, turn=math.atan2(toward.y, toward.x))
    beam('Arm stay', Vector((tx, ty, z + 3.4)) + toward * 3.3, start + toward * (reach * .7) + Vector((0, 0, .9)), .05, n=4, color=GALV)
    hose = [end + toward * -.3 + Vector((0, 0, .1)), end + toward * -1.6 + Vector((0, 0, -1.5)),
            end + toward * -3.2 + Vector((0, 0, -1.9)), start + Vector((0, 0, -.9))]
    for a, b in zip(hose, hose[1:]):
        beam('Umbilical hose', a, b, .07, color=SOOT, n=5)
# Hammerhead crane on the crown, jib toward the deck (its hook stays 9 m from the centre).
crown = Vector((tx, ty, 34))
for s in [-.6, .6]:
    beam('Crane jib chord', crown + side * s + toward * -4 + Vector((0, 0, 3)), crown + side * s + toward * 13 + Vector((0, 0, 3)), .09, color=YELLOW)
beam('Crane jib top chord', crown + toward * -4 + Vector((0, 0, 4.1)), crown + toward * 13 + Vector((0, 0, 4.1)), .09, color=YELLOW)
for i in range(11):
    a = crown + toward * (-4 + 17 * i / 11)
    b = crown + toward * (-4 + 17 * (i + .5) / 11) + Vector((0, 0, 4.1))
    c = crown + toward * (-4 + 17 * (i + 1) / 11)
    for s in [-.6, .6]:
        beam('Crane jib lacing', a + side * s + Vector((0, 0, 3)), b, .04, n=4, color=YELLOW)
        beam('Crane jib lacing', b, c + side * s + Vector((0, 0, 3)), .04, n=4, color=YELLOW)
for s in [-.6, .6]:
    for d in [-1.6, 1.6]:
        beam('Crane pedestal leg', crown + side * (s * 2.2) + toward * d, crown + side * s + toward * (d * .5) + Vector((0, 0, 3)), .1, color=YELLOW)
box('Crane counterweight', crown + toward * -3.4 + Vector((0, 0, 2.6)), (1.6, 1.6, 1.1), steel, SOOT, turn=math.atan2(toward.y, toward.x))
box('Crane trolley', crown + toward * 11.5 + Vector((0, 0, 2.75)), (.9, 1.5, .4), steel, YELLOW, turn=math.atan2(toward.y, toward.x))
beam('Crane hoist rope', crown + toward * 11.5 + Vector((0, 0, 2.6)), crown + toward * 11.5 + Vector((0, 0, -2.5)), .025, color=SOOT, n=4)
box('Crane hook block', crown + toward * 11.5 + Vector((0, 0, -2.8)), (.45, .45, .7), steel, YELLOW)
# Work lights under four platforms, facing the deck.
for z in [10, 18, 26, 34]:
    for s in [-2.2, 2.2]:
        at = Vector((tx, ty, z - .3)) + toward * 3.25 + side * s
        box('Tower work light', at, (.3, .6, .25), lamp, turn=math.atan2(toward.y, toward.x))
beam('Tower lightning rod', (tx - 2, ty + 2, 36.3), (tx - 2, ty + 2, 41.2), .07, color=PAINT)
cyl('Tower beacon', (tx - 2, ty + 2, 36.5), .24, .4, steel, RED, 10)
# Propellant and purge lines up the east face, a cable tray beside them, cabinets at the foot.
for i, r in enumerate([.16, .11, .11]):
    y = ty - 1.6 + i * .5
    run('Tower riser', [(tx + 2.95, y, .4), (tx + 2.95, y, 30.6), (tx + 3.6, y, 30.6)], r, [PIPE, PAINT, GALV][i])
box('Tower cable tray', (tx + 2.9, ty + 1.2, 16), (.12, .6, 31), steel, GALV)
for y in [ty - 5.5, ty - 7.2]:
    box('Tower service cabinet', (tx + 4.6, y, .95), (1.1, 1.4, 1.9), white, None, .06)
box('Cable trench cover', (-11.8, 6.2, .05), (13.5, .9, .03), steel, PLATE, turn=math.atan2(-6, 11.8))

# --- Lightning protection: four lattice masts with a catenary wire around the pad. ---
tops = []
for sx, sy in [(-1, -1), (1, -1), (1, 1), (-1, 1)]:
    cx, cy = sx * 32.5, sy * 33
    box('Lightning mast footing', (cx, cy, .35), (2.6, 2.6, .7), concrete, None, .1)
    legs = [(math.cos(a), math.sin(a)) for a in [math.pi / 2, math.pi * 7 / 6, math.pi * 11 / 6]]
    levels = [(.7, 1.15)] + [(.7 + 37.3 * i / 11, 1.15 - .93 * i / 11) for i in range(1, 12)]
    for i, (z, r) in enumerate(levels):
        ring = [Vector((cx + r * ux, cy + r * uy, z)) for ux, uy in legs]
        for j in range(3):
            if i:
                beam('Lightning mast leg', below[j], ring[j], .075, color=GALV, n=5)
                beam('Lightning mast lacing', below[j], ring[(j + 1) % 3], .032, color=GALV, n=4)
            beam('Lightning mast girt', ring[j], ring[(j + 1) % 3], .032, color=GALV, n=4)
        below = ring
    beam('Lightning mast spike', (cx, cy, 38), (cx, cy, 41.5), .05, color=PAINT, n=5)
    cyl('Lightning mast insulator', (cx, cy, 38.1), .22, .5, steel, PAINT, 8)
    cyl('Lightning mast obstruction light', (cx, cy, 38.55), .16, .3, steel, RED, 8)
    tops.append(Vector((cx, cy, 38.4)))
for a, b in zip(tops, tops[1:] + tops[:1]):
    previous = a
    for i in range(1, 9):
        t = i / 8
        p = a.lerp(b, t) + Vector((0, 0, -3 * 4 * t * (1 - t)))
        beam('Catenary wire', previous, p, .012, color=GALV, n=4)
        previous = p

# --- Deluge water tower north-east, its mains to the deck, and the pump house. ---
wx, wy = 25, 21
bpy.ops.mesh.primitive_uv_sphere_add(segments=24, ring_count=12, radius=1, location=(wx, wy, 26.5))
o = finish(bpy.context.object, 'Water tower tank', white)
o.scale = (5.6, 5.6, 4.2)
for p in o.data.polygons:
    p.use_smooth = True
cyl('Water tower collar', (wx, wy, 26.5), 5.66, .5, steel, BLUE, 24)
cyl('Water tower cap', (wx, wy, 30.9), 1.1, .5, steel, GALV, 12)
cyl('Water tower riser', (wx, wy, 11.6), 1.0, 23, white, None, 12)
for i in range(6):
    a = math.tau * i / 6
    b = math.tau * (i + 1) / 6
    foot = Vector((wx + 6.2 * math.cos(a), wy + 6.2 * math.sin(a), .1))
    head = Vector((wx + 4.6 * math.cos(a), wy + 4.6 * math.sin(a), 24.4))
    box('Water tower footing', foot + Vector((0, 0, .2)), (1.3, 1.3, .6), concrete, None, .08)
    beam('Water tower leg', foot, head, .2, n=8)
    for k in range(3):
        z0, z1 = .1 + 8.1 * k, .1 + 8.1 * (k + 1)
        at = lambda ang, z: Vector((wx + (6.2 - 1.6 * (z - .1) / 24.3) * math.cos(ang), wy + (6.2 - 1.6 * (z - .1) / 24.3) * math.sin(ang), z))
        beam('Water tower tie rod', at(a, z0), at(b, z1), .035, color=GALV, n=4)
        beam('Water tower tie rod', at(b, z0), at(a, z1), .035, color=GALV, n=4)
        beam('Water tower strut', at(a, z1), at(b, z1), .07, n=5)
beam('Water tower ladder', (wx - 1.1, wy - .3, .2), (wx - 1.1, wy - .3, 23), .04, color=YELLOW, n=4)
beam('Water tower ladder', (wx - 1.1, wy + .3, .2), (wx - 1.1, wy + .3, 23), .04, color=YELLOW, n=4)
run('Water main', [(wx, wy - 1, .7), (wx, 17, .7), (wx, -8, .7), (17.3, -8, .7)], .34, PIPE, 10)
for y in [-4, 4]:
    run('Pad water manifold', [(wx, y, .7), (17.3, y, .7)], .2, PIPE, 8)
for y in range(-8, 18, 5):
    box('Pipe support', (wx, y, .2), (1.1, .35, .4), concrete)
    cyl('Pipe flange', (wx, y + 1.2, .7), .42, .1, steel, GALV, 10).rotation_euler[0] = math.pi / 2
cyl('Gate valve', (wx, 10, 1.25), .32, .5, steel, RED, 8)
box('Pump house', (24, 33, 2.3), (13, 5.6, 4.6), white, None, .15)
box('Pump roof', (24, 33, 4.8), (14, 6.6, .4), steel, BLUE)
for x in [20, 24, 28]:
    box('Service doors', (x, 30.16, 1.9), (2.6, .1, 3.3), steel, PIPE)
for x in [19.5, 28.5]:
    cyl('Roof ventilator', (x, 33, 5.3), .6, .8, steel, GALV, 10)
run('Pump discharge', [(22, 30.2, 1), (22, 27.5, 1), (22, 27.5, .7), (wx - .9, 22, .7)], .22, PIPE, 8)
box('Control cabinet', (-29, -19, 1.3), (2, 1.2, 2.6), white, None, .1)
for x in [-30.2, -27.8]:
    cyl('Cabinet bollard', (x, -20, .5), .14, 1, steel, YELLOW, 8)

# --- Road, perimeter fence, floodlight masts, edge lights; the south gate stays open. ---
box('Access road', (0, -77, -.015), (12, 78, .08), asphalt)
for y in range(-40, -116, -9):
    box('Road centre dash', (0, y, .032), (.15, 4, .012), ochre, MARK_W)
for x in [-6, 6]:
    box('Road edge line', (x, -77, .035), (.12, 78, .012), ochre, MARK_W)
for x in [-36, 36]:
    for y in range(-36, 37, 6):
        beam('Perimeter post', (x, y, 0), (x, y, 2.1), .055, color=GALV, n=5)
    for z in [.4, 1.2, 2]:
        beam('Fence wire', (x, -36, z), (x, 36, z), .018, color=GALV, n=4)
for y in [-36, 36]:
    for x in range(-36, 37, 6):
        if y < 0 and abs(x) < 9:
            continue
        beam('Fence post', (x, y, 0), (x, y, 2.1), .055, color=GALV, n=5)
    for a, b in ([(-36, -9), (9, 36)] if y < 0 else [(-36, 36)]):
        for z in [.4, 1.2, 2]:
            beam('Fence wire', (a, y, z), (b, y, z), .018, color=GALV, n=4)
for x in [-9, 9]:
    beam('Gate post', (x, -36, 0), (x, -36, 2.4), .09, color=YELLOW, n=6)
# Floodlight masts: a rack of six lamps turned toward the deck.
for x in [-30, 30]:
    for y in [-26, 26]:
        aim = Vector((-x, -y, 0)).normalized()
        turn = math.atan2(aim.y, aim.x)
        across = Vector((-aim.y, aim.x, 0))
        cyl('Floodlight mast', (x, y, 5.5), .2, 11, steel, GALV, 8, top=.11)
        box('Floodlight mast base', (x, y, .2), (.9, .9, .4), concrete)
        box('Floodlight rack', Vector((x, y, 10.75)) + aim * .12, (.12, 3.1, 1.3), steel, BLUE, turn=turn)
        for row in [-.32, .32]:
            for col in [-1, 0, 1]:
                at = Vector((x, y, 10.75 + row)) + across * col + aim * .38
                box('Floodlight housing', at, (.42, .82, .5), steel, SOOT, turn=turn)
                box('Floodlight lens', at + aim * .215, (.03, .7, .38), lamp, turn=turn)
for y in range(-28, 33, 8):
    for x in [-33, 33]:
        cyl('Edge marker', (x, y, .13), .12, .26, steel, YELLOW, 8)
        cyl('Edge lamp', (x, y, .28), .1, .05, lamp, None, 8)

# Merge by material to keep the large scene cheap to render.
bpy.context.view_layer.update()
for material in list(bpy.data.materials):
    objs = [o for o in bpy.context.scene.objects if o.type == 'MESH' and material in list(o.data.materials)]
    if not objs:
        continue
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.join()
    o = bpy.context.object
    o.name = 'Pad01 ' + material.name
    o.data.color_attributes.active_color = o.data.color_attributes['Col']
    o.data.color_attributes.render_color_index = o.data.color_attributes.find('Col')
    print('MESH', o.name, sum(len(p.vertices) - 2 for p in o.data.polygons))
bpy.ops.object.select_all(action='SELECT')
bpy.ops.export_scene.gltf(
    filepath=os.path.join(root, 'src', 'assets', 'scenery', 'launchpad.glb'), export_format='GLB', use_selection=True,
    export_yup=True, export_texcoords=False, export_vertex_color='ACTIVE', export_active_vertex_color_when_no_material=True)
scene = bpy.context.scene
scene.world = bpy.data.worlds.new('Coastal daylight')
scene.world.use_nodes = True
scene.world.node_tree.nodes['Background'].inputs[0].default_value = (.35, .45, .6, 1)
bpy.ops.object.light_add(type='AREA', location=(20, -30, 60))
o = bpy.context.object
o.data.energy = 45000
o.data.size = 45
o.rotation_euler = (-o.location).to_track_quat('-Z', 'Y').to_euler()
bpy.ops.object.camera_add(location=(70, -90, 65))
cam = bpy.context.object
cam.rotation_euler = (Vector((0, 0, 8)) - cam.location).to_track_quat('-Z', 'Y').to_euler()
cam.data.type = 'ORTHO'
cam.data.ortho_scale = 130
scene.camera = cam
scene.render.resolution_x = 1500
scene.render.resolution_y = 1100
scene.render.resolution_percentage = 100
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(root, 'assets-source', 'launchpad.blend'))
preview = os.environ.get('NEMONAUT_PREVIEW')
if preview:
    scene.render.engine = 'BLENDER_WORKBENCH'
    scene.display.shading.light = 'STUDIO'
    scene.display.shading.color_type = 'VERTEX'
    scene.display.shading.show_shadows = True
    scene.display.shading.show_cavity = True
    for name, location, target, scale in [('overview', (70, -90, 65), (0, 0, 8), 130), ('south', (14, -120, 12), (0, 0, 19), 95),
                                           ('deck', (10, -24, 7), (-6, 6, 6), 44)]:
        cam.location = location
        cam.rotation_euler = (Vector(target) - cam.location).to_track_quat('-Z', 'Y').to_euler()
        cam.data.ortho_scale = scale
        scene.render.filepath = os.path.join(preview, 'launchpad-' + name + '.png')
        bpy.ops.render.render(write_still=True)
if os.environ.get('NEMONAUT_STUDIO'):
    scene.render.engine = 'CYCLES'
    scene.cycles.samples = 24
    scene.render.filepath = os.path.join(root, 'artifacts', 'launchpad166-studio.png')
    bpy.ops.render.render(write_still=True)
print('COMPLETE launchpad')
