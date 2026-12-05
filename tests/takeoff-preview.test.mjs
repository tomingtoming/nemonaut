import test from 'node:test';
import assert from 'node:assert/strict';
import {Flight, statistics} from '../dist/core.js';
import {preset} from '../dist/catalog.js';
import {saveFlight} from '../dist/flight-save.js';
import {TakeoffPrototype} from '../dist/takeoff-prototype.js';
import {previewTakeoff} from '../dist/takeoff-preview.js';
import {runwayApproach, RUNWAY} from '../dist/runway-navigation.js';
import {extendWheelTrack} from '../dist/runway-wheel-track.js';

// The full transport lifts off within the runway; with its two outer engines gone it needs more than there is.
const outerEnginesOff = parts => parts.filter(p => !(p.type === 'transportJet' && Math.abs(p.p[0]) > 20));
for (const [kind, fraction, fits, edit] of [
  ['transport', 1, true, parts => parts],
  ['transport', 1, false, outerEnginesOff]
])
  test(`${kind} forecast preserves live state and distinguishes runway capacity (${fits ? 'six' : 'four'} engines)`, () => {
    const f = new Flight(edit(preset(kind)), 'runway', 161700);
    f.stageNext();
    for (const [id, v] of f.fuel) f.fuel.set(id, v * fraction);
    f.stats = statistics(f.parts, f.fuel, f.ballast, f.thermal);
    const p = new TakeoffPrototype(f, {speed: 90, rotation: 12, integral: true, handoff: 'attitude'});
    try {
      let boundary = false;
      for (let i = 0; i < 30 * 120; i++) {
        f.step(1 / 120, p.update(f, 1 / 120));
        const r = runwayApproach(
            f.pos.clone().add(f.stats.com.clone().applyQuaternion(f.q)),
            f.universalTime,
            '09',
            f.vel
          ),
          speed = f.telemetry.surfaceSpeed;
        if (f.telemetry.contacts && RUNWAY.length + r.remaining <= (speed * speed) / 12 + speed * 0.5 + 50) {
          boundary = true;
          break;
        }
      }
      assert.ok(boundary);
      const before = saveFlight(f),
        bias = p.pitchBias,
        phase = p.phase;
      const prediction = previewTakeoff(f, p);
      assert.deepEqual(saveFlight(f), before);
      assert.equal(p.pitchBias, bias);
      assert.equal(p.phase, phase);
      assert.equal(prediction.status, 'airborne');
      assert.equal(prediction.lastGround.along < RUNWAY.length - 75, fits);
      let actual = null,
        actualTrack = null;
      for (let i = 0; i < 20 * 120; i++) {
        f.step(1 / 120, p.update(f, 1 / 120));
        assert.equal(f.telemetry.wheelContacts.length, f.telemetry.contacts);
        actualTrack = extendWheelTrack(actualTrack, f.telemetry.wheelContacts);
        if (f.telemetry.contacts)
          actual = -runwayApproach(
            f.pos.clone().add(f.stats.com.clone().applyQuaternion(f.q)),
            f.universalTime,
            '09',
            f.vel
          ).remaining;
        if (!f.telemetry.contacts && f.orbit.altitude > 10) break;
      }
      assert.equal(f.crashed, false);
      assert.ok(actual !== null);
      assert.ok(Math.abs(actual - prediction.lastGround.along) < 1);
      assert.ok(actualTrack);
      assert.ok(Math.abs(actualTrack.maxAlong - prediction.wheelTrack.maxAlong) < 1);
      assert.ok(Math.abs(actualTrack.maxCross - prediction.wheelTrack.maxCross) < 0.05);
    } finally {
      f.dispose();
    }
  });
