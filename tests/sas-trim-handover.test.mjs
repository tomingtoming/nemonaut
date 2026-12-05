import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {Flight} from '../dist/core.js';
import {bodyUp} from '../dist/celestial.js';
import {lightAircraft} from './fixtures/light-aircraft.mjs';

const pitch = f =>
  (Math.asin(new THREE.Vector3(0, 0, 1).applyQuaternion(f.q).dot(bodyUp(f.pos, f.universalTime))) * 180) /
  Math.PI;
// Take off, let the SAS hold the climb attitude long enough to learn its trim, then switch SAS off.
function flown(resetTrim) {
  const f = new Flight(lightAircraft(), 'runway');
  f.stageNext();
  f.throttle = 1;
  let i = 0;
  for (; i < 120 * 30 && (f.telemetry.contacts || i < 120 * 3); i++) f.step(1 / 120, {pitch: -0.7});
  for (let j = 0; j < 120 * 20; j++) f.step(1 / 120, {});
  const before = pitch(f);
  f.sas = false;
  f.step(1 / 120, {});
  const handed = f.trim;
  if (resetTrim) f.trim = 0;
  for (let j = 0; j < 120 * 3; j++) f.step(1 / 120, {});
  const out = {airborne: f.telemetry.contacts === 0, handed, drift: pitch(f) - before};
  f.dispose();
  return out;
}
test('switching SAS off hands its pitch trim to the trim, so the aircraft does not dive', () => {
  const kept = flown(false),
    dropped = flown(true);
  assert.ok(kept.airborne);
  assert.ok(kept.handed < -0.01, `the SAS trim becomes the pitch trim (${kept.handed.toFixed(3)})`);
  assert.ok(
    Math.abs(kept.drift) < 4,
    `hands-off pitch drift over 3 s with the handover: ${kept.drift.toFixed(1)}°`
  );
  assert.ok(dropped.drift < kept.drift - 4, `without it the nose drops (${dropped.drift.toFixed(1)}°)`);
});
