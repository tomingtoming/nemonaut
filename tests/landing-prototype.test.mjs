import test from 'node:test';
import assert from 'node:assert/strict';
import {runLandingProfile} from '../tools/landing-profile.mjs';
import {RUNWAY} from '../dist/runway-navigation.js';
test('centered cargo landing and the retained-integral counterexample remain distinct outcomes', () => {
  const center = runLandingProfile({kind: 'transport-cargo', offset: 0});
  assert.equal(center.result, 'stopped');
  assert.equal(center.landed, true);
  assert.equal(center.crashed, false);
  assert.ok(center.track.maxCross < RUNWAY.width / 2);
  const offset = runLandingProfile({
    kind: 'transport-cargo',
    offset: 200,
    rollIntegral: true,
    lateralMode: 'heading',
    rollGain: 4,
    useTrimPlan: false
  });
  assert.equal(offset.result, 'go-around');
  assert.equal(offset.touch, null);
  assert.equal(offset.crashed, false);
  assert.ok(offset.final.agl > 300);
  assert.ok(offset.final.vs > 0);
});
for (const kind of ['plane', 'plane-large', 'transport-cargo'])
  for (const fuelLoad of [0.25, 0.5, 1])
    for (const sign of [-1, 1])
      test(`${kind} fuel ${fuelLoad} captures ${sign * 200}m and ${sign * 10}deg before stopping inside the runway`, () => {
        const r = runLandingProfile({kind, fuelLoad, offset: sign * 200, headingOffset: sign * 10});
        assert.equal(r.result, 'stopped');
        assert.equal(r.crashed, false);
        assert.equal(r.landed, true);
        assert.ok(r.touch.impact > -3);
        assert.ok(r.track.minAlong >= 0 && r.track.maxAlong < RUNWAY.length);
        assert.ok(r.track.maxCross < RUNWAY.width / 2);
        assert.ok(r.final.speed < 0.5);
        assert.ok(Math.abs(r.final.heading - 90) < 5, 'rollout must not spin the aircraft');
      });
for (const kind of ['plane', 'plane-large'])
  test(`${kind} full-fuel lateral counterexample is isolated from speed and flare`, () => {
    const options = {kind, offset: 200, headingOffset: 10, fuelLoad: 1, useTrimPlan: false};
    const baseline = runLandingProfile({...options, lateralMode: 'heading', rollGain: 4});
    assert.equal(baseline.result, 'go-around');
    assert.deepEqual(baseline.abort.reasons, ['wheel-clearance']);
    assert.equal(baseline.touch, null);
    assert.equal(baseline.crashed, false);
    const candidate = runLandingProfile({...options, lateralMode: 'acceleration', rollGain: 4});
    // The lateral capture is what this pair isolates: the candidate meets the runway on its centreline and
    // heading. Without the trim plan the full-fuel Albatross comes in at 94 m/s; since the body drag
    // correction of 2026-12-05 (crossflow, round ends on their circle, a 0.02 cockpit nose and jet inlets)
    // it floats further and meets the runway about 713 m along it, past the line from which the
    // go-around rule no longer counts on stopping. That longitudinal abort is the pilot's rule working,
    // not a lateral failure.
    assert.ok(Math.abs(candidate.touch.cross) < 2 && Math.abs(candidate.touch.heading - 90) < 2);
    if (kind === 'plane-large') {
      assert.equal(candidate.result, 'go-around');
      assert.deepEqual(candidate.abort.reasons, ['stopping-distance']);
      assert.equal(candidate.crashed, false);
      return;
    }
    assert.equal(candidate.result, 'stopped');
    assert.equal(candidate.landed, true);
    assert.equal(candidate.crashed, false);
    assert.ok(candidate.track.minAlong >= 0 && candidate.track.maxAlong < RUNWAY.length);
    assert.ok(candidate.track.maxCross < RUNWAY.width / 2);
    assert.ok(candidate.touch.impact > -3);
    assert.ok(Math.abs(candidate.final.heading - 90) < 5);
  });
// The game flies the pilot through assemblyAttitude, which the angle-of-attack protection limits. An
// approach planned at the lowest trimmed speed flew the main wing past the protection's limit, and the
// protection then left too little elevator to stop the sink: both craft struck short of the runway.
for (const kind of ['plane', 'plane-large'])
  test(`${kind} lands through the angle-of-attack protection as the game flies it`, () => {
    const r = runLandingProfile({kind, offset: 0, guided: true});
    assert.equal(r.result, 'stopped');
    assert.equal(r.crashed, false);
    assert.ok(r.touch.impact > -3);
    assert.ok(r.track.minAlong >= 0 && r.track.maxAlong < RUNWAY.length);
  });
// This profile aborted for wheel clearance while the wing roots stood 1.4 m further out; with the roots on
// the fuselage the transport rolls quickly enough for acceleration guidance at this gain.
test('acceleration guidance at roll gain 4 now captures the cargo final it used to miss', () => {
  const r = runLandingProfile({
    kind: 'transport-cargo',
    offset: 200,
    headingOffset: 10,
    lateralMode: 'acceleration',
    rollGain: 4,
    useTrimPlan: false
  });
  assert.equal(r.result, 'stopped');
  assert.equal(r.crashed, false);
  assert.ok(r.touch.impact > -3);
  assert.ok(Math.abs(r.final.heading - 90) < 5);
});
// The light cargo transport once ran out of elevator at its lift-only speed; its trimmable stabilizer now
// trims it there and it lands. The plane, with elevators alone, still runs out at a lift-only angle of 16°.
test('sustained sink before the final corridor triggers recovery without contact', () => {
  const r = runLandingProfile({
    kind: 'plane',
    fuelLoad: 0.25,
    speedFloor: 0,
    approachAlpha: 16,
    useTrimPlan: false
  });
  assert.equal(r.result, 'go-around');
  assert.deepEqual(r.abort.reasons, ['sink-rate']);
  assert.ok(r.abort.remaining > 2000);
  assert.ok(r.abort.agl > 100);
  assert.ok(r.abort.pitchShortfall > 3);
  assert.ok(r.abort.controlLossDuration > 2);
  assert.equal(r.crashed, false);
  assert.equal(r.touch, null);
  assert.equal(r.track, null);
  assert.ok(r.final.agl > 500 && r.final.vs > 0);
});
