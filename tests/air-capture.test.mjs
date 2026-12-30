// Into an orbit about the red planet by its air: the plan against the flight, one pass and several, and when there is none.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {preset, spec} from '../dist/catalog.js';
import '../dist/sample-craft.js';
import {Flight} from '../dist/core.js';
import {AZUKI, MOON} from '../dist/bodies.js';
import {CAPTURE_HIGH, LOW_ENOUGH, passThrough, reachOf} from '../dist/air-capture.js';
import {AirCapture} from '../dist/air-capture-pilot.js';
import {keplerDrift} from '../dist/coast-orbit.js';
import {craftOf, motionOf} from '../dist/rocket-landing.js';
import {landingPhase, landingWait, pilotForecast} from '../dist/landing-readout.js';
import {orbit, place, warped} from './fixtures/landing.mjs';

/** A lander that comes in from the Sun with this speed left far away, `before` seconds from its lowest point. */
function arriving(speed, before, height = 71000, craft = 'moonlander', drops = 1) {
  const f = new Flight(preset(craft), 'orbit', 1000),
    low = AZUKI.radius + height,
    at = keplerDrift(
      new T.Vector3(0, low, 0),
      new T.Vector3(0, 0, Math.sqrt(speed ** 2 + (2 * AZUKI.mu) / low)),
      AZUKI.mu,
      -before
    );
  for (let i = 0; i < drops; i++) f.stageNext();
  place(f, AZUKI, at.position, at.velocity);
  for (const c of f.detached) c.dispose();
  f.detached = [];
  return f;
}
/** Flies it to its end: on rails while it waits, as the game does. */
function flown(f, pilot) {
  let hot = 0;
  for (let i = 0; i < 120 * 6000 && pilot.owner; i++) {
    const wait = landingWait(pilot, f);
    if (pilot.stage === 'air') assert.ok(!wait || (wait.rails && wait.most === 10), 'no rails in the air');
    if (warped(f, pilot)) continue;
    pilot.step(f, 1 / 120);
    if (!pilot.owner) break;
    assert.ok(landingPhase(pilot, f).phase);
    f.step(1 / 120, {});
    if (pilot.stage === 'air')
      for (const p of f.parts)
        hot = Math.max(hot, f.thermal.get(p.id).temperature / (spec(p).maxTemperature || 1100));
  }
  return {hot, ...reachOf(motionOf(f, AZUKI), AZUKI.mu)};
}
test('The pass flown ahead takes more the lower it is, and comes down when it is too low', () => {
  const f = arriving(640, 3000),
    {drag} = craftOf(f, AZUKI);
  let taken = 0;
  for (const height of [30000, 26000, 22000]) {
    const g = arriving(640, 3000, height),
      pass = passThrough(motionOf(g, AZUKI), AZUKI, drag);
    assert.ok(pass.out && pass.slowed > taken, String(height));
    taken = pass.slowed;
    g.dispose();
  }
  const low = arriving(640, 3000, 18000);
  assert.equal(passThrough(motionOf(low, AZUKI), AZUKI, drag, 1.6).out, null);
  low.dispose();
  f.dispose();
});
for (const gently of [false, true])
  test('A lander gets into orbit by the air, ' + (gently ? 'gently' : 'in one pass'), () => {
    const f = arriving(gently ? 900 : 640, 12000),
      parts = f.parts.length,
      {plan} = AirCapture.look(f, gently),
      pilot = new AirCapture();
    assert.ok(plan.margin > 1500 && plan.heat < 0.85 && plan.pressure < 2700);
    assert.ok(plan.low > AZUKI.radius + 18000, 'over the highest ground');
    pilot.begin(f, gently);
    assert.equal(pilotForecast(pilot).place, null);
    const end = flown(f, pilot);
    assert.equal(pilot.state, 'complete', pilot.message);
    assert.equal(f.parts.length, parts);
    assert.ok(end.low > AZUKI.radius + AZUKI.atmosphereTop + 10000, 'clear of the air');
    assert.ok(end.high < AZUKI.radius + LOW_ENOUGH + 50000);
    assert.ok(end.hot < plan.heat + 0.02, end.hot + ' against ' + plan.heat);
    // By the engine alone the same takes more than 500.
    assert.ok(pilot.spent < 350, String(pilot.spent));
    f.dispose();
  });
test('It is refused where there is no air, no way in or no need', () => {
  const f = new Flight(preset('moonlander'), 'orbit', 1000);
  f.stageNext();
  orbit(f, MOON, 50000);
  assert.throws(() => AirCapture.look(f, false), /大気のある惑星/);
  orbit(f, AZUKI, CAPTURE_HIGH);
  assert.throws(() => AirCapture.look(f, false), /すでに低い軌道/);
  f.dispose();
  const g = arriving(640, 3000);
  g.vel.sub(motionOf(g, AZUKI).v.multiplyScalar(2));
  assert.throws(() => AirCapture.look(g, true), /離れていく/);
  g.dispose();
});
test('The turning stays within the electricity that was told, and a craft without it is refused', () => {
  const stored = f => [...f.charge.values()].reduce((a, b) => a + b, 0),
    f = arriving(640, 12000),
    {plan} = AirCapture.look(f, false),
    pilot = new AirCapture(),
    before = stored(f);
  pilot.begin(f, false);
  flown(f, pilot);
  assert.equal(pilot.state, 'complete');
  assert.ok(
    plan.charge > 0 && before - stored(f) < plan.charge,
    `${before - stored(f)} of ${plan.charge} EC`
  );
  f.dispose();
  const empty = arriving(640, 12000);
  for (const id of empty.charge.keys()) empty.charge.set(id, 1);
  // (In the dark.)
  empty.telemetry.power = {...empty.telemetry.power, generation: 0};
  assert.throws(() => AirCapture.look(empty, false), /電力が足りません/);
  empty.dispose();
});
test('A lander whose legs are still covered by the stage below is reckoned whole: no false alarm in the air', () => {
  const f = arriving(640, 12000, 71000, 'moon-expedition', 2),
    {plan} = AirCapture.look(f, false),
    pilot = new AirCapture(),
    parts = f.parts.length;
  pilot.begin(f, false);
  let alarm = false;
  const step = pilot.step.bind(pilot);
  pilot.step = (...a) => {
    step(...a);
    alarm ||= pilot.turned;
  };
  const {low, high} = flown(f, pilot);
  assert.equal(pilot.state, 'complete', pilot.message);
  assert.ok(!alarm, 'never pushed out of the air');
  assert.equal(f.parts.length, parts);
  assert.ok(low > AZUKI.radius + 70000 && high < AZUKI.radius + LOW_ENOUGH);
  assert.ok(pilot.spent < (plan.engine + plan.lift) * 1.15, pilot.spent + ' m/s');
  f.dispose();
});
test('In several passes the engine helps in the first alone: the air does the rest', () => {
  const f = arriving(900, 40000, 71000, 'lunar-surface-expedition', 2);
  f.telemetry.power = {...f.telemetry.power, generation: 1};
  const {plan} = AirCapture.look(f, true),
    pilot = new AirCapture();
  assert.ok(plan.passes > 2);
  pilot.begin(f, true);
  flown(f, pilot);
  assert.equal(pilot.state, 'complete', pilot.message);
  assert.ok(pilot.flown > 1);
  assert.ok(
    pilot.spent < (plan.engine + plan.lift) * 1.3,
    `${pilot.spent} m/s for ${plan.engine + plan.lift}`
  );
  f.dispose();
});
