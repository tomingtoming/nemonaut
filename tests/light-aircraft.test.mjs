import test from 'node:test';
import assert from 'node:assert/strict';
import {Flight} from '../dist/core.js';
import {PARTS, preset} from '../dist/catalog.js';
import {TakeoffPrototype} from '../dist/takeoff-prototype.js';
import {ReturnSession} from '../dist/return-session.js';
import {landingPlanContext} from '../dist/landing-plan-client.js';
import {planLandingTrim} from '../dist/landing-trim.js';
import {stagePerformance} from '../dist/resources.js';
import {surfaceRelativeVelocity} from '../dist/surface-frame.js';
import {bodyAltitude} from '../dist/celestial.js';
import {atmosphere} from '../dist/planet.js';
import {lightAircraft} from './fixtures/light-aircraft.mjs';

// Pilot, passenger and baggage: the craft flies at 1.1 t, where its wings stall at 26.8 m/s.
const LOAD = 230,
  STALL = 26.8;
test('the loaded light aircraft takes off, levels at 300 m, flies the circuit and lands near 1.3 of its stall speed', async () => {
  const cabin = PARTS.lightCabin.mass;
  PARTS.lightCabin.mass = cabin + LOAD;
  const f = new Flight(lightAircraft(), 'runway', 161700);
  // The plan is computed in place: the worker's wall-clock timing is not part of this flight.
  const session = new ReturnSession({
    cancel() {},
    request(f) {
      const plan = planLandingTrim(f, {density: atmosphere(bodyAltitude(f.pos, f.universalTime)).density});
      return Promise.resolve(
        plan ? {status: 'ready', plan, context: landingPlanContext(f)} : {status: 'unavailable'}
      );
    }
  });
  const speed = () => surfaceRelativeVelocity(f.pos, f.vel, f.universalTime).length(),
    takeoff = new TakeoffPrototype(f, {
      speed: 45,
      altitude: 300,
      rotation: 12,
      integral: true,
      handoff: 'attitude'
    });
  let roll = null,
    along = 0,
    captured = null,
    started = false,
    airborne = false,
    touch = null,
    plan = null;
  try {
    assert.ok(Math.abs(f.stats.mass - 1098) < 1);
    f.stageNext();
    for (let i = 0; i < 1800 * 120 && !f.crashed; i++) {
      const altitude = bodyAltitude(f.pos, f.universalTime);
      if (takeoff.cruise) captured ??= {altitude, speed: speed()};
      if (
        !started &&
        takeoff.cruise &&
        altitude > 302 &&
        Math.abs(takeoff.cruise.telemetry.vertical) < 1 &&
        Math.abs(speed() - 45) < 3
      ) {
        session.start(f, {end: '09', speed: 45});
        started = true;
      }
      f.step(1 / 120, started ? session.step(f, 1 / 120) : takeoff.update(f, 1 / 120));
      plan ??= session.landing.pilot?.trimPlan ?? null;
      along += speed() / 120;
      if (roll === null && !f.telemetry.contacts) roll = along;
      if (!f.telemetry.contacts && altitude > 30) airborne = true;
      if (airborne && f.telemetry.contacts)
        touch ??= {impact: f.telemetry.wheelImpactSpeed, speed: speed(), state: session.state};
      if (session.pending) await Promise.resolve();
      if (started && !session.owner) break;
      assert.ok(!['recovery', 'recovery-hold'].includes(session.state), session.message);
    }
    assert.ok(roll > 200 && roll < 400, `ground roll ${roll}`);
    // The capture hands over just below the 300 m target instead of waiting for a fixed 300 m.
    assert.ok(captured && captured.altitude > 265 && captured.altitude < 300, JSON.stringify(captured));
    assert.equal(started, true, 'cruise settles at 300 m and 45 m/s');
    assert.equal(session.state, 'landed', session.message);
    assert.ok(plan && plan.speed > 1.2 * STALL && plan.speed < 1.35 * STALL, `approach ${plan?.speed}`);
    assert.ok(touch && touch.impact > -3 && touch.speed < 1.35 * STALL, JSON.stringify(touch));
    assert.equal(f.crashed, false);
    assert.equal(f.landed, true);
    assert.equal(f.parts.length, 17);
  } finally {
    session.stop();
    f.dispose();
    PARTS.lightCabin.mass = cabin;
  }
});
test('a craft with air-breathing engines only has no rocket Δv; a mixed craft keeps its rocket stages', () => {
  const rocketOnly = parts => stagePerformance(parts, undefined, null, {rocketOnly: true});
  assert.ok(stagePerformance(lightAircraft()).length > 0);
  assert.deepEqual(rocketOnly(lightAircraft()), []);
  assert.deepEqual(rocketOnly(preset('plane')), []);
  const launcher = preset('launcher');
  assert.deepEqual(rocketOnly(launcher), stagePerformance(launcher));
  // A jet strapped to the launcher burns its fuel in the full reference plan only.
  const tank = launcher.find(p => p.type === 'tank'),
    mixed = [...launcher, {id: 'jet', type: 'jet', p: [2, 0, 0], r: [0, 0, 0], parent: tank.id, stage: 0}];
  assert.deepEqual(
    rocketOnly(mixed).map(p => p.stage),
    stagePerformance(launcher).map(p => p.stage)
  );
  assert.ok(rocketOnly(mixed)[0].dv > 0);
});
