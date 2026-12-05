import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {preset} from '../dist/catalog.js';
import {Flight} from '../dist/core.js';
import {bodyUp} from '../dist/celestial.js';
import {surfaceRelativeVelocity} from '../dist/surface-frame.js';

const tilt = f => new T.Vector3(0, 1, 0).applyQuaternion(f.q).angleTo(bodyUp(f.pos, f.universalTime));
function drive(seconds, throttle) {
  const f = new Flight(preset('rover'), 'land');
  f.sas = false;
  for (let i = 0; i < 3 * 120; i++) f.step(1 / 120);
  f.stageNext();
  f.brake = false;
  f.throttle = throttle;
  for (let i = 0; i < seconds * 120; i++) f.step(1 / 120, {pitch: throttle ? -1 : 0});
  return f;
}
test('the rover at top speed and full steering lock turns without tipping over', () => {
  const f = drive(40, 1);
  try {
    assert.ok(surfaceRelativeVelocity(f.pos, f.vel, f.universalTime).length() > 14);
    const start = f.q.clone();
    let worst = 0;
    for (let i = 0; i < 10 * 120; i++) {
      f.step(1 / 120, {pitch: -1, yaw: 1});
      worst = Math.max(worst, tilt(f));
      if (i === 4 * 120) assert.ok(start.angleTo(f.q) > 0.3, 'it still turns');
    }
    assert.ok(worst < 0.1, `tilt ${worst}`);
    assert.equal(f.telemetry.contacts, 4);
  } finally {
    f.dispose();
  }
});
test('standing still, the rover still turns on the spot with its reaction wheel', () => {
  const f = drive(0, 0);
  try {
    const start = f.q.clone();
    for (let i = 0; i < 4 * 120; i++) f.step(1 / 120, {yaw: 1});
    assert.ok(start.angleTo(f.q) > 2, `turned ${start.angleTo(f.q)}`);
  } finally {
    f.dispose();
  }
});
