import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {Flight} from '../dist/core.js';
import {preset} from '../dist/catalog.js';
import {bodyUp} from '../dist/celestial.js';
import {rollCommand, rollKeys} from '../dist/flight-keyboard.js';

// Q is labelled '↺ 左にロール' on the touch buttons and rolls left in the flight-sim convention; E rolls right.
test('Q rolls an airborne aircraft left wing down and E right wing down', () => {
  assert.deepEqual(rollKeys, ['KeyQ', 'KeyE']);
  for (const [key, side] of [
    ['KeyQ', 'left'],
    ['KeyE', 'right']
  ]) {
    const f = new Flight(preset('plane'), 'runway');
    try {
      f.stageNext();
      f.throttle = 1;
      for (let i = 0; i < 120 * 40; i++) f.step(1 / 120, {pitch: i > 120 * 25 ? -0.4 : 0});
      assert.equal(f.telemetry.contacts, 0, 'the Swift is airborne before the roll');
      f.sas = false;
      const up = bodyUp(f.pos, f.universalTime),
        forward = new THREE.Vector3(0, 0, 1).applyQuaternion(f.q),
        left = new THREE.Vector3().crossVectors(up, forward).normalize();
      // Which body side is the pilot's left: the wing on that side should drop under Q.
      const leftAxis = new THREE.Vector3(1, 0, 0).applyQuaternion(f.q).dot(left) > 0 ? 1 : -1,
        leftWingUp = () =>
          new THREE.Vector3(leftAxis, 0, 0).applyQuaternion(f.q).dot(bodyUp(f.pos, f.universalTime)),
        before = leftWingUp(),
        held = new Set([key]);
      for (let i = 0; i < 60; i++) f.step(1 / 120, {roll: rollCommand(held)});
      const drop = before - leftWingUp();
      if (side === 'left')
        assert.ok(drop > 0.05, `Q lowers the left wing (left wing rose ${(-drop).toFixed(3)})`);
      else assert.ok(drop < -0.05, `E lowers the right wing (left wing fell ${drop.toFixed(3)})`);
    } finally {
      f.dispose();
    }
  }
});
