import test from 'node:test';
import assert from 'node:assert/strict';
import {Worker} from 'node:worker_threads';
import {Flight} from '../dist/core.js';
import {preset, PARTS} from '../dist/catalog.js';
import {bodyAltitude} from '../dist/celestial.js';
import {TakeoffPrototype} from '../dist/takeoff-prototype.js';
import {ReturnSession} from '../dist/return-session.js';
import {LandingPlanClient} from '../dist/landing-plan-client.js';
import {extendWheelTrack} from '../dist/runway-wheel-track.js';
import {RUNWAY, runwayApproach} from '../dist/runway-navigation.js';
import {cruiseReadiness} from '../dist/cruise-pilot.js';
const conditions = [
  ...['plane', 'plane-large'].map(kind => ({kind, fuelLoad: 1, end: '27'})),
  {kind: 'plane', fuelLoad: 1, end: '27', epoch: 674.2, early: true},
  ...['plane', 'plane-large', 'transport-cargo'].map(kind => ({kind, fuelLoad: 0.5, end: '27'})),
  ...['plane', 'plane-large', 'transport-cargo'].map(kind => ({kind, fuelLoad: 0.5})),
  ...['plane', 'plane-large'].map(kind => ({kind, fuelLoad: 1})),
  {kind: 'plane-large', fuelLoad: 1, epoch: 0},
  {kind: 'plane-large', fuelLoad: 1, epoch: 0, early: true}
];
for (const {kind, fuelLoad, epoch = 161700, early = false, end = '09'} of conditions)
  test(`${kind} ${end} UT${epoch} ${early ? 'climbing' : 'level'} ${fuelLoad === 1 ? 'full' : 'half'} fuel normal departure returns through real planning worker and lands`, async t => {
    const parts = preset(kind);
    for (const p of parts) if (PARTS[p.type].fuel) p.fuelLoad = fuelLoad;
    const f = new Flight(parts, 'runway', epoch),
      id = f.vesselId,
      partCount = f.parts.length;
    const client = new LandingPlanClient(() => {
      const w = new Worker(new URL('./fixtures/landing-worker.mjs', import.meta.url));
      const adapter = {postMessage: data => w.postMessage(data), terminate: () => w.terminate()};
      w.on('message', data => adapter.onmessage({data}));
      w.on('error', () => adapter.onerror());
      return adapter;
    });
    const session = new ReturnSession(client),
      takeoff = new TakeoffPrototype(f, {
        speed: 90,
        altitude: 600,
        rotation: 12,
        integral: true,
        handoff: 'attitude'
      });
    let started = false,
      airborne = false,
      planningSteps = 0,
      approached = false,
      track = null,
      departureTrack = null,
      touchdown = null,
      worstWheel = null;
    f.stageNext();
    try {
      for (let i = 0; i < 1100 * 120 && !f.crashed; i++) {
        if (
          !started &&
          (early
            ? // The return takes over only below 15 m/s of climb: the full Albatross climbs at 15.3 m/s until
              // it begins to level off.
              bodyAltitude(f.pos, f.universalTime) > 360 && !cruiseReadiness(f)
            : takeoff.cruise &&
              bodyAltitude(f.pos, f.universalTime) > 580 &&
              Math.abs(takeoff.cruise.telemetry.vertical) < 1)
        ) {
          // The host relinquishes departure ownership before starting return.
          f.sas = true;
          f.sasMode = 'hold';
          f.trim = 0.07;
          session.start(f, {end});
          started = true;
        }
        const commands = started ? session.step(f, 1 / 120) : takeoff.update(f, 1 / 120);
        approached ||= session.state === 'approach';
        f.step(1 / 120, commands);
        if (!airborne && f.telemetry.contacts)
          departureTrack = extendWheelTrack(departureTrack, f.telemetry.wheelContacts);
        if (!f.telemetry.contacts && bodyAltitude(f.pos, f.universalTime) > 30) airborne = true;
        if (airborne && f.telemetry.contacts) {
          assert.ok(approached, 'contact before landing');
          track = extendWheelTrack(track, f.telemetry.wheelContacts);
          const contact = {time: f.time, phase: session.state, impact: f.telemetry.wheelImpactSpeed};
          touchdown ??= contact;
          if (!worstWheel || contact.impact < worstWheel.impact) worstWheel = contact;
        }
        if (session.pending) {
          planningSteps++;
          if (i % 12 === 0) await new Promise(resolve => setTimeout(resolve, 10));
        }
        if (started && !session.owner) break;
        assert.ok(!['recovery', 'recovery-hold'].includes(session.state), session.message);
      }
      assert.equal(session.state, 'landed', session.message);
      assert.ok(planningSteps > 2);
      assert.ok(approached);
      t.diagnostic(
        JSON.stringify({
          kind,
          end,
          fuelLoad,
          epoch,
          early,
          planningSteps,
          touchdown,
          worstWheel,
          departureTrack,
          track
        })
      );
      assert.ok(touchdown && touchdown.impact > -3, JSON.stringify(touchdown));
      assert.ok(worstWheel && worstWheel.impact > -3, JSON.stringify(worstWheel));
      const finalApproach = runwayApproach(f.pos, f.universalTime, end, f.vel);
      assert.ok(finalApproach.remaining < 0 && finalApproach.remaining > -RUNWAY.length);
      assert.equal(session.landing.telemetry.heading > 180, end === '27', 'land in the requested direction');
      assert.equal(f.crashed, false);
      assert.equal(f.landed, true);
      assert.equal(f.vesselId, id);
      assert.equal(f.parts.length, partCount);
      assert.equal(f.sas, true);
      assert.equal(f.trim, 0.07);
      assert.equal(f.throttle, 0);
      assert.equal(f.brake, true);
      assert.ok([...f.fuel.values()].reduce((a, b) => a + b, 0) > 0);
      for (const t of [departureTrack, track])
        assert.ok(t && t.minAlong >= 0 && t.maxAlong < RUNWAY.length && t.maxCross < RUNWAY.width / 2);
    } finally {
      session.stop();
      client.cancel();
      f.dispose();
    }
  });
