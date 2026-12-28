import test from 'node:test';
import assert from 'node:assert/strict';
import {CAPTURE_LATENCY, quickerEnd, ReturnPilot, returnReadiness} from '../dist/runway-return-pilot.js';
import {Flight} from '../dist/core.js';
import {preset} from '../dist/catalog.js';
import {bodyAltitude} from '../dist/celestial.js';
import {TakeoffPrototype} from '../dist/takeoff-prototype.js';
import {landingReadiness} from '../dist/landing-session.js';
import {landingFixture} from '../tools/landing-profile.mjs';
import {runReturnFlight} from '../tools/return-flight-profile.mjs';
import {runwayApproach, RUNWAY} from '../dist/runway-navigation.js';
import {follow, fly} from './support/hall-craft.mjs';
test('return control owns only its original aircraft and respects pause and manual release', () => {
  const f = landingFixture(),
    other = landingFixture();
  try {
    f.sas = true;
    f.sasMode = 'hold';
    f.trim = 0.17;
    const before = {pos: f.pos.clone(), vel: f.vel.clone(), q: f.q.clone(), throttle: f.throttle};
    const p = new ReturnPilot(f);
    assert.deepEqual({pos: f.pos, vel: f.vel, q: f.q, throttle: f.throttle}, before);
    assert.deepEqual(p.update(f, 0), {});
    assert.equal(p.progress, 0);
    assert.equal(p.elapsed, 0);
    p.update(f, 1 / 120);
    assert.equal(f.sas, false);
    p.update(f, 1 / 120, {manual: true});
    assert.equal(p.running, false);
    assert.equal(f.sas, true);
    assert.equal(f.trim, 0.17);
    const q = new ReturnPilot(f),
      otherPower = other.throttle;
    q.update(f, 1 / 120);
    q.update(other, 1 / 120);
    assert.equal(q.reason, 'vessel changed');
    assert.equal(other.throttle, otherPower);
    assert.equal(f.sas, true);
    const failed = new ReturnPilot(f);
    failed.update(f, NaN);
    assert.equal(failed.phase, 'failed');
    assert.equal(f.throttle, 0);
    f.telemetry.contacts = 1;
    assert.ok(returnReadiness(f));
    assert.throws(() => new ReturnPilot(f));
  } finally {
    f.dispose();
    other.dispose();
  }
});
for (const kind of ['plane', 'plane-large', 'transport-cargo'])
  for (const outboundHeading of [null, 210])
    test(`${kind} independently starts return control after outbound ${outboundHeading ?? 90}`, () => {
      const r = runReturnFlight({
        kind,
        outboundHeading,
        returnAfter: outboundHeading === null ? 0 : 200,
        seconds: 1100
      });
      assert.equal(r.result, 'stopped', JSON.stringify(r));
      assert.equal(r.crashed, false);
      assert.equal(r.landed, true);
      assert.equal(r.unexpectedContact, null);
      assert.equal(r.ownerUnchanged, true);
      assert.equal(r.everAirborne, true);
      assert.equal(r.initialParts, r.remainingParts);
      assert.ok(r.remainingFuel > 0 && r.remainingFuel < r.initialFuel);
      const start = r.events.find(e => e.phase === 'return');
      assert.ok(start);
      const phases = r.events.map(e => e.phase);
      for (const phase of [
        'departure:roll',
        'departure:climb',
        'return',
        'landing:approach',
        'landing:rollout',
        'landing:stopped'
      ])
        assert.ok(phases.includes(phase), phase);
      if (outboundHeading !== null) {
        assert.ok(start.time >= 200);
        assert.ok(Math.abs(start.heading - 210) < 20 && Math.abs(start.x) > 1000);
      }
      assert.ok(r.route.length >= 6000 && r.route.radius >= 2500, JSON.stringify(r.route));
      assert.ok(r.route.maxRouteError < 1000);
      assert.ok(r.handoff.remaining >= 5000 && r.handoff.remaining <= 10000);
      assert.ok(Math.abs(r.handoff.heading - 90) <= 15 && Math.abs(r.handoff.cross) <= 250);
      assert.ok(r.handoff.height >= 300 && r.handoff.height <= 400);
      for (const track of [r.departureTrack, r.landingTrack])
        assert.ok(track.minAlong >= 0 && track.maxAlong < RUNWAY.length && track.maxCross < RUNWAY.width / 2);
      assert.ok(r.handoff.time > 100 && r.landingTouch.time > r.handoff.time);
      assert.ok(r.landingTouch.impact > -3 && r.final.speed < 0.5);
      assert.ok(Math.abs(r.final.heading - 90) < 5);
    });
