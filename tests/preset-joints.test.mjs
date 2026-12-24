import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {PARTS, preset} from '../dist/catalog.js';
import {nodeConnection} from '../dist/attachment-nodes.js';
import {surfaceMountOf, skinRadius, surfaceHitPose} from '../dist/placement-poses.js';

const GAP = 0.005,
  ANGLE = (2 * Math.PI) / 180;
const KINDS = [
  'atlas',
  'asparagus',
  'rocket',
  'launcher',
  'returner',
  'reentry',
  'lunar-return',
  'lunar-expedition',
  'lunar-surface-expedition',
  'recovery',
  'rcs',
  'orbiter',
  'lander',
  'twin',
  'rendezvous',
  'orbital-tug',
  'tug-launcher',
  'docking',
  'plane',
  'plane-large',
  'transport',
  'transport-cargo',
  'cargo-lab',
  'courier',
  'rover',
  'boat',
  'boat-large',
  'sub',
  'sub-large'
];
const quaternion = p => new T.Quaternion().setFromEuler(new T.Euler(...p.r));
/** The gap between a mount (point and direction in the body's frame) and the body's surface, and whether it stands square. */
function standing(type, point, into) {
  const [x, y, z] = PARTS[type].size,
    radius = skinRadius(type, point.y);
  let gap, normal;
  if (radius !== null && Math.abs(into.y) < 0.9) {
    gap = Math.abs(point.y) <= y / 2 + GAP ? Math.hypot(point.x, point.z) - radius : Infinity;
    // A cone's skin leans by its slope: only the azimuth is checked there.
    const [top, bottom] = PARTS[type].stackDiameters ?? [0, 1];
    normal = new T.Vector3(point.x, 0, point.z).normalize();
    if (top !== bottom) normal.multiplyScalar(Math.hypot(into.x, into.z)).setY(-into.y);
    // Depth is measured square to the leaning skin.
    if (Number.isFinite(gap)) gap *= Math.hypot(into.x, into.z);
  } else {
    // The envelope face the mount looks into.
    const axis = [0, 1, 2].reduce((a, b) =>
        Math.abs(into.getComponent(b)) > Math.abs(into.getComponent(a)) ? b : a
      ),
      sign = -Math.sign(into.getComponent(axis)),
      half = [x / 2, y / 2, z / 2];
    normal = new T.Vector3().setComponent(axis, sign);
    gap = [0, 1, 2].every(i => i === axis || Math.abs(point.getComponent(i)) <= half[i] + GAP)
      ? sign * point.getComponent(axis) - half[axis]
      : Infinity;
  }
  return {gap, square: into.angleTo(normal.negate()) < ANGLE};
}
/**
 * How a part meets its parent: 'node' (an aligned node pair), 'surface' (its mount stands on the parent's
 * skin or envelope face, square to it, no further off than 5 mm and no deeper than its embed depth), or
 * 'overhang' (it touches, face to face or in line on an end face, but reaches past the parent's face by the
 * amount given), or 'open' with the measured gap in millimetres (negative: buried). A shape that is the same from both
 * sides (no wing) may stand on the mirror image of its mount, and a part behind a ring lying in a skin as
 * a radial decoupler may stand on the body the ring is buried in.
 */
