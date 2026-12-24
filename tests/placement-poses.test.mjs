import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {PARTS, SKIN_RATIO, nodes} from '../dist/catalog.js';
import {catalogContractErrors} from '../tools/catalog-contract.mjs';
import {
  symmetryPlacementPoses,
  nodePlacementRotation,
  surfacePlacementPose,
  surfaceMountOf,
  surfaceTarget,
  surfaceHitPose,
  skinRadius,
  mountsBySurface
} from '../dist/placement-poses.js';
import {placementSymmetryFrame} from '../dist/symmetry.js';
test('Placement transforms match saved symmetry frames for every radial count and both bays', () => {
  const p = new T.Vector3(3, 4, 5),
    q = new T.Quaternion().setFromEuler(new T.Euler(0.2, 0.4, 0.6));
  for (const bay of ['vab', 'sph'])
    for (const count of [1, 2, 3, 4, 6, 8]) {
      const poses = symmetryPlacementPoses(p, q, String(count), bay, 'engine');
      assert.equal(poses.length, count);
      for (let i = 0; i < count; i++) {
        const frame = new T.Matrix4().fromArray(placementSymmetryFrame(String(count), bay, i, count));
        assert.ok(poses[i].pos.distanceTo(p.clone().applyMatrix4(frame)) < 1e-8);
        const expected = new T.Quaternion().setFromRotationMatrix(frame).multiply(q);
        assert.ok(poses[i].q.angleTo(expected) < 1e-7);
      }
    }
  assert.deepEqual(p.toArray(), [3, 4, 5]);
});
test('Mirror placement preserves handedness, and rejects invalid counts without touching the source', () => {
  const p = new T.Vector3(3, 4, 5),
    q = new T.Quaternion().setFromEuler(new T.Euler(0.2, 0.4, 0.6)),
    original = q.clone(),
    r = new T.Matrix4().makeScale(-1, 1, 1);
  for (const type of ['engine', 'wing']) {
    const [a, b] = symmetryPlacementPoses(p, q, 'mirror', 'sph', type);
    assert.deepEqual(b.pos.toArray(), [-3, 4, 5]);
    const expected = new T.Matrix4().makeRotationFromQuaternion(q).premultiply(r).multiply(r);
    if (type === 'wing') expected.multiply(new T.Matrix4().makeRotationY(Math.PI));
    assert.ok(b.q.angleTo(new T.Quaternion().setFromRotationMatrix(expected)) < 1e-7);
    a.pos.x = 99;
    assert.equal(p.x, 3);
    assert.ok(q.equals(original));
  }
  assert.throws(() => symmetryPlacementPoses(p, q, '7', 'vab', 'engine'));
});

