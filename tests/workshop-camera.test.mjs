import test from 'node:test';
import assert from 'node:assert/strict';
import {Box3, Vector3} from 'three';
import {
  keepAboveFloor,
  keepInHall,
  viewDirection,
  TARGET_DEPTH,
  WALL_CLEARANCE,
  WORKSHOP_CAMERA_CLEARANCE
} from '../dist/workshop-camera.js';

test('a camera orbited under the hall floor is raised to the clearance', () => {
  const camera = new Vector3(4, -3, 2),
    target = new Vector3(0, 2, 0);
  assert.equal(keepAboveFloor(camera, target, 0.5), true);
  assert.equal(camera.y, 0.5 + WORKSHOP_CAMERA_CLEARANCE);
  assert.deepEqual([camera.x, camera.z, target.y], [4, 2, 2]);
});

test('a target panned far under the floor comes back up with the camera', () => {
  const camera = new Vector3(0, 1, 8),
    target = new Vector3(0, -2 - TARGET_DEPTH, 0);
  assert.equal(keepAboveFloor(camera, target, 0), true);
  assert.equal(target.y, -TARGET_DEPTH);
  assert.equal(camera.y, 3);
});

test('a camera above the floor is left alone', () => {
  const camera = new Vector3(10, 7, 12),
    target = new Vector3(0, 2, 0);
  assert.equal(keepAboveFloor(camera, target, 0), false);
  assert.deepEqual(camera.toArray(), [10, 7, 12]);
});

test('a camera outside a wall comes in along its own line of sight', () => {
  const hall = new Box3(new Vector3(-18, 0, -25), new Vector3(18, 19, 25)),
    target = new Vector3(0, 3, 0),
    camera = new Vector3(30, 9, 15),
    line = camera.clone().sub(target).normalize();
  assert.equal(keepInHall(camera, target, hall), true);
  assert.ok(Math.abs(camera.x - (18 - WALL_CLEARANCE)) < 1e-9);
  assert.ok(camera.clone().sub(target).normalize().distanceTo(line) < 1e-9);
  assert.deepEqual(target.toArray(), [0, 3, 0]);
  assert.equal(keepInHall(camera, target, hall), false, 'inside it is left alone');
});
test('a target panned through the wall comes back with the camera, both inside', () => {
  const hall = new Box3(new Vector3(-18, 0, -25), new Vector3(18, 19, 25)),
    target = new Vector3(40, 3, 0),
    camera = new Vector3(50, 40, 60);
  keepInHall(camera, target, hall);
  for (const p of [camera, target]) assert.ok(hall.containsPoint(p), p.toArray().join());
});
test('a named view asked for again shows the other side', () => {
  const side = viewDirection('side', new Vector3(1, 1, 1));
  assert.ok(side.x > 0.99);
  assert.ok(viewDirection('side', side).x < -0.99);
  assert.ok(viewDirection('front', viewDirection('front', side)).z < -0.99);
  assert.ok(viewDirection('top', side).y > 0.99);
});
