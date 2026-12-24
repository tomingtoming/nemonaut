import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {fitActuators, setGimbal} from '../dist/actuators.js';

test('a gimballed engine carries its actuators: both halves stay on their pins and in one line', () => {
  const model = new T.Group(),
    pivot = new T.Group(),
    nozzle = new T.Group(),
    body = new T.Group(),
    rod = new T.Group();
  body.name = 'Actuator0Body';
  rod.name = 'Actuator0Rod';
  pivot.position.set(0, 0.21, 0);
  body.position.set(0.47, 0.52, 0);
  rod.position.set(0.25, -0.03, 0);
  // The lug on the nozzle that carries the rod's pin.
  const lug = new T.Object3D();
  lug.position.copy(rod.position).sub(pivot.position);
  nozzle.add(lug);
  pivot.add(nozzle);
  model.add(pivot, body, rod);
  const rest = rod.position.clone().sub(body.position).normalize();
  fitActuators(pivot, model);
  for (const [x, z] of [
    [0.1, 0],
    [0, -0.1],
    [0.07, 0.05],
    [0, 0]
  ]) {
    setGimbal(pivot, x, z);
    model.updateMatrixWorld(true);
    const pin = lug.getWorldPosition(new T.Vector3());
    assert.ok(pin.distanceTo(rod.position) < 1e-9, 'the rod stays on its lug');
    const line = rod.position.clone().sub(body.position).normalize();
    for (const half of [body, rod])
      assert.ok(
        rest.clone().applyQuaternion(half.quaternion).distanceTo(line) < 1e-9,
        'aimed at the other pin'
      );
  }
  assert.ok(body.quaternion.angleTo(new T.Quaternion()) < 1e-6, 'back at rest');
});