const wings = [
  'wing',
  'fin',
  'wingLarge',
  'transportWing',
  'transportWingRoot',
  'wingStraight',
  'lightWing',
  'wingMid',
  'wingDelta'
];
test('wings and fins lay their chord along the parent axis; on an upright cylinder nothing changed', () => {
  const point = new T.Vector3(2, 3, 4);
  for (const type of wings) {
    const d = PARTS[type];
    assert.ok(d.surfaceEmbed > 0 && d.surfaceEmbed < 0.02 * d.size[0], type);
    // Around an upright body the pose is the shortest turn it always was.
    for (const values of [
      [1, 0, 0],
      [-1, 0, 0],
      [0, 0, 1],
      [0, 0, -1],
      [0.6, 0, -0.8]
    ]) {
      const normal = new T.Vector3(...values).normalize(),
        oldQ = new T.Quaternion().setFromUnitVectors(new T.Vector3(1, 0, 0), normal),
        oldPos = point.clone().addScaledVector(normal, d.size[0] / 2 - d.surfaceEmbed);
      for (const parent of [undefined, {rotation: new T.Quaternion()}]) {
        const pose = surfacePlacementPose(type, point, normal, parent);
        assert.ok(pose.pos.distanceTo(oldPos) < 1e-9, type);
        assert.ok(pose.q.angleTo(oldQ) < 1e-7, type);
      }
      assert.ok(nodePlacementRotation(type, normal, new T.Quaternion()).angleTo(oldQ) < 1e-7, type);
    }
    // On a lying fuselage, a cone or an oblique hit the leading edge points to the parent's nose end.
    for (const rotation of [
      new T.Quaternion().setFromEuler(new T.Euler(Math.PI / 2, 0, 0)),
      new T.Quaternion().setFromEuler(new T.Euler(0.4, -0.8, 1.3))
    ])
      for (const values of [
        [1, 0, 0],
        [-1, 0, 0],
        [0.6, 0.3, 0.8],
        [1, 2, 3]
      ]) {
        const normal = new T.Vector3(...values).normalize().applyQuaternion(rotation),
          nose = new T.Vector3(0, 1, 0).applyQuaternion(rotation).projectOnPlane(normal).normalize();
        for (const q of [
          surfacePlacementPose(type, point, normal, {rotation}).q,
          nodePlacementRotation(type, normal, rotation)
        ]) {
          assert.ok(
            new T.Vector3(-1, 0, 0).applyQuaternion(q).distanceTo(normal.clone().negate()) < 1e-7,
            type
          );
          assert.ok(new T.Vector3(0, 1, 0).applyQuaternion(q).distanceTo(nose) < 1e-7, type);
        }
      }
  }
  assert.deepEqual(point.toArray(), [2, 3, 4]);
});
const parentRotations = [
  new T.Quaternion(),
  new T.Quaternion().setFromEuler(new T.Euler(Math.PI / 2, 0, 0)),
  new T.Quaternion().setFromEuler(new T.Euler(0.4, -0.8, 1.3))
];
test('every surface mount lands on the target, faces into it and lays its up along the parent axis', () => {
  const point = new T.Vector3(2, 3, 4);
  for (const type of Object.keys(PARTS)) {
    const mount = surfaceMountOf(type);
    assert.ok(Math.abs(mount.normal.length() - 1) < 1e-9, type);
    assert.ok(mount.up, type);
    for (const rotation of parentRotations)
      for (const values of [
        [1, 0, 0],
        [0, 0, -1],
        [0.6, 0, 0.8],
        [0.6, 0.3, 0.8],
        [0, 1, 0],
        [0, -1, 0],
        [1, 2, 3]
      ]) {
        const normal = new T.Vector3(...values).normalize().applyQuaternion(rotation),
          pose = surfacePlacementPose(type, point, normal, {rotation});
        assert.ok(Math.abs(pose.q.length() - 1) < 1e-9, type);
        if (!PARTS[type].surfaceMount && PARTS[type].stackDiameters && Math.abs(values[1]) === 1) {
          // On an end face a stack body stands in line: same axis, the facing end on the point.
          const axis = new T.Vector3(0, 1, 0).applyQuaternion(rotation),
            centre = point.clone().addScaledVector(normal, PARTS[type].size[1] / 2);
          assert.ok(new T.Vector3(0, 1, 0).applyQuaternion(pose.q).distanceTo(axis) < 1e-7, type);
          assert.ok(
            new T.Vector3(0, 0, 1)
              .applyQuaternion(pose.q)
              .distanceTo(new T.Vector3(0, 0, 1).applyQuaternion(rotation)) < 1e-7,
            type
          );
          assert.ok(pose.pos.distanceTo(centre) < 1e-9, type);
          continue;
        }
        assert.ok(mount.normal.clone().applyQuaternion(pose.q).dot(normal) < -1 + 1e-9, type);
        assert.ok(
          mount.point
            .clone()
            .applyQuaternion(pose.q)
            .add(pose.pos)
            .distanceTo(point.clone().addScaledVector(normal, -mount.embed)) < 1e-9,
          type
        );
        if (!mount.up) continue;
        // Up follows the parent's +Y across the surface; on its end faces the parent's +Z.
        const axis = new T.Vector3(0, Math.abs(values[1]) === 1 ? 0 : 1, Math.abs(values[1]) === 1 ? 1 : 0)
            .applyQuaternion(rotation)
            .projectOnPlane(normal)
            .normalize(),
          up = mount.up.clone().projectOnPlane(mount.normal).normalize().applyQuaternion(pose.q);
        assert.ok(up.distanceTo(axis) < 1e-7, type);
      }
  }
});
test('surface poses turn with the parent axis and mirror onto the other side', () => {
  const origin = new T.Vector3(0.3, -2, 1.1);
  for (const type of Object.keys(PARTS)) {
    const mount = surfaceMountOf(type);
    if (!mount.up) continue;
    for (const rotation of parentRotations) {
      const axis = new T.Vector3(0, 1, 0).applyQuaternion(rotation),
        parent = {rotation},
        local = new T.Vector3(0.6, 0.35, 0),
        normal = new T.Vector3(0.9, 0.2, 0).normalize().applyQuaternion(rotation),
        point = local.clone().applyQuaternion(rotation).add(origin),
        pose = surfacePlacementPose(type, point, normal, parent);
      // The same roll at every azimuth: placing at a turned point is the turned pose.
      for (const degrees of [37, 90, 120, 200.5, 315]) {
        const turn = new T.Quaternion().setFromAxisAngle(axis, (degrees * Math.PI) / 180),
          turned = surfacePlacementPose(
            type,
            point.clone().sub(origin).applyQuaternion(turn).add(origin),
            normal.clone().applyQuaternion(turn),
            parent
          );
        assert.ok(turned.q.angleTo(turn.clone().multiply(pose.q)) < 1e-7, type + ' ' + degrees);
        assert.ok(
          turned.pos.distanceTo(pose.pos.clone().sub(origin).applyQuaternion(turn).add(origin)) < 1e-9,
          type
        );
      }
    }
    // A mirrored copy keeps its mount on the mirrored target (an X-symmetric wheel uses its other hub).
    if (['wheel', 'roverWheel'].includes(type)) continue;
    const point = new T.Vector3(0.6, 1, 0.2),
      normal = new T.Vector3(0.9, 0.1, 0.3).normalize(),
      pose = surfacePlacementPose(type, point, normal),
      [, copy] = symmetryPlacementPoses(pose.pos, pose.q, 'mirror', 'vab', type),
      mirror = v => new T.Vector3(-v.x, v.y, v.z);
    assert.ok(mount.normal.clone().applyQuaternion(copy.q).dot(mirror(normal)) < -1 + 1e-9, type);
    assert.ok(
      mount.point
        .clone()
        .applyQuaternion(copy.q)
        .add(copy.pos)
        .distanceTo(mirror(point.clone().addScaledVector(normal, -mount.embed))) < 1e-9,
      type
    );
  }
});
test('round stack bodies attach on their analytic skin; other bodies keep the hit', () => {
  const rotation = new T.Quaternion().setFromEuler(new T.Euler(0.4, -0.8, 1.3)),
    position = new T.Vector3(3, -1, 2),
    world = v => v.clone().applyQuaternion(rotation).add(position),
    target = (type, point, normal) => {
      const t = surfaceTarget(
        {type, position, rotation},
        world(point),
        normal.clone().applyQuaternion(rotation)
      );
      return {
        point: t.point.sub(position).applyQuaternion(rotation.clone().invert()),
        normal: t.normal.applyQuaternion(rotation.clone().invert())
      };
    };
  // A hit on a raised stringer with a skewed facet normal still lands radially on the skin.
  for (const degrees of [0, 37, 93.75, 200, 311]) {
    const a = (degrees * Math.PI) / 180,
      radial = new T.Vector3(Math.cos(a), 0, Math.sin(a)),
      hit = target(
        'tank',
        radial.clone().multiplyScalar(0.62).setY(0.3),
        new T.Vector3(Math.cos(a + 0.06), 0.05, Math.sin(a + 0.06)).normalize()
      );
    assert.ok(hit.normal.distanceTo(radial) < 1e-9);
    assert.ok(
      hit.point.distanceTo(
        radial
          .clone()
          .multiplyScalar(SKIN_RATIO * 0.625)
          .setY(0.3)
      ) < 1e-9
    );
  }
  assert.equal(skinRadius('tank', 0), SKIN_RATIO * 0.625);
  assert.equal(skinRadius('engine', 0), null);
  // A cone: the skin radius follows the height and the normal leans with the slope.
  const cone = target('adapterSmall', new T.Vector3(0.5, 0.1, 0), new T.Vector3(1, 0, 0));
  assert.ok(Math.abs(cone.point.x - skinRadius('adapterSmall', 0.1)) < 1e-9 && Math.abs(cone.point.z) < 1e-9);
  assert.ok(Math.abs(skinRadius('adapterSmall', 0.3) - SKIN_RATIO * 0.3125) < 1e-12);
  assert.ok(Math.abs(skinRadius('adapterSmall', -0.3) - SKIN_RATIO * 0.625) < 1e-12);
  const slope = new T.Vector3(0.6, SKIN_RATIO * 0.3125, 0).normalize();
  assert.ok(cone.normal.distanceTo(slope) < 1e-9);
  // End faces are exactly axial, on the mating plane.
  const cap = target('tank', new T.Vector3(0.2, 0.97, 0.1), new T.Vector3(0.05, 1, 0).normalize());
  assert.ok(cap.normal.distanceTo(new T.Vector3(0, 1, 0)) < 1e-9);
  assert.ok(cap.point.distanceTo(new T.Vector3(0.2, 1, 0.1)) < 1e-9);
  // A declared body of revolution keeps its hit and slope but takes the azimuth from the point.
  const pod = target('capsule', new T.Vector3(0.3, 0.1, 0.4), new T.Vector3(1, 0.5, 0).normalize());
  assert.ok(pod.point.distanceTo(new T.Vector3(0.3, 0.1, 0.4)) < 1e-9);
  assert.ok(pod.normal.distanceTo(new T.Vector3(1.2, 1, 1.6).normalize()) < 1e-9);
  // A frame keeps everything.
  const n = new T.Vector3(1, 2, 3).normalize(),
    box = target('truss', new T.Vector3(0.5, 0.1, 0.2), n);
  assert.ok(box.point.distanceTo(new T.Vector3(0.5, 0.1, 0.2)) < 1e-9 && box.normal.distanceTo(n) < 1e-9);
});
test('side nodes of round stack bodies sit on the skin and take surface mounts', () => {
  assert.deepEqual(nodes('tank')[2], [SKIN_RATIO * 0.625, 0, 0, 1, 0, 0]);
  assert.deepEqual(nodes('tank')[5], [0, 0, -SKIN_RATIO * 0.625, 0, 0, -1]);
  assert.ok(Math.abs(nodes('adapterSmall')[3][0] + SKIN_RATIO * 0.46875) < 1e-12);
  assert.deepEqual(nodes('tank')[0], [0, 1, 0, 0, 1, 0]);
  assert.deepEqual(nodes('truss')[2], [0.5, 0, 0, 1, 0, 0]);
  assert.deepEqual(nodes('engine')[2], [0.625, 0, 0, 1, 0, 0]);
  for (const type of ['tank', 'engine', 'rcs', 'landingLeg', 'battery', 'solar', 'wheel', 'decoupler'])
    assert.equal(mountsBySurface(type), true, type);
  for (const type of ['wing', 'fin', 'truss', 'capsule', 'probe', 'wingLarge'])
    assert.equal(mountsBySurface(type), false, type);
  // A radial tank lies alongside: its axis along the parent's, its flange on the parent's skin.
  const parent = {type: 'tank', position: new T.Vector3(), rotation: new T.Quaternion()},
    [x, y, z, nx, ny, nz] = nodes('tank')[2],
    pose = surfaceHitPose('tank', parent, new T.Vector3(x, y, z), new T.Vector3(nx, ny, nz));
  assert.ok(new T.Vector3(0, 1, 0).applyQuaternion(pose.q).distanceTo(new T.Vector3(0, 1, 0)) < 1e-9);
  assert.ok(pose.pos.distanceTo(new T.Vector3(SKIN_RATIO * 0.625 + 0.625, 0, 0)) < 1e-9);
  // A landing leg stands alongside on its saddle, foot toward the engine end.
  const leg = surfaceHitPose('landingLeg', parent, new T.Vector3(x, y, z), new T.Vector3(nx, ny, nz));
  assert.ok(new T.Vector3(0, -1, 0).applyQuaternion(leg.q).distanceTo(new T.Vector3(0, -1, 0)) < 1e-9);
  assert.ok(leg.pos.distanceTo(new T.Vector3(SKIN_RATIO * 0.625 + 0.325, -0.4, 0)) < 1e-9);
  // A ring lying in the skin is a radial seat: a tank on its outer face lies alongside the first tank.
  const ring = surfaceHitPose('decouplerSmall', parent, new T.Vector3(x, y, z), new T.Vector3(nx, ny, nz)),
    seat = {type: 'decouplerSmall', position: ring.pos, rotation: ring.q},
    face = new T.Vector3(0, 0.08, 0).applyQuaternion(ring.q).add(ring.pos),
    booster = surfaceHitPose('tank', seat, face, new T.Vector3(nx, ny, nz));
  assert.ok(new T.Vector3(0, 1, 0).applyQuaternion(booster.q).distanceTo(new T.Vector3(0, 1, 0)) < 1e-9);
  assert.ok(booster.pos.distanceTo(new T.Vector3(face.x + 0.625, 0, 0)) < 1e-9);
  // On the tank's lower end an engine hangs in line wherever the hit is: a cluster.
  const engine = surfaceHitPose(
    'engineSeaSmall',
    parent,
    new T.Vector3(0.3, -1, 0.1),
    new T.Vector3(0, -1, 0)
  );
  assert.ok(engine.q.angleTo(new T.Quaternion()) < 1e-9);
  assert.ok(engine.pos.distanceTo(new T.Vector3(0.3, -1.4, 0.1)) < 1e-9);
});