function joint(parts, child) {
  const parent = parts.find(p => p.id === child.parent);
  if (nodeConnection(parts, {...child, attachment: undefined})) return {kind: 'node'};
  const mount = surfaceMountOf(child.type),
    bodies = [parent];
  if (PARTS[parent.type].decoupler && parent.parent) bodies.push(parts.find(p => p.id === parent.parent));
  let best = {gap: Infinity, square: false};
  // A round stack body lying alongside may face its parent with any side.
  if (!PARTS[child.type].surfaceMount && PARTS[child.type].stackDiameters)
    for (const body of bodies) {
      const centre = new T.Vector3(...child.p)
          .sub(new T.Vector3(...body.p))
          .applyQuaternion(quaternion(body).invert()),
        into = new T.Vector3(-centre.x, 0, -centre.z).normalize(),
        parallel =
          Math.abs(
            new T.Vector3(0, 1, 0)
              .applyQuaternion(quaternion(child))
              .dot(new T.Vector3(0, 1, 0).applyQuaternion(quaternion(body)))
          ) >
          1 - 1e-9,
        found = standing(body.type, centre.clone().addScaledVector(into, mount.point.length()), into);
      if (parallel && found.square && found.gap <= GAP && found.gap >= -0.001) return {kind: 'surface'};
    }
  // ...or stand in line on an end face, anywhere on it (an engine cluster under a thrust plate).
  if (!PARTS[child.type].surfaceMount && PARTS[child.type].stackDiameters)
    for (const end of [1, -1]) {
      const inverse = quaternion(parent).invert(),
        half = PARTS[child.type].size[1] / 2,
        point = new T.Vector3(0, end * half, 0)
          .applyQuaternion(quaternion(child))
          .add(new T.Vector3(...child.p))
          .sub(new T.Vector3(...parent.p))
          .applyQuaternion(inverse),
        found = standing(
          parent.type,
          point,
          new T.Vector3(0, end, 0).applyQuaternion(quaternion(child)).applyQuaternion(inverse)
        );
      if (found.square && Math.abs(found.gap) <= GAP) {
        // In line on an end face: how far the body's rim stands out past the face's own rim.
        const over =
          Math.hypot(point.x, point.z) + PARTS[child.type].size[0] / 2 - PARTS[parent.type].size[0] / 2;
        return over > GAP ? {kind: 'overhang', amount: over} : {kind: 'surface'};
      }
    }
  for (const body of bodies)
    for (const flip of PARTS[child.type].wing ? [1] : [1, -1]) {
      const inverse = quaternion(body).invert(),
        local = v => new T.Vector3(v.x * flip, v.y, v.z).applyQuaternion(quaternion(child)),
        point = local(mount.point)
          .add(new T.Vector3(...child.p))
          .sub(new T.Vector3(...body.p))
          .applyQuaternion(inverse),
        found = standing(body.type, point, local(mount.normal).applyQuaternion(inverse));
      if (found.square && found.gap <= GAP && found.gap >= -mount.embed - 0.001) return {kind: 'surface'};
      if (Math.abs(found.gap) < Math.abs(best.gap)) best = found;
    }
  // ...or two envelopes with parallel axes may simply meet face to face: one axis along which they touch
  // (no further apart than 5 mm, no deeper than the embed depth) while they overlap across the other two.
  {
    const relative = quaternion(parent).invert().multiply(quaternion(child)),
      centre = new T.Vector3(...child.p)
        .sub(new T.Vector3(...parent.p))
        .applyQuaternion(quaternion(parent).invert()),
      axes = [0, 1, 2].map(i => new T.Vector3().setComponent(i, 1).applyQuaternion(relative)),
      aligned = axes.every(v => Math.max(Math.abs(v.x), Math.abs(v.y), Math.abs(v.z)) > Math.cos(ANGLE));
    if (aligned) {
      const own = PARTS[child.type].size,
        half = [0, 1, 2].map(i =>
          axes.reduce((sum, v, j) => sum + (Math.abs(v.getComponent(i)) * own[j]) / 2, 0)
        ),
        gaps = [0, 1, 2].map(
          i => Math.abs(centre.getComponent(i)) - half[i] - PARTS[parent.type].size[i] / 2
        ),
        touching = gaps.filter(g => g <= GAP && g >= -mount.embed - 0.001),
        apart = gaps.filter(g => g > GAP);
      if (touching.length === 1 && !apart.length) {
        // Face to face; anything reaching past the parent's face across the other two axes overhangs.
        const along = gaps.indexOf(touching[0]),
          over = Math.max(
            ...[0, 1, 2]
              .filter(i => i !== along)
              .map(i => Math.abs(centre.getComponent(i)) + half[i] - PARTS[parent.type].size[i] / 2)
          );
        return over > GAP ? {kind: 'overhang', amount: over} : {kind: 'surface'};
      }
    }
  }
  return {kind: 'open', gap: Number.isFinite(best.gap) ? Math.round(best.gap * 1000) : null};
}
function openJoints(kind) {
  const parts = preset(kind),
    open = {};
  for (const p of parts) {
    if (!p.parent) continue;
    const j = joint(parts, p);
    if (j.kind === 'node' || j.kind === 'surface') continue;
    const parent = parts.find(q => q.id === p.parent),
      key =
        `${p.type} on ${parent.type}` + (j.kind === 'overhang' ? ` overhangs ${j.amount.toFixed(2)} m` : '');
    open[key] = (open[key] ?? 0) + 1;
  }
  return open;
}
/**
 * Joints of the example craft that do not close yet, by 'child on parent' with their count. Everything
 * else is a node joint or a surface mount that touches. An entry leaves this table when its craft is
 * rebuilt with the part it is waiting for; a new entry is a preset that drifted from the placement rules.
 */
