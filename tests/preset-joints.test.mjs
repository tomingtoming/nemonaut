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
    const [top, bottom] = PARTS[type].stackDiameters;
    normal = new T.Vector3(point.x, 0, point.z).normalize();
    if (top !== bottom) normal.multiplyScalar(Math.hypot(into.x, into.z)).setY(-into.y);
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
 * 'open' with the measured gap in millimetres (negative: buried). A shape that is the same from both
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
  return {kind: 'open', gap: Number.isFinite(best.gap) ? Math.round(best.gap * 1000) : null};
}
function openJoints(kind) {
  const parts = preset(kind),
    open = {};
  for (const p of parts) {
    if (!p.parent) continue;
    const j = joint(parts, p);
    if (j.kind !== 'open') continue;
    const parent = parts.find(q => q.id === p.parent),
      key = `${p.type} on ${parent.type}`;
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
  asparagus: {},
  // The fin roots reach 15 cm below the tank's lower end, beside the engine.
  rocket: {'fin on tank': 4},
  // Engine clusters wider than the tank above them wait for a thrust plate.
  launcher: {'engine on tank': 4},
  returner: {'engine on tank': 4},
  reentry: {},
  'lunar-return': {},
  // The stage ring below a pair of engines hangs from the tank above them.
  'lunar-expedition': {'engine on tank': 8, 'decoupler on tank': 1},
  // The panels are moved out beyond the side tanks.
  // Leg frames overlap the tank; the legs stand under the frames' outer edge. Four side tanks of the
  // first stage touch the tanks beside them but hang from the lowest tank of the stack.
  'lunar-surface-expedition': {
    'solar on tank': 2,
    'tank on tank': 4,
    'engine on tank': 18,
    'decoupler on tank': 1,
    'truss on tank': 4,
    'landingLeg on truss': 4
  },
  recovery: {},
  // RCS blocks sit at lever-arm stations off the ends of their bodies, on their X faces (the foot is -Y).
  rcs: {'rcs on truss': 4},
  orbiter: {},
  lander: {'truss on tank': 4, 'landingLeg on truss': 4},
  twin: {},
  rendezvous: {'rcs on probe': 8},
  'orbital-tug': {'rcs on tank': 4},
  'tug-launcher': {'rcs on tank': 4, 'engine on tank': 4},
  docking: {'rcs on probe': 8},
  // Aircraft: pinned by tests/golden/aero-integration.json. Wing roots stand 28 mm off the skin, the tail
  // passes through the jet (it waits for the tail cone), gear hangs from drawn struts.
  plane: {
    'wing on tank': 2,
    'aileron on wing': 2,
    'stabilizer on tank': 3,
    'nosegear on cockpit': 1,
    'maingear on tank': 2
  },
  'plane-large': {
    'jetLarge on fuselageLarge': 2,
    'wingLarge on fuselageLarge': 2,
    'aileronLarge on wingLarge': 2,
    'stabilizerLarge on fuselageLarge': 3,
    'nosegearLarge on cockpitLarge': 1,
    'maingearLarge on fuselageLarge': 2
  },
  // The high wing's roots end 1.1 m outside the fuselage at that height (it waits for a centre section).
  transport: {
    'transportWingRoot on transportFuselage': 2,
    'enginePylon on transportWingRoot': 4,
    'transportJet on enginePylon': 6,
    'enginePylon on transportWing': 2,
    'aileronLarge on transportWingRoot': 2,
    'aileronLarge on transportWing': 4,
    'transportStabilizer on transportFuselage': 2,
    'transportStabilizer on transportStabilizer': 2,
    'rudderLarge on transportStabilizer': 2,
    'maingearLarge on transportFuselage': 28,
    'nosegearLarge on transportFuselage': 4
  },
  'transport-cargo': {
    'transportWingRoot on cargoBay': 2,
    'enginePylon on transportWingRoot': 4,
    'transportJet on enginePylon': 6,
    'enginePylon on transportWing': 2,
    'aileronLarge on transportWingRoot': 2,
    'aileronLarge on transportWing': 4,
    'transportStabilizer on transportFuselage': 2,
    'transportStabilizer on transportStabilizer': 2,
    'rudderLarge on transportStabilizer': 2,
    'maingearLarge on cargoBay': 28,
    'nosegearLarge on transportFuselage': 4,
    'solar on probe': 2
  },
  'cargo-lab': {'solar on probe': 2},
  // Wheels stand off the frame on drawn struts.
  courier: {'truss on decoupler': 1, 'wheel on truss': 4},
  // The panel lies flat on top of the core.
  rover: {'solar on probe': 1},
  // Boats and submarines are laid out by buoyancy and trim, not by joints.
  boat: {'truss on cockpit': 1, 'pontoon on truss': 2, 'propeller on truss': 1, 'rudder on truss': 1},
  'boat-large': {
    'marineFrame on marineCabin': 1,
    'hullLarge on marineFrame': 2,
    'propellerLarge on marineFrame': 1
  },
  sub: {
    'truss on cockpit': 1,
    'propeller on truss': 1,
    'ballast on truss': 2,
    'rudder on truss': 1,
    'elevator on cockpit': 2,
    'elevator on truss': 2
  },
  'sub-large': {
    'marineFrame on marineCabin': 1,
    'propellerLarge on marineFrame': 1,
    'ballastLarge on marineFrame': 2
  }
};
test('example craft joints are node joints or touching surface mounts, but for the listed open ones', () => {
  const report = {};
  for (const kind of KINDS) report[kind] = openJoints(kind);
  if (process.env.PRESET_JOINTS) console.log(JSON.stringify(report, null, 1));
  assert.deepEqual(Object.keys(OPEN).sort(), [...KINDS].sort());
  for (const kind of KINDS) assert.deepEqual(report[kind], OPEN[kind], kind);
});
test('asparagus boosters lie alongside the core where radial attachment puts them', () => {
  const parts = preset('asparagus'),
    core = parts.filter(p => p.type === 'tank' && p.p[0] === 0).at(-1),
    rings = parts.filter(p => p.type === 'decouplerSmall');
  assert.equal(rings.length, 2);
  for (const ring of rings) {
    assert.equal(ring.parent, core.id);
    assert.equal(ring.fuelCrossfeed, true);
    const booster = parts.find(p => p.parent === ring.id),
      side = Math.sign(ring.p[0]),
      parent = {type: 'tank', position: new T.Vector3(...core.p), rotation: quaternion(core)},
      expected = surfaceHitPose('tank', parent, new T.Vector3(side, core.p[1], 0), new T.Vector3(side, 0, 0));
    assert.equal(booster.type, 'tank');
    assert.ok(expected.pos.distanceTo(new T.Vector3(...booster.p)) < 1e-9);
    assert.ok(expected.q.angleTo(quaternion(booster)) < 1e-9);
    // Axis parallel to the core, flange on the core's skin, the ring buried equally in both skins.
    assert.ok(
      new T.Vector3(0, 1, 0).applyQuaternion(quaternion(booster)).distanceTo(new T.Vector3(0, 1, 0)) < 1e-9
    );
    assert.ok(Math.abs(Math.abs(booster.p[0]) - (skinRadius('tank', 0) + 0.625)) < 1e-9);
    const inner = skinRadius('tank', 0),
      outer = Math.abs(booster.p[0]) - skinRadius('tank', 0);
    assert.ok(Math.abs(Math.abs(ring.p[0]) - (inner + outer) / 2) < 1e-3);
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