test('off-center surface anchors work without a wing flag and invalid mounts are rejected', () => {
  const previous = PARTS.truss.surfaceMount;
  try {
    PARTS.truss.surfaceMount = [0.2, 0.3, -0.4, 0, 0, -1];
    const point = new T.Vector3(3, 4, 5),
      normal = new T.Vector3(1, 2, 3).normalize();
    const pose = surfacePlacementPose('truss', point, normal);
    assert.ok(new T.Vector3(0.2, 0.3, -0.4).applyQuaternion(pose.q).add(pose.pos).distanceTo(point) < 1e-9);
    assert.ok(new T.Vector3(0, 0, -1).applyQuaternion(pose.q).dot(normal) < -1 + 1e-9);
    for (const surfaceMount of [
      [0, 0, 0, 0, 0, 0],
      [0, 0, 0, 0, 2, 0],
      [0, NaN, 0, 0, 1, 0],
      [0, 0, 0]
    ])
      assert.ok(
        catalogContractErrors({bad: {...PARTS.truss, surfaceMount}}).some(e => e.includes('surfaceMount'))
      );
    for (const change of [
      {surfaceUp: [0, 0, 0]},
      {surfaceUp: [0, 0, 3]},
      {surfaceUp: [0, 1]},
      {surfaceEmbed: -0.1},
      {surfaceEmbed: NaN},
      {surfaceRound: 1}
    ])
      assert.ok(
        catalogContractErrors({bad: {...PARTS.truss, ...change}}).some(e => e.includes('surface')),
        JSON.stringify(change)
      );
  } finally {
    if (previous === undefined) delete PARTS.truss.surfaceMount;
    else PARTS.truss.surfaceMount = previous;
  }
});
