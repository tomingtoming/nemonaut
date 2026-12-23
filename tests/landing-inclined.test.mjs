// The capsule's landing at the pad from orbits that do not lie over it: it waits for the ground to turn under
// the orbit, or turns the orbit first; what is out of reach is refused with its numbers and the nearest ground.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {CapsuleLanding} from '../dist/capsule-landing.js';
import {preset} from '../dist/catalog.js';
import {MOON, PRIMARY} from '../dist/celestial.js';
import {Flight} from '../dist/core.js';
import {nearestReach} from '../dist/landing-reach.js';
import {placeText, touchedDown} from '../dist/landing-readout.js';
import {RocketLanding} from '../dist/rocket-landing.js';
import {pointDistance} from '../dist/surface-point.js';
import {flyLanding, ground, place} from './fixtures/landing.mjs';
const PAD = ground(PRIMARY, 0, 0);
/** A circular orbit that crosses the equator at `phase` degrees with this inclination. */
function tilted(kind, stages, body, altitude, inclination, phase, fuel = 1) {
  const f = new Flight(preset(kind), body === MOON ? 'moon-orbit' : 'orbit');
  for (let i = 0; i < stages; i++) f.stageNext();
  for (const [id, amount] of f.fuel) f.fuel.set(id, amount * fuel);
  const r = body.radius + altitude,
    turn = T.MathUtils.degToRad(phase),
    up = new T.Vector3(0, Math.cos(turn), Math.sin(turn)),
    along = new T.Vector3(0, -Math.sin(turn), Math.cos(turn));
  place(
    f,
    body,
    up.clone().multiplyScalar(r),
    along.applyAxisAngle(up, T.MathUtils.degToRad(inclination)).multiplyScalar(Math.sqrt(body.mu / r))
  );
  return f;
}
const refused = plan => {
  try {
    plan();
    return null;
  } catch (e) {
    return e;
  }
};
test('the pad is within reach of every low orbit, whatever its plane', () => {
  for (const altitude of [120e3, 300e3])
    for (const inclination of [2, 5, 20, 45, 90])
      for (const phase of [0, 100, 220]) {
        const f = tilted('returner', 2, PRIMARY, altitude, inclination, phase),
          {plan} = CapsuleLanding.plan(f, {target: PAD, touchdown: 0.7}),
          deltaV = (plan.plane?.deltaV.length() ?? 0) + plan.burn.deltaV.length(),
          name = [altitude, inclination, phase, deltaV].join();
        assert.ok(plan.forecast.place.angleTo(plan.unit) * PRIMARY.radius < 1500, name);
        // Never more than coming straight down and a small turn.
        assert.ok(deltaV < 400, name);
        f.dispose();
      }
});
test('flown from 5° and 20°: with the orbit turned first, and after a wait', () => {
  for (const [altitude, inclination, phase, turns] of [
    [300e3, 5, 0, true],
    [120e3, 20, 140, true],
    [300e3, 5, 250, false]
  ]) {
    const f = tilted('returner', 2, PRIMARY, altitude, inclination, phase),
      pilot = new CapsuleLanding();
    pilot.start(f, {target: PAD, touchdown: 0.7});
    assert.equal(pilot.plane, turns);
    const r = flyLanding(f, pilot);
    assert.equal(r.state, 'complete', JSON.stringify(r));
    assert.ok(r.from(PAD) < 300, String(r.from(PAD)));
    assert.match(placeText(touchedDown(f, PAD)), /^[北南]緯 0\.0\d° \/ [東西]経 0\.0\d° · 目標から \d+ m$/);
    f.dispose();
  }
});
test('out of reach: the angle, the Δv and the nearest ground that is not', () => {
  const settings = {target: ground(MOON, 0, 90), touchdown: 0.7},
    f = tilted('lunar-surface-expedition', 3, MOON, 30e3, 60, 0, 0.11),
    e = refused(() => RocketLanding.plan(f, settings));
  assert.match(
    e.message,
    /^軌道面が目標から \d\d\.\d° ずれています：Δvが足りません（必要 約[\d,]+ m\/s.*・残り [\d,]+ m\/s）$/
  );
  const plans = target => !refused(() => RocketLanding.plan(f, {...settings, target})),
    found = nearestReach(settings.target, e.near, plans);
  assert.ok(plans(found.place));
  assert.ok(found.distance > 1000 && found.distance < 150e3, String(found.distance));
  assert.ok(Math.abs(pointDistance(found.place, settings.target) - found.distance) < 1);
  assert.equal(
    nearestReach(settings.target, e.near, () => false),
    null
  );
  f.dispose();
});
