import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {Flight, validateCraft} from '../dist/core.js';
import {PARTS, part} from '../dist/catalog.js';
import {surfaceHitPose, symmetryPlacementPoses} from '../dist/placement-poses.js';
import {bodyUp} from '../dist/celestial.js';

const box = (length, w, h, n, use = 'empty') => ({
    kind: 'body',
    length,
    front: {w, h, n},
    rear: {w, h, n},
    use
  }),
  UP = new T.Vector3(0, 1, 0);
function put(type, parent, point, normal, vertical) {
  const rotation = new T.Quaternion().setFromEuler(new T.Euler(...parent.r));
  return surfaceHitPose(
    {type, shape: undefined},
    {type: parent.type, shape: parent.shape, position: new T.Vector3(...parent.p), rotation},
    point,
    normal,
    vertical
  );
}
const placed = (type, pose, parent) => {
  const e = new T.Euler().setFromQuaternion(pose.q);
  return part(type, pose.pos.toArray(), [e.x, e.y, e.z], parent.id);
};
/** A rover body with three wheels a side, the port ones as the workshop's mirror makes them. */
function rover() {
  const probe = {...part('probe', [0, 1.45, 0]), parent: null},
    body = {
      ...part('shapedBody', [0, 1, 0], [Math.PI / 2, Math.PI, 0], probe.id),
      shape: box(2.8, 1.5, 0.45, 6)
    },
    parts = [probe, body];
  for (const z of [1.05, 0, -1.05]) {
    const pose = put('roverWheel', body, new T.Vector3(0.75, 1, z), new T.Vector3(1, 0, 0), UP);
    for (const copy of symmetryPlacementPoses(pose.pos, pose.q, 'mirror', 'sph', {
      type: 'roverWheel',
      shape: undefined
    })) {
      const wheel = placed('roverWheel', copy, body);
      // Steered by the front pair, as a player sets the others in their part windows.
      if (z <= 0) wheel.steeringEnabled = false;
      parts.push(wheel);
    }
  }
  return parts;
}

test('a rover wheel stands off either side of its body and always looks forward', () => {
  const body = {
      ...part('shapedBody', [0, 1, 0], [Math.PI / 2, Math.PI, 0]),
      shape: box(2.8, 1.5, 0.45, 6)
    },
    {out, up} = PARTS.roverWheel.arm;
  for (const side of [1, -1]) {
    const pose = put('roverWheel', body, new T.Vector3(side * 0.75, 1, 0.5), new T.Vector3(side, 0, 0), UP);
    assert.ok(Math.abs(pose.pos.x - side * (0.75 + out)) < 0.02, `${pose.pos.x}`);
    assert.ok(Math.abs(pose.pos.y - (1 - up)) < 0.02);
    assert.ok(new T.Vector3(1, 0, 0).applyQuaternion(pose.q).x > 0.999, 'not turned about');
  }
});
test('six wheels carry a rover, drive it straight on and turn it', () => {
  const parts = rover();
  validateCraft({version: 1, parts});
  const f = new Flight(parts, 'land');
  try {
    for (let i = 0; i < 360; i++) f.step(1 / 120);
    assert.equal(f.crashed, false);
    assert.equal(f.telemetry.contacts, 6);
    const start = f.pos.clone(),
      ahead = new T.Vector3(0, 0, 1).applyQuaternion(f.q);
    f.brake = false;
    for (let i = 0; i < 480; i++) f.step(1 / 120, {drive: 1});
    const way = f.pos.clone().sub(start);
    way.addScaledVector(bodyUp(f.pos, f.universalTime), -way.dot(bodyUp(f.pos, f.universalTime)));
    // The planet turns under a rover that stands in the inertial frame: speed over ground tells the drive.
    assert.ok(f.telemetry.surfaceSpeed > 2, `${f.telemetry.surfaceSpeed} m/s`);
    const now = new T.Vector3(0, 0, 1).applyQuaternion(f.q);
    assert.ok(now.dot(ahead) > 0.99, 'straight on');
    for (let i = 0; i < 240; i++) f.step(1 / 120, {drive: 0.5, yaw: 1});
    assert.ok(new T.Vector3(0, 0, 1).applyQuaternion(f.q).dot(now) < 0.98, 'it turns');
    assert.equal(f.crashed, false);
  } finally {
    f.dispose();
  }
});
for (const [type, width, height, y] of [
  ['landerLeg', 4.2, 2.4, 3.2],
  ['landerLegSmall', 1.25, 1.6, 1.9]
])
  test(`${type}: four of them stand a lander on its feet, its own bolts on the skin`, () => {
    const core = part('probe', [0, y + height / 2 + 0.2, 0]),
      body = {
        ...part('shapedBody', [0, y, 0], [0, 0, 0], core.id),
        shape: box(height, width, width, 2, 'tank')
      },
      parts = [core, body],
      pose = put(type, body, new T.Vector3(0, y - 0.1, width / 2), new T.Vector3(0, 0, 1));
    for (const copy of symmetryPlacementPoses(pose.pos, pose.q, '4', 'vab', {type, shape: undefined}))
      parts.push(placed(type, copy, body));
    // The foot reaches out by most of the leg's own depth, below the body.
    assert.ok(Math.hypot(...[parts[2].p[0], parts[2].p[2]]) > width / 2 + 0.4 * PARTS[type].size[2]);
    assert.ok(parts[2].p[1] - PARTS[type].size[1] / 2 < y - height / 2 - 0.2);
    validateCraft({version: 1, parts});
    const f = new Flight(parts, 'land');
    try {
      for (let i = 0; i < 600; i++) f.step(1 / 120);
      assert.equal(f.crashed, false);
      const up = new T.Vector3(0, 1, 0).applyQuaternion(f.q);
      assert.ok(up.dot(bodyUp(f.pos, f.universalTime)) > 0.999, 'upright');
    } finally {
      f.dispose();
    }
  });
