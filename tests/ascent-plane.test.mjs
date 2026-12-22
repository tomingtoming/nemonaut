import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {ascentPlane, joinedPlane, orbitInclination} from '../dist/ascent-plane.js';
test('target plane passes through launch position and has requested inclination across meridians', () => {
  for (const longitude of [0, Math.PI / 2, Math.PI, Math.PI * 1.5])
    for (const inclination of [0, 30, 90, 150, 180]) {
      const up = new T.Vector3(0, Math.cos(longitude), Math.sin(longitude)),
        n = ascentPlane(up, inclination),
        t = n.clone().cross(up);
      assert.ok(Math.abs(n.dot(up)) < 1e-12);
      assert.ok(Math.abs(n.length() - 1) < 1e-12);
      assert.ok(Math.abs(orbitInclination(up, t) - inclination) < 1e-6);
    }
});
test('off-equator launch rejects unreachable plane and retains requested reachable inclination', () => {
  const up = new T.Vector3(0.5, Math.sqrt(0.75), 0);
  assert.throws(() => ascentPlane(up, 0), /緯度/);
  const n = ascentPlane(up, 45);
  assert.ok(Math.abs(n.dot(up)) < 1e-12);
  assert.ok(Math.abs(orbitInclination(up, n.clone().cross(up)) - 45) < 1e-6);
  for (const i of [NaN, -1, 181]) assert.throws(() => ascentPlane(up, i));
  assert.equal(orbitInclination(up, up), null);
});

test('a vessel in flight joins the plane its velocity is nearer to, or the nearest one when none passes', () => {
  const latitude = 0.2,
    up = new T.Vector3(Math.sin(latitude), 0, Math.cos(latitude)),
    east = new T.Vector3(1, 0, 0).cross(up).normalize(),
    north = up.clone().cross(east);
  for (const side of [1, -1]) {
    const v = east.clone().addScaledVector(north, side),
      n = joinedPlane(up, v, 45);
    assert.ok(Math.abs(n.dot(up)) < 1e-12);
    assert.ok(n.clone().cross(up).dot(north) * side > 0, 'north- or southward as the vessel flies');
  }
  for (const inclination of [0, 5, 175, 180]) {
    const n = joinedPlane(up, east, inclination),
      tilt = (Math.min(inclination, 180 - inclination) * Math.PI) / 180;
    assert.ok(Math.abs((Math.acos(n.x) * 180) / Math.PI - inclination) < 1e-6);
    assert.ok(Math.abs(Math.abs(Math.asin(n.dot(up))) - (latitude - tilt)) < 1e-9, 'as near as it can be');
  }
});
