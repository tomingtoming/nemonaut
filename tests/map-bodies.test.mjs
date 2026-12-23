import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {mapViewVector} from '../dist/map-bodies.js';
import {projectTrackingPoint} from '../dist/tracking-orbits.js';
import {SUN_DIRECTION} from '../dist/power.js';
import {MAP_KEYS} from '../dist/camera-up.js';
import {MOON, bodyState} from '../dist/celestial.js';
import {center} from '../dist/planet.js';

// North by the right-hand rule of the way the globe turns and the Moon goes round.
const moon = bodyState(MOON, 0),
  MOON_AXIS = moon.position.clone().sub(center).cross(moon.velocity).normalize().toArray();

test('Surface camera matches orbit projection including poles and reversed views', () => {
  for (const yaw of [0, 0.4, 1.15, Math.PI, 5.8])
    for (const pitch of [-Math.PI / 2, -1.5, -0.4, 0, 0.8, 1.5, Math.PI / 2]) {
      const camera = new T.PerspectiveCamera();
      camera.position.copy(mapViewVector(0, 0, 1, yaw, pitch));
      camera.up.copy(mapViewVector(0, 1, 0, yaw, pitch));
      camera.lookAt(0, 0, 0);
      camera.updateMatrixWorld();
      for (const point of [
        [1, 0, 0],
        [0, 1, 0],
        [0, 0, 1],
        [0.2, -0.6, 0.7]
      ]) {
        const screen = projectTrackingPoint(point, yaw, pitch),
          back = mapViewVector(...screen, yaw, pitch);
        assert.ok(back.distanceTo(new T.Vector3(...point)) < 1e-12);
        const view = new T.Vector3(...point).transformDirection(camera.matrixWorldInverse);
        const expected = new T.Vector3(...screen).normalize();
        assert.ok(view.distanceTo(expected) < 1e-12);
        const light = projectTrackingPoint(SUN_DIRECTION.toArray(), yaw, pitch);
        assert.ok(
          Math.abs(
            new T.Vector3(...screen).dot(new T.Vector3(...light)) - new T.Vector3(...point).dot(SUN_DIRECTION)
          ) < 1e-12
        );
      }
    }
});

test('North is up on the map: from the top the north pole faces the viewer, from below the south pole', () => {
  const north = MOON_AXIS,
    limit = MAP_KEYS.pitchLimit;
  for (const yaw of [0, 0.5, 2, -3]) {
    const near = (p, q) =>
      assert.ok(
        p.every((v, i) => Math.abs(v - q[i]) < 1e-12),
        p.join() + ' ' + q.join()
      );
    near(projectTrackingPoint(north, yaw, limit), [0, 0, 1]);
    near(projectTrackingPoint(north, yaw, -limit), [0, 0, -1]);
    near(projectTrackingPoint(north, yaw, 0), [0, 1, 0]);
    // From anywhere between, the pole stays on the vertical middle line.
    for (const pitch of [-1, -0.3, 0.4, 1.2]) {
      const [x, y] = projectTrackingPoint(north, yaw, pitch);
      assert.ok(Math.abs(x) < 1e-12 && y > 0);
    }
  }
});
