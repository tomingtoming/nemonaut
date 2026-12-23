import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {projectDeliverySite, projectGround} from '../dist/site-marker.js';
import {deliverySitePosition} from '../dist/delivery-sites.js';
import {PRIMARY, bodyState} from '../dist/celestial.js';
function cameraAt(position, target) {
  const c = new T.PerspectiveCamera(60, 16 / 9, 0.1, 1e9);
  c.position.copy(position);
  c.lookAt(target);
  c.updateMatrixWorld(true);
  return c;
}
test('Site marker follows rotating world coordinates and hides behind the camera or planet', () => {
  for (const time of [0, 10000, 50000]) {
    const ground = deliverySitePosition(time),
      center = bodyState(PRIMARY, time).position,
      up = ground.clone().sub(center).normalize(),
      point = ground.clone().addScaledVector(up, 3);
    const c = cameraAt(ground.clone().addScaledVector(up, 40), point);
    const marker = projectDeliverySite(c, time, 1280, 720);
    assert.ok(marker);
    assert.ok(Math.abs(marker.x - 640) < 0.01 && Math.abs(marker.y - 360) < 0.01);
    c.lookAt(c.position.clone().add(up));
    c.updateMatrixWorld(true);
    assert.equal(projectDeliverySite(c, time, 1280, 720), null);
    const opposite = cameraAt(center.clone().addScaledVector(up, -PRIMARY.radius - 100), point);
    assert.equal(projectDeliverySite(opposite, time, 1280, 720), null);
  }
});
test('a place behind the camera has no marker with the reversed depth of the game either', () => {
  // The projection of a WebGL reversed depth buffer: near 1, far 0, and behind the camera just below 0.
  const ground = deliverySitePosition(0),
    up = ground.clone().sub(bodyState(PRIMARY, 0).position).normalize(),
    side = new T.Vector3(1, 0, 0).cross(up).normalize(),
    from = ground.clone().addScaledVector(up, 400).addScaledVector(side, -5000),
    c = cameraAt(from, ground);
  const reverse = () => {
    c.projectionMatrix.elements[10] = c.near / (c.far - c.near);
    c.projectionMatrix.elements[14] = (c.far * c.near) / (c.far - c.near);
  };
  reverse();
  assert.ok(projectGround(c, 0, 1280, 720, ground));
  c.lookAt(from.clone().addScaledVector(side, -100).addScaledVector(up, -5));
  c.updateMatrixWorld(true);
  assert.equal(projectGround(c, 0, 1280, 720, ground), null);
});
test('Off-screen and zero-sized views do not place a misleading marker', () => {
  const point = deliverySitePosition(0),
    c = cameraAt(point.clone().add(new T.Vector3(0, 40, 0)), point.clone().add(new T.Vector3(1000, 0, 0)));
  assert.equal(projectDeliverySite(c, 0, 1280, 720), null);
  assert.equal(projectDeliverySite(c, 0, 0, 720), null);
});
