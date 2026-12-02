import test from 'node:test';
import assert from 'node:assert/strict';
import {Vector3} from 'three';
import {keepAboveFloor, WORKSHOP_CAMERA_CLEARANCE} from '../dist/workshop-camera.js';

test('a camera orbited under the hall floor is raised to the clearance', () => {
  const camera = new Vector3(4, -3, 2),
    target = new Vector3(0, 2, 0);
  assert.equal(keepAboveFloor(camera, target, 0.5), true);
  assert.equal(camera.y, 0.5 + WORKSHOP_CAMERA_CLEARANCE);
  assert.deepEqual([camera.x, camera.z, target.y], [4, 2, 2]);
});

test('a target panned under the floor comes back up with the camera', () => {
  const camera = new Vector3(0, 1, 8),
    target = new Vector3(0, -2, 0);
  assert.equal(keepAboveFloor(camera, target, 0), true);
  assert.equal(target.y, 0);
  assert.equal(camera.y, 3);
});

test('a camera above the floor is left alone', () => {
  const camera = new Vector3(10, 7, 12),
    target = new Vector3(0, 2, 0);
  assert.equal(keepAboveFloor(camera, target, 0), false);
  assert.deepEqual(camera.toArray(), [10, 7, 12]);
});
