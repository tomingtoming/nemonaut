import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {Flight} from '../dist/core.js';
import {preset} from '../dist/catalog.js';
import {SURFACE_STALL_ANGLE, surfaceForce} from '../dist/aero.js';
import {AOA_LIMIT, AOA_SOFT, mainWings, protectPitch, wingAngleOfAttack} from '../dist/aoa-protection.js';
import {surfaceRelativeVelocity} from '../dist/surface-frame.js';

test('the protection limit sits 3° under the stall of the wing polar', () => {
  const at = degrees => {
    const a = (degrees * Math.PI) / 180;
    return surfaceForce(
      {type: 'wing'},
      new T.Quaternion(),
      new T.Vector3(0, Math.cos(a), -Math.sin(a)).multiplyScalar(60),
      1.225,
      340
    );
  };
  assert.equal(at(14.9).stalled, false);
  assert.equal(at(15.1).stalled, true);
  assert.ok(Math.abs(SURFACE_STALL_ANGLE - (15 * Math.PI) / 180) < 1e-12);
  assert.ok(Math.abs(AOA_LIMIT - (12 * Math.PI) / 180) < 1e-12);
});

test('pitch commands are untouched below the soft angle and eased to nothing at the limit', () => {
  for (const command of [-1, -0.3, 0, 0.4, 1])
    assert.equal(protectPitch(command, AOA_SOFT - 0.01, 0), command);
  // Halfway to the limit half the nose-up authority is left; nose-down commands stay whole.
  const half = (AOA_SOFT + AOA_LIMIT) / 2;
  assert.ok(Math.abs(protectPitch(-1, half, 0) + 0.5) < 1e-9);
  assert.equal(protectPitch(1, half, 0), 1);
  assert.ok(Math.abs(protectPitch(-1, AOA_LIMIT, 0)) < 1e-9);
  // Past the limit, or rising fast towards it, the nose is pushed down.
  assert.ok(protectPitch(-1, AOA_LIMIT + 0.05, 0) > 0);
  assert.ok(protectPitch(-1, AOA_SOFT, 0.2) > -0.5);
  // The same on the negative side for nose-down commands.
  assert.ok(Math.abs(protectPitch(1, -AOA_LIMIT, 0)) < 1e-9);
  assert.equal(protectPitch(-1, -AOA_LIMIT, 0), -1);
  // With the flaps out the wing stalls earlier: a lower limit takes the nose-up authority away sooner,
  // over the same 2° band.
  const flapped = AOA_LIMIT - (2 * Math.PI) / 180;
  assert.ok(Math.abs(protectPitch(-1, flapped, 0, flapped)) < 1e-9);
  assert.equal(protectPitch(-1, flapped - (2.01 * Math.PI) / 180, 0, flapped), -1);
  assert.equal(protectPitch(1, -AOA_LIMIT, 0, flapped), protectPitch(1, -AOA_LIMIT, 0));
});

test('the main wing is the wing, not the tailplane or the ailerons', () => {
  assert.deepEqual(
    mainWings(preset('plane')).map(p => p.type),
    ['wing', 'wing', 'wing', 'wing']
  );
  assert.deepEqual([...new Set(mainWings(preset('transport')).map(p => p.type))].sort(), [
    'transportWing',
    'transportWingRoot'
  ]);
});

// Full aft stick from 10 s into a full-throttle take-off run, as a keyboard pilot holds S.
function fullStick(kind, sas) {
  const f = new Flight(preset(kind), 'runway', 0);
  try {
    f.throttle = 1;
    f.stageNext();
    f.sas = sas;
    let highest = -Infinity,
      stalled = 0,
      airborne = false;
    for (let i = 0; i < 30 * 120 && !f.crashed; i++) {
      f.step(1 / 120, {pitch: i > 10 * 120 ? -1 : 0});
      if (f.telemetry.contacts) continue;
      airborne = true;
      const v = surfaceRelativeVelocity(f.pos, f.vel, f.universalTime).applyQuaternion(f.q.clone().invert());
      highest = Math.max(highest, wingAngleOfAttack(mainWings(f.parts), v));
      stalled = Math.max(stalled, f.telemetry.stallCount);
    }
    return {
      highest: (highest * 180) / Math.PI,
      stalled,
      airborne,
      altitude: f.orbit.altitude,
      crashed: f.crashed
    };
  } finally {
    f.dispose();
  }
}
for (const kind of ['plane', 'plane-large'])
  test(`${kind}: full stick with SAS on climbs away below the stall, with SAS off it stalls`, () => {
    const on = fullStick(kind, true);
    assert.ok(on.airborne && !on.crashed && on.altitude > 100, JSON.stringify(on));
    assert.ok(on.highest < 13 && on.stalled === 0, JSON.stringify(on));
    const off = fullStick(kind, false);
    assert.ok(off.highest > 15 && off.stalled > 0, JSON.stringify(off));
  });