// A landing plan is requested at capture and arrives later: half a second at real time, longer under time
// warp or a loaded machine. The full-fuel Albatross returning to 27 captured while it still swung across the
// centreline after its turn onto final, and a plan that took more than about 6 s of flight went stale.
test('plane-large full fuel stays ready for a landing for the capture latency after capture (27)', () => {
  const f = new Flight(preset('plane-large'), 'runway', 161700),
    takeoff = new TakeoffPrototype(f, {
      speed: 90,
      altitude: 600,
      rotation: 12,
      integral: true,
      handoff: 'attitude'
    });
  f.stageNext();
  try {
    let pilot = null,
      captured = null;
    for (let i = 0; i < 1100 * 120 && !f.crashed; i++) {
      if (
        !pilot &&
        takeoff.cruise &&
        bodyAltitude(f.pos, f.universalTime) > 580 &&
        Math.abs(takeoff.cruise.telemetry.vertical) < 1
      )
        pilot = new ReturnPilot(f, {end: '27'});
      f.step(1 / 120, pilot ? pilot.update(f, 1 / 120) : takeoff.update(f, 1 / 120));
      if (pilot && !pilot.running) break;
      if (pilot?.phase === 'capture') captured ??= f.time;
      if (captured === null) continue;
      if (i % 12 === 0)
        assert.equal(landingReadiness(f, '27'), null, `${(f.time - captured).toFixed(1)} s after capture`);
      if (f.time - captured > CAPTURE_LATENCY) break;
    }
    assert.ok(captured !== null, 'captured');
    assert.ok(f.time - captured > CAPTURE_LATENCY);
  } finally {
    f.dispose();
  }
});
test('a fast light jet is not sent far away first: how it slows down is seen, and a shorter way is taken', () => {
  const parts = follow('plane').map(p => (p.type === 'jet' ? {...p, type: 'jetAfterburner'} : p)),
    wing = new Set(parts.filter(p => p.shape?.kind === 'wing' && Math.abs(p.p[0]) > 2).map(p => p.id));
  for (const p of parts) if (wing.has(p.parent)) wing.add(p.id);
  for (const p of parts) if (wing.has(p.id)) p.p = [p.p[0], p.p[1], p.p[2] - 0.8];
  fly(parts, 'runway', f => {
    f.throttle = 1;
    f.stageNext();
    f.brake = false;
    for (let i = 0; i < 54 * 120; i++) {
      const rate = i < 48 * 120 ? 25 : 5;
      f.step(1 / 120, {
        pitch: i < 8 * 120 ? 0 : -Math.max(-0.5, Math.min(0.6, (rate - f.orbit.vertical) * 0.03))
      });
      if (i === 48 * 120) f.gearDeployed = false;
    }
    assert.ok(f.telemetry.surfaceSpeed > 300);
    const p = new ReturnPilot(f, {speed: 120, end: '09'}),
      first = p.timeLeft();
    let seconds = 0,
      far = 0;
    for (; seconds < 1200 && p.phase === 'return'; seconds += 1 / 120) {
      f.step(1 / 120, p.update(f, 1 / 120));
      far = Math.max(far, runwayApproach(f.pos, f.universalTime, '09').distance);
    }
    // It was 31 minutes, and 69 km out. (Straight on until it is slow and down: in a turn before that it stalls.)
    assert.equal(p.phase, 'capture');
    assert.ok(seconds < 18.5 * 60, seconds / 60 + ' min');
    assert.ok(far < 45000, far + ' m');
    assert.ok(Math.abs(first - seconds - p.finalLeg / p.speed) < 240, first + ' ' + seconds);
    // The other end of the runway may be nearer.
    assert.ok(['09', '27'].includes(quickerEnd(f, 120)));
  });
});
