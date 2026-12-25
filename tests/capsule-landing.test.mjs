import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {OBORO} from '../dist/bodies.js';
import {keplerDrift} from '../dist/coast-orbit.js';
import {beginnerRocket} from '../dist/beginner-craft.js';
import {CapsuleLanding} from '../dist/capsule-landing.js';
import {preset} from '../dist/catalog.js';
import {PRIMARY} from '../dist/celestial.js';
import {Flight} from '../dist/core.js';
import {returnStages} from '../dist/return-stages.js';
import {pointFromUnit} from '../dist/surface-point.js';
import {flyLanding, ground, orbit, place} from './fixtures/landing.mjs';
const DEG = 180 / Math.PI,
  SITE = ground(PRIMARY, (600 / PRIMARY.radius) * DEG, 0);
function capsule(kind, stages, start) {
  const f = new Flight(kind === 'beginner' ? beginnerRocket() : preset(kind), 'orbit');
  for (let i = 0; i < stages; i++) f.stageNext();
  start(f);
  return f;
}
function comesHome(name, f, target, miss) {
  const p = new CapsuleLanding(),
    before = f.parts.length;
  try {
    p.start(f, {target, touchdown: 0.7});
    const told = p.forecast,
      began = f.universalTime,
      seen = pointFromUnit('planet', told.place),
      r = flyLanding(f, p),
      said = name + ': ' + JSON.stringify(r) + ' off ' + r.from(target ?? seen);
    assert.equal(r.state, 'complete', said);
    assert.ok(!r.broken && r.touch < 8.5, said);
    assert.ok(r.from(target ?? seen) < miss, said);
    assert.ok(
      Math.abs(r.seconds - (told.touchdown - began)) < 30,
      said + ' told ' + (told.touchdown - began)
    );
    assert.ok(f.parts.length < before || before <= 3, 'the service stage is left');
    return r;
  } finally {
    f.dispose();
  }
}
const NEAR = 100;
test('a capsule in orbit comes down near a site, on the sea and beside its orbit', () => {
  comesHome(
    'site',
    capsule('returner', 2, f => orbit(f, PRIMARY, 120000)),
    SITE,
    NEAR
  );
  const wet = comesHome(
    'sea',
    capsule('returner', 2, f => orbit(f, PRIMARY, 90000)),
    ground(PRIMARY, -0.38, 0),
    NEAR
  );
  assert.equal(wet.message, '着水しました');
  comesHome(
    'north',
    capsule('returner', 2, f => orbit(f, PRIMARY, 250000)),
    ground(PRIMARY, 3, -60),
    NEAR
  );
});
test('without a target it leaves the orbit soon and comes down on land; without a heat shield within 1.5 km', () => {
  const dry = comesHome(
    'land',
    capsule('lunar-surface-expedition', 3, f => orbit(f, PRIMARY, 120000)),
    null,
    500
  );
  assert.equal(dry.message, '着陸しました');
  comesHome(
    'beginner',
    capsule('beginner', 1, f => orbit(f, PRIMARY, 90000)),
    SITE,
    1500
  );
});
test('from the Moon it only has to separate, turn and wait', () => {
  // A return path as the Moon plan leaves it: far out, falling, its lowest point 30 km high.
  const far = 5e6,
    low = PRIMARY.radius + 30000,
    high = 1.1e7,
    speed = Math.sqrt(2 * PRIMARY.mu * (1 / far - 1 / (low + high))),
    across = Math.sqrt((2 * PRIMARY.mu * low * high) / (low + high)) / far,
    f = capsule('lunar-expedition', 3, f =>
      place(
        f,
        PRIMARY,
        new T.Vector3(0, far, 0),
        new T.Vector3(0, -Math.sqrt(speed ** 2 - across ** 2), across)
      )
    ),
    p = new CapsuleLanding();
  try {
    p.start(f, {target: null, touchdown: 0.7});
    assert.equal(p.rest, null);
    const r = flyLanding(f, p);
    assert.ok(r.state === 'complete' && !r.broken, JSON.stringify(r));
    assert.ok(p.spent < 0.1);
  } finally {
    f.dispose();
  }
});
test('refuses without a parachute, with one that is too small, without Δv and for a place on the Moon', () => {
  const refusal = (f, target = null) => {
    try {
      CapsuleLanding.plan(f, {target, touchdown: 0.7});
      return '';
    } catch (e) {
      return e.message;
    } finally {
      f.dispose();
    }
  };
  assert.match(refusal(capsule('launcher', 2, f => orbit(f, PRIMARY, 120000))), /パラシュートがありません/);
  assert.match(
    refusal(
      capsule('returner', 2, f => orbit(f, PRIMARY, 120000)),
      {body: 'moon', latitude: 0, longitude: 0}
    ),
    /目標地点はモナカです/
  );
  const dry = capsule('returner', 2, f => orbit(f, PRIMARY, 120000));
  for (const id of dry.fuel.keys()) dry.fuel.set(id, 0);
  assert.match(refusal(dry), /Δvが足りない/);
  const polar = capsule('returner', 2, f => orbit(f, PRIMARY, 120000));
  polar.fuel.forEach((v, id) => polar.fuel.set(id, v * 0.1));
  assert.match(
    refusal(polar, ground(PRIMARY, 40, 0)),
    /Δvが足りません：軌道面が目標からずれているので（いちばん近い通過で 40.\d°）、向きを変えて降りるのに 約[\d,]+ m\/s 要ります（予備を除いた残り [\d,]+ m\/s）/
  );
});
test('the stages it leaves are counted on a copy: the craft itself is untouched', () => {
  const f = capsule('returner', 2, f => orbit(f, PRIMARY, 120000)),
    parts = f.parts.length,
    fuel = [...f.fuel];
  try {
    const plan = returnStages(f);
    assert.equal(plan.presses, 1);
    assert.ok(plan.speed > 4 && plan.speed < 8 && plan.capsule.mass < 1000 && plan.capsule.kick > 0);
    assert.equal(f.parts.length, parts);
    assert.deepEqual([...f.fuel], fuel);
  } finally {
    f.dispose();
  }
});
test('A path that would pass Oboro by is led into its air with a small push, straight from the way there', () => {
  const f = new Flight(preset('lunar-return'), 'orbit', 1000),
    rp = OBORO.radius + 400e3,
    v = Math.sqrt(850 ** 2 + (2 * OBORO.mu) / rp),
    // Four hours before its lowest point.
    at = keplerDrift(new T.Vector3(0, rp, 0), new T.Vector3(0, 0, v), OBORO.mu, -4 * 3600);
  place(f, OBORO, at.position, at.velocity);
  const {plan} = CapsuleLanding.plan(f, {target: null});
  assert.ok(plan.burn && plan.burn.deltaV.length() < 60, plan.burn?.deltaV.length() + ' m/s');
  assert.ok(plan.forecast);
});