const OPEN = {
  atlas: {},
  // The braces near the booster tops lean across the gap between the skins, their ends let into both.
  asparagus: {
    'boom1 on tank': 2
  },
  rocket: {},
  // Four 1.25 m engines cannot stand inside the thrust plate's 2.5 m face (accepted).
  launcher: {
    'engine on adapterLarge overhangs 0.26 m': 4
  },
  returner: {
    'engine on adapterLarge overhangs 0.26 m': 4
  },
  reentry: {},
  'lunar-return': {},
  'lunar-expedition': {},
  // The second stage keeps two pairs of legacy engines (one pair overhangs its tank, the other hangs
  // beside it) with the stage ring hung from the tank; the leg frames stand off the craft at the stance
  // its landing needs, with nothing at their station to stand on.
  'lunar-surface-expedition': {
    'engine on tank overhangs 0.70 m': 2,
    'decoupler on tank': 1,
    'truss on tank': 4,
    'landingLeg on truss': 4,
    'engine on tank': 2
  },
  recovery: {},
  rcs: {},
  orbiter: {},
  lander: {},
  twin: {},
  rendezvous: {},
  'orbital-tug': {},
  'tug-launcher': {
    'engine on adapterLarge overhangs 0.26 m': 4
  },
  docking: {},
  // Aircraft are being re-tuned for the new drag model: ailerons hang level behind pitched wings, tail
  // roots are let level into the nacelle or cone, gear hangs from drawn struts, the large jet's engines
  // have no pylons (they stand against the fuselage on its axis, their nozzles 0.6 m past its end), the
  // transport's shoulder roots, pylons and tailplane are let in, as are the large jet's low wing roots
  // (level, 1.5 m below the fuselage's axis, clear of its engines). Flaps and flaperons hang level behind
  // the wing as the ailerons do.
  plane: {
    'aileron on wing': 2,
    'stabilizer on jet': 3,
    'nosegear on cockpit': 1,
    'maingear on tank': 2
  },
  'plane-large': {
    'jetLarge on fuselageLarge overhangs 0.60 m': 2,
    'wingLarge on fuselageLarge': 2,
    'flaperonLarge on wingLarge': 2,
    'nosegearLarge on cockpitLarge': 1,
    'maingearLarge on fuselageLarge': 2,
    'tailplaneLarge on tailConeLarge': 2,
    'stabilizerLarge on tailConeLarge': 1
  },
  transport: {
    'transportWingRoot on transportFuselage': 2,
    'pylonFaired on transportWingRoot': 2,
    'pylonFaired on transportWing': 4,
    'flaperonLarge on transportWingRoot': 2,
    'flapLarge on transportWingRoot': 2,
    'aileronLarge on transportWing': 4,
    'transportTailplane on transportFuselage': 2,
    'transportStabilizer on transportTailplane': 2,
    'rudderLarge on transportStabilizer': 2,
    'maingearLarge on transportFuselage': 16,
    'nosegearLarge on transportFuselage': 4
  },
  'transport-cargo': {
    'transportWingRoot on cargoBay': 2,
    'pylonFaired on transportWingRoot': 2,
    'pylonFaired on transportWing': 4,
    'flaperonLarge on transportWingRoot': 2,
    'flapLarge on transportWingRoot': 2,
    'aileronLarge on transportWing': 4,
    'transportTailplane on transportFuselage': 2,
    'transportStabilizer on transportTailplane': 2,
    'rudderLarge on transportStabilizer': 2,
    'maingearLarge on cargoBay': 16,
    'nosegearLarge on transportFuselage': 4,
    'solar on probe': 2
  },
  // Its panels pass through the payload core; the same payload rides in the cargo transport.
  'cargo-lab': {
    'solar on probe': 2
  },
  // The wide track that keeps the courier upright in a steering correction needs the drawn struts; its
  // frame is wider than the ring it hangs from.
  courier: {
    'truss on decoupler overhangs 0.58 m': 1,
    'wheel on truss': 4
  },
  // The panel lying on the core is wider than the core.
  rover: {
    'solar on probe overhangs 0.38 m': 1
  },
  // The floats are longer than the frame they flank. The screw hangs below and behind the frame for its
  // depth and the rudder behind it in its wash (it waits for a stern bracket).
  boat: {
    'truss on cockpit overhangs 0.07 m': 1,
    'pontoon on truss overhangs 1.50 m': 2,
    'propeller on truss': 1,
    'rudder on truss': 1
  },
  'boat-large': {},
  // Laid out by buoyancy and trim: ballast drums 5 cm off the pod, the frame 7.5 cm above it, screw,
  // rudder and planes at their trimmed stations off the hull (it waits for a tail boom).
  sub: {
    'truss on cockpit': 1,
    'propeller on truss': 1,
    'ballast on truss': 2,
    'rudder on truss': 1,
    'elevator on cockpit': 2,
    'elevator on truss': 2
  },
  'sub-large': {}
};
test('example craft joints are node joints or touching surface mounts, but for the listed open ones', () => {
  const report = {};
  for (const kind of KINDS) report[kind] = openJoints(kind);
  if (process.env.PRESET_JOINTS) console.log(JSON.stringify(report, null, 1));
  assert.deepEqual(Object.keys(OPEN).sort(), [...KINDS].sort());
  for (const kind of KINDS) assert.deepEqual(report[kind], OPEN[kind], kind);
});
test('asparagus boosters lie alongside the core on radial decouplers that pass fuel', () => {
  const parts = preset('asparagus'),
    core = parts.find(p => p.type === 'tank' && p.p[0] === 0),
    rings = parts.filter(p => p.type === 'radialDecouplerPush');
  assert.equal(rings.length, 2);
  for (const ring of rings) {
    assert.equal(ring.parent, core.id);
    assert.equal(ring.fuelCrossfeed, true);
    const booster = parts.find(p => p.parent === ring.id),
      side = Math.sign(ring.p[0]),
      parent = {type: 'tank', position: new T.Vector3(...core.p), rotation: quaternion(core)},
      seat = surfaceHitPose(
        'radialDecouplerPush',
        parent,
        new T.Vector3(side, core.p[1], 0),
        new T.Vector3(side, 0, 0)
      );
    assert.ok(seat.pos.distanceTo(new T.Vector3(...ring.p)) < 1e-9);
    assert.ok(seat.q.angleTo(quaternion(ring)) < 1e-9);
    assert.equal(booster.type, 'tank');
    // Axis parallel to the core; core skin, decoupler and booster flange in a row.
    assert.ok(
      new T.Vector3(0, 1, 0).applyQuaternion(quaternion(booster)).distanceTo(new T.Vector3(0, 1, 0)) < 1e-9
    );
    assert.ok(Math.abs(Math.abs(ring.p[0]) - (skinRadius('tank', 0) + 0.15)) < 1e-9);
    assert.ok(Math.abs(Math.abs(booster.p[0]) - (skinRadius('tank', 0) + 0.3 + 0.625)) < 1e-9);
    assert.equal(booster.p[1], core.p[1]);
  }
});
test('three, six or eight copies on a side node stand on the skin; an edit off a node is counted', async () => {
  const {part} = await import('../dist/catalog.js'),
    {symmetricParts} = await import('../dist/symmetry-placement.js'),
    {releasedAttachments} = await import('../dist/attachment-nodes.js'),
    tank = part('tank'),
    source = {
      pos: new T.Vector3(skinRadius('tank', 0) + 1, 0, 0),
      q: new T.Quaternion(),
      parent: tank.id,
      attachment: {mode: 'node', parentNode: 2, ownNode: 0}
    };
  for (const count of [3, 6, 8]) {
    const fins = symmetricParts([tank], 'fin', source, String(count), 'vab');
    assert.equal(fins.length, count);
    for (const fin of fins) {
      assert.deepEqual(fin.attachment, {mode: 'surface'});
      assert.ok(Math.abs(Math.hypot(fin.p[0], fin.p[2]) - source.pos.x) < 1e-9);
    }
  }
  for (const count of [2, 4])
    for (const fin of symmetricParts([tank], 'fin', source, String(count), 'vab'))
      assert.equal(fin.attachment.mode, 'node');
  const before = [tank, {...part('fin'), id: 'a', attachment: {mode: 'node', parentNode: 2, ownNode: 0}}],
    after = [tank, {...before[1], attachment: {mode: 'free'}}];
  assert.equal(releasedAttachments(before, after), 1);
  assert.equal(releasedAttachments(before, before), 0);
});
test('running gear hangs upright in the horizontal bay; flat faces ignore chamfers; the radial decoupler seats', () => {
  const lying = new T.Quaternion().setFromEuler(new T.Euler(Math.PI / 2, 0, 0)),
    fuselage = {type: 'tank', position: new T.Vector3(0, 1.3, 0), rotation: lying},
    up = new T.Vector3(0, 1, 0);
  // Low on the flank of a lying tank the skin leans 36 degrees: the gear still hangs straight down.
  for (const type of ['maingear', 'nosegear', 'wheel']) {
    const a = (-54 * Math.PI) / 180,
      radial = new T.Vector3(Math.cos(a), Math.sin(a), 0),
      point = radial.clone().multiplyScalar(skinRadius('tank', 0)).add(fuselage.position),
      pose = surfaceHitPose(type, fuselage, point, radial, up),
      mount = surfaceMountOf(type);
    assert.ok(new T.Vector3(0, 1, 0).applyQuaternion(pose.q).distanceTo(up) < 1e-9, type);
    assert.ok(mount.point.clone().applyQuaternion(pose.q).add(pose.pos).distanceTo(point) < 1e-9, type);
    // The axle lies across the fuselage.
    assert.ok(Math.abs(Math.abs(new T.Vector3(1, 0, 0).applyQuaternion(pose.q).x) - 1) < 1e-9, type);
    // Without a bay vertical (the vertical bay) the ordinary rule stands.
    const plain = surfaceHitPose(type, fuselage, point, radial);
    assert.ok(mount.normal.clone().applyQuaternion(plain.q).dot(radial) < -1 + 1e-9, type);
  }
  // A hit on a deck panel's chamfer, 1.7 degrees off the face, stands square on the face.
  const deck = {type: 'deckPanel', position: new T.Vector3(), rotation: new T.Quaternion()},
    chamfer = new T.Vector3(Math.sin(0.03), -Math.cos(0.03), 0),
    wheel = surfaceHitPose('maingear', deck, new T.Vector3(0.9, -0.05, 0.2), chamfer);
  assert.ok(new T.Vector3(0, 1, 0).applyQuaternion(wheel.q).distanceTo(up) < 1e-9);
  // The radial decoupler seats by its -X side, its height along the core; a tank on its +X face lies alongside.
  const core = {type: 'tank', position: new T.Vector3(), rotation: new T.Quaternion()},
    out = new T.Vector3(0, 0, 1),
    ring = surfaceHitPose('radialDecoupler', core, out.clone().multiplyScalar(0.6), out),
    seat = {type: 'radialDecoupler', position: ring.pos, rotation: ring.q},
    booster = surfaceHitPose('tank', seat, ring.pos.clone().addScaledVector(out, 0.15), out);
  assert.ok(new T.Vector3(1, 0, 0).applyQuaternion(ring.q).distanceTo(out) < 1e-9);
  assert.ok(new T.Vector3(0, 1, 0).applyQuaternion(ring.q).distanceTo(up) < 1e-9);
  assert.ok(ring.pos.distanceTo(out.clone().multiplyScalar(skinRadius('tank', 0) + 0.15)) < 1e-9);
  assert.ok(new T.Vector3(0, 1, 0).applyQuaternion(booster.q).distanceTo(up) < 1e-9);
  assert.ok(booster.pos.distanceTo(out.clone().multiplyScalar(skinRadius('tank', 0) + 0.3 + 0.625)) < 1e-9);
  // Equipment: a ladder lies along the body, a radiator and a solar panel stand out by an edge.
  const side = new T.Vector3(1, 0, 0),
    at = side.clone().multiplyScalar(0.6),
    axisOf = (type, local) => new T.Vector3(...local).applyQuaternion(surfaceHitPose(type, core, at, side).q);
  assert.ok(
    axisOf('ladder', [0, 1, 0]).distanceTo(up) < 1e-9 && axisOf('ladder', [0, 0, 1]).distanceTo(side) < 1e-9
  );
  assert.ok(
    axisOf('radiator', [1, 0, 0]).distanceTo(up) < 1e-9 &&
      axisOf('radiator', [0, 1, 0]).distanceTo(side) < 1e-9
  );
  assert.ok(
    axisOf('solar', [1, 0, 0]).distanceTo(side) < 1e-9 && axisOf('solar', [0, 1, 0]).distanceTo(up) < 1e-9
  );
  for (const type of ['whipAntenna', 'cameraMast', 'dishSmall', 'dishLarge', 'floodlight'])
    assert.ok(
      axisOf(type, [0, 1, 0]).distanceTo(side) < 1e-9 && axisOf(type, [0, 0, 1]).distanceTo(up) < 1e-9,
      type
    );
});
test('wings stay level in the horizontal bay, control surfaces stand out from a body, fairing halves close', () => {
  const lying = new T.Quaternion().setFromEuler(new T.Euler(Math.PI / 2, 0, 0)),
    fuselage = {type: 'tank', position: new T.Vector3(0, 1.3, 0), rotation: lying},
    up = new T.Vector3(0, 1, 0),
    r = skinRadius('tank', 0);
  // A root clicked high (56 degrees up), mid and low on the flank: the span is level every time.
  for (const degrees of [56, 0, -40])
    for (const type of ['wing', 'wingDelta', 'stabilizer']) {
      const a = (degrees * Math.PI) / 180,
        radial = new T.Vector3(Math.cos(a), Math.sin(a), 0),
        point = radial.clone().multiplyScalar(r).add(fuselage.position),
        pose = surfaceHitPose(type, fuselage, point, radial, up),
        mount = surfaceMountOf(type);
      assert.ok(
        new T.Vector3(1, 0, 0).applyQuaternion(pose.q).distanceTo(new T.Vector3(1, 0, 0)) < 1e-9,
        type
      );
      assert.ok(
        new T.Vector3(0, 1, 0).applyQuaternion(pose.q).distanceTo(new T.Vector3(0, 0, 1)) < 1e-9,
        type
      );
      const root = mount.point.clone().applyQuaternion(pose.q).add(pose.pos);
      assert.ok(Math.abs(root.y - point.y) < 1e-9 && Math.abs(root.z - point.z) < 1e-9, type);
      // In the vertical bay (no bay vertical) the root stays square to the skin.
      const radialPose = surfaceHitPose(type, fuselage, point, radial);
      assert.ok(new T.Vector3(1, 0, 0).applyQuaternion(radialPose.q).distanceTo(radial) < 1e-9, type);
    }
  // On the crest a fin still stands up.
  const crest = surfaceHitPose('fin', fuselage, new T.Vector3(0, 1.3 + r, 0), up, up);
  assert.ok(new T.Vector3(1, 0, 0).applyQuaternion(crest.q).distanceTo(up) < 1e-9);
  // A float under the belly keeps its deck up although the skin leans 30 degrees.
  const lean = new T.Vector3(Math.sin(0.52), -Math.cos(0.52), 0),
    float = surfaceHitPose(
      'pontoon',
      fuselage,
      lean.clone().multiplyScalar(r).add(fuselage.position),
      lean,
      up
    );
  assert.ok(new T.Vector3(0, 0, 1).applyQuaternion(float.q).distanceTo(up) < 1e-9);
  // On a nose cone, whose skin faces forward, the float still lies level with its deck up.
  const nose = new T.Vector3(0, -0.2, 1).normalize(),
    ahead = surfaceHitPose('pontoon', fuselage, new T.Vector3(0, 1.2, 1.2), nose, up);
  assert.ok(new T.Vector3(0, 0, 1).applyQuaternion(ahead.q).distanceTo(up) < 1e-9);
  assert.ok(Math.abs(new T.Vector3(0, 1, 0).applyQuaternion(ahead.q).y) < 1e-9);
  // A dive plane on a hull stands out by its root, chord along the hull; behind a wing it hangs by its hinge.
  const side = new T.Vector3(1, 0, 0),
    plane = surfaceHitPose(
      'elevator',
      fuselage,
      side.clone().multiplyScalar(r).add(fuselage.position),
      side,
      up
    );
  assert.ok(new T.Vector3(1, 0, 0).applyQuaternion(plane.q).distanceTo(side) < 1e-9);
  assert.ok(new T.Vector3(0, 1, 0).applyQuaternion(plane.q).distanceTo(new T.Vector3(0, 0, 1)) < 1e-9);
  const wing = {type: 'wing', position: new T.Vector3(), rotation: lying},
    hung = surfaceHitPose('aileron', wing, new T.Vector3(0.1, 0, -0.8), new T.Vector3(0, 0, -1), up);
  assert.ok(new T.Vector3(0, 1, 0).applyQuaternion(hung.q).distanceTo(new T.Vector3(0, 0, 1)) < 1e-9);
  assert.ok(Math.abs(hung.pos.z + 0.8 + 0.15) < 1e-9);
  // A fairing half on the top of a stage stands on its axis, facing the side hit; half a turn or a mirror
  // gives the half that closes the shell.
  const stage = {type: 'tank', position: new T.Vector3(0, 0, 0), rotation: new T.Quaternion()},
    half = surfaceHitPose('fairingHalfSmall', stage, new T.Vector3(0.4, 1, 0.1), up),
    out = new T.Vector3(0.4, 0, 0.1).normalize(),
    base = surfaceMountOf('fairingHalfSmall').point.clone().applyQuaternion(half.q).add(half.pos);
  assert.ok(base.distanceTo(new T.Vector3(0, 1, 0)) < 1e-9);
  assert.ok(new T.Vector3(1, 0, 0).applyQuaternion(half.q).distanceTo(out) < 1e-9);
  assert.ok(new T.Vector3(0, 1, 0).applyQuaternion(half.q).distanceTo(up) < 1e-9);
  const front = surfaceHitPose('fairingHalfSmall', stage, new T.Vector3(0.4, 1, 0), up),
    mirror = new T.Matrix4().makeScale(-1, 1, 1),
    mirrored = new T.Quaternion()
      .setFromRotationMatrix(
        new T.Matrix4().makeRotationFromQuaternion(front.q).premultiply(mirror).multiply(mirror)
      )
      .multiply(new T.Quaternion().setFromEuler(new T.Euler(...PARTS.fairingHalfSmall.mirrorRotation)));
  assert.ok(new T.Vector3(1, 0, 0).applyQuaternion(mirrored).distanceTo(new T.Vector3(-1, 0, 0)) < 1e-9);
  assert.ok(new T.Vector3(0, 1, 0).applyQuaternion(mirrored).distanceTo(up) < 1e-9);
});
test('staged fairing halves part sideways with a tipping spin and leave the payload alone', async () => {
  const {Flight} = await import('../dist/core.js'),
    {part} = await import('../dist/catalog.js'),
    probe = part('probe', [0, 1.2, 0]),
    tank = part('tank', [0, 0, 0], [0, 0, 0], probe.id),
    payload = part('tankSmall', [0, 1.9, 0], [0, 0, 0], probe.id),
    stage = {type: 'probe', position: new T.Vector3(0, 1.2, 0), rotation: new T.Quaternion()},
    halves = [1, -1].map(side => {
      const pose = surfaceHitPose(
          'fairingHalfSmall',
          stage,
          new T.Vector3(side * 0.4, 1.4, 0),
          new T.Vector3(0, 1, 0)
        ),
        e = new T.Euler().setFromQuaternion(pose.q);
      return {
        ...part('fairingHalfSmall', pose.pos.toArray(), [e.x, e.y, e.z], probe.id, 1),
        id: 'half' + side
      };
    }),
    f = new Flight([probe, tank, payload, ...halves], 'orbit');
  try {
    f.separateRoots(f.parts.filter(p => p.type === 'fairingHalfSmall'));
    assert.equal(f.detached.length, 2);
    const apart = () => f.detached.map(v => v.pos.clone().add(v.stats.com.clone().applyQuaternion(v.q)));
    for (let i = 0; i < 240; i++) f.step(1 / 120);
    const [a, b] = apart(),
      own = f.pos.clone().add(f.stats.com.clone().applyQuaternion(f.q)),
      axis = new T.Vector3(0, 1, 0).applyQuaternion(f.q),
      lateral = v => v.clone().sub(own).addScaledVector(axis, -v.clone().sub(own).dot(axis));
    // Two seconds on: each half has moved off to its own side, opposite the other.
    assert.ok(lateral(a).length() > 0.8 && lateral(b).length() > 0.8);
    assert.ok(lateral(a).normalize().dot(lateral(b).normalize()) < -0.9);
    assert.ok(f.detached.every(v => v.omega.length() > 0.1));
    assert.equal(f.failureEvents.length, 0);
    assert.equal(f.parts.length, 3);
  } finally {
    f.dispose();
  }
});
