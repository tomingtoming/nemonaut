import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {Flight} from '../dist/core.js';
import {preset} from '../dist/catalog.js';
import {PRIMARY, bodyUp} from '../dist/celestial.js';
import {compassFrame} from '../dist/navigation.js';
import {fixedToInertial, launchSiteOrientation} from '../dist/surface-frame.js';
import {obstacleText, runwayObstacle, runwaySight, turnText} from '../dist/runway-sight.js';
import {runwayThreshold} from '../dist/runway-navigation.js';
/** The craft `f` over the point (x across, z along the runway; m) with the nose on the compass heading. */
function put(f, x, z, height, heading, pitch = 0) {
  const at = fixedToInertial(
      new T.Vector3(x, PRIMARY.radius, z)
        .normalize()
        .multiplyScalar(PRIMARY.radius + height)
        .applyQuaternion(launchSiteOrientation('runway')),
      f.universalTime
    ),
    {north, east} = compassFrame(at, f.universalTime),
    up = bodyUp(at, f.universalTime),
    a = (heading * Math.PI) / 180,
    ahead = north.clone().multiplyScalar(Math.cos(a)).addScaledVector(east, Math.sin(a));
  f.q
    .setFromRotationMatrix(new T.Matrix4().makeBasis(up.clone().cross(ahead).normalize(), up, ahead))
    .multiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(1, 0, 0), (-pitch * Math.PI) / 180));
  f.pos.copy(at).sub(f.stats.com.clone().applyQuaternion(f.q));
  return {at, up};
}
test('the sign to the runway says the side on which the picture shows it, whatever the bank', () => {
  const f = new Flight(preset('plane'), 'runway', 161700);
  try {
    for (const [x, z] of [
      [-2964, -150],
      [4000, 900],
      [0, -9000],
      [-7000, 12000]
    ])
      for (const end of ['09', '27'])
        for (let heading = 0; heading < 360; heading += 30) {
          const {at, up} = put(f, x, z, 800, heading, 4),
            sight = runwaySight(f, end);
          // A camera behind the pilot's eyes, upright: what stands right in its picture is on the right.
          const camera = new T.PerspectiveCamera(60, 1, 0.1, 1e7);
          camera.up.copy(up);
          camera.position.copy(at);
          const ahead = new T.Vector3(0, 0, 1).applyQuaternion(f.q).projectOnPlane(up);
          camera.lookAt(at.clone().add(ahead));
          camera.updateMatrixWorld(true);
          const seen = runwayThreshold(end, f.universalTime).applyMatrix4(camera.matrixWorldInverse),
            expected = (Math.atan2(seen.x, -seen.z) * 180) / Math.PI;
          assert.ok(
            Math.abs(((sight.turn - expected + 540) % 360) - 180) < 0.5,
            `${x} ${z} ${end} ${heading}: ${sight.turn} against ${expected}`
          );
          const level = sight.turn;
          f.q.multiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 0, 1), 0.6));
          f.pos.copy(at).sub(f.stats.com.clone().applyQuaternion(f.q));
          assert.ok(Math.abs(runwaySight(f, end).turn - level) < 0.5, 'a bank turns nothing');
        }
    put(f, -2964, -150, 800, 241);
    assert.equal(turnText(runwaySight(f, '09').turn), '右へ 119°');
    assert.ok(Math.abs(runwaySight(f, '09').distance - 2964) < 5);
    put(f, 0, -5000, 400, 90, 89);
    assert.deepEqual(
      [turnText(3), turnText(-175), turnText(-40), turnText(null)],
      ['正面', '真後ろ', '左へ 40°', '']
    );
  } finally {
    f.dispose();
  }
});
test('a craft left on the runway ahead is told before the start, one beside or behind it is not', () => {
  const f = new Flight(preset('transport-cargo'), 'runway', 161700),
    other = new Flight(preset('plane'), 'runway', 161700);
  try {
    other.landed = true;
    other.vesselName = 'Swift / 03';
    put(f, 0, 0, 5, 90);
    put(other, 3, 330, 1.5, 90);
    const found = runwayObstacle(f, [f, other]);
    assert.ok(Math.abs(found.ahead - 330) < 10);
    assert.equal(obstacleText(found), '滑走路の 330 m先に「Swift / 03」がいます');
    put(f, 0, 0, 5, 270);
    assert.equal(runwayObstacle(f, [f, other]), null, 'behind');
    put(f, 0, 600, 5, 270);
    assert.ok(runwayObstacle(f, [f, other]), 'the other way along');
    put(f, 0, 0, 5, 90);
    put(other, 60, 330, 1.5, 90);
    assert.equal(runwayObstacle(f, [f, other]), null, 'beside the runway');
    put(other, 0, 330, 80, 90);
    other.landed = false;
    assert.equal(runwayObstacle(f, [f, other]), null, 'in the air');
  } finally {
    f.dispose();
    other.dispose();
  }
});
