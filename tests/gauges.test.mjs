// The weight on board and the air about the craft, as the instruments say them.
import test from 'node:test';
import assert from 'node:assert/strict';
import '../dist/examples.js';
import '../dist/sample-craft.js';
import {airReading, airShare, hectopascal} from '../dist/air-scale.js';
import {AZUKI, MOON, OBORO, PRIMARY, SUN} from '../dist/bodies.js';
import {preset} from '../dist/catalog.js';
import {Flight} from '../dist/core.js';
import {felt, mostFelt} from '../dist/felt.js';
import {markAfter, STAYS} from '../dist/gauges-ui.js';
import {part, tetherReading} from '../dist/tether.js';
import {WorldRuntime} from '../dist/world-runtime.js';
import {ringShip} from './fixtures/tether.mjs';
import {lightShip} from './fixtures/light.mjs';
import {advanceLight} from '../dist/light-cruise.js';

const STEP = 1 / 120;
const flown = (parts, place, height) => {
  const f = new Flight(parts, place, height),
    w = new WorldRuntime(f);
  return {
    f,
    w,
    run(seconds, each = () => {}) {
      for (let t = 0; t < seconds; t += STEP) {
        w.step(STEP, {});
        each();
      }
    }
  };
};
test('1 on the pad, the thrust and the drag on the way up, 0 on an orbit', () => {
  const {f, run} = flown(preset('rocket'), 'land');
  assert.ok(Math.abs(felt(f).weight - 1) < 0.01, 'before the first step');
  run(4);
  assert.ok(Math.abs(felt(f).weight - 1) < 0.01, String(felt(f).weight));
  assert.ok(mostFelt(f) < 1.1, 'to be set down on the pad is no peak: ' + mostFelt(f));
  f.throttle = 1;
  f.stageNext();
  run(35);
  // The same as the flight's own sum of forces, which knows no gravity in it.
  const own = () => f.telemetry.force.length() / f.stats.mass / 9.81;
  for (let i = 0; i < 5; i++) {
    run(1);
    assert.ok(Math.abs(felt(f).weight - own()) < 0.02, felt(f).weight + ' and ' + own());
  }
  assert.ok(felt(f).weight > 1.3 && !felt(f).hangs);
  // The engine off: the air holds it back, and whoever is on board hangs in the belts.
  f.throttle = 0;
  run(2);
  assert.ok(felt(f).hangs && felt(f).weight > 0.05 && Math.abs(felt(f).weight - own()) < 0.03);
  assert.ok(mostFelt(f) > 1.4);
  f.dispose();
  const up = flown(preset('orbiter'), 'orbit', 100000);
  up.f.throttle = 0;
  up.f.sas = false;
  up.run(3);
  assert.ok(felt(up.f).weight < 0.005, String(felt(up.f).weight));
  assert.ok(felt(up.f, true).weight < 1e-9);
  up.f.dispose();
});
test('a craft that turns on its cables feels at its instrument what the cables’ own says, on rails too', () => {
  const {f, w, run} = flown(ringShip(), 'orbit', 1000000);
  f.throttle = 0;
  run(0.1);
  part(f, 0.5);
  run(400);
  const r = tetherReading(f);
  assert.equal(r.phase, 'steady');
  assert.ok(Math.abs(felt(f).weight - r.weight) < 0.005, felt(f).weight + ' and ' + r.weight);
  assert.equal(felt(f).hangs, false);
  w.coast(600);
  assert.ok(Math.abs(felt(f, true).weight - tetherReading(f).weight) < 0.005);
  f.dispose();
});
test('fast time on rails: 1 on the ground, and what came before leaves no knock behind', () => {
  const {f, w, run} = flown(preset('rocket'), 'land');
  run(6);
  const before = mostFelt(f);
  assert.ok(f.landed);
  w.coast(3600);
  assert.ok(Math.abs(felt(f, true).weight - 1) < 0.01, String(felt(f, true).weight));
  run(1);
  assert.ok(Math.abs(felt(f).weight - 1) < 0.02 && mostFelt(f) < before + 0.05);
  f.dispose();
});
test('to look at it changes nothing of the flight', () => {
  const one = flown(preset('rocket'), 'land'),
    two = flown(preset('rocket'), 'land');
  for (const {f, run} of [one, two]) {
    f.throttle = 1;
    f.stageNext();
    run(8, f === one.f ? () => felt(f) : undefined);
  }
  assert.deepEqual(one.f.pos.toArray(), two.f.pos.toArray());
  assert.deepEqual(one.f.vel.toArray(), two.f.vel.toArray());
  one.f.dispose();
  two.f.dispose();
});
test('the mark stays at the highest for some seconds and then comes down', () => {
  let m = markAfter(null, 1, 0);
  m = markAfter(m, 6, 100);
  assert.equal(markAfter(m, 1, 100 + STAYS).at, 6);
  const falling = markAfter(m, 1, 100 + STAYS + 350);
  assert.ok(falling.at > 1 && falling.at < 6);
  assert.equal(markAfter(m, 1, 100 + STAYS + 5000).at, 1);
  assert.equal(markAfter(m, 7, 200).at, 7);
});
test('the air: full at the ground of each world, even steps for even shares, none where there is none', () => {
  for (const [body, ground] of [
    [PRIMARY, 1013],
    [AZUKI, 25],
    [OBORO, 3000]
  ]) {
    const at = h => airReading(body, h, 0);
    assert.equal(at(0).share, 1, body.id);
    assert.ok(Math.abs(at(0).pressure / 100 / ground - 1) < 0.02, body.id + ' ' + at(0).pressure);
    let last = 1;
    for (let h = 1000; h < body.atmosphereTop; h += 1000) {
      const {share} = at(h);
      assert.ok(share <= last && share >= 0);
      last = share;
    }
    // Half way up there is still something to see of it.
    assert.ok(at(body.atmosphereTop / 2).share > 0.2 && at(body.atmosphereTop / 2).share < 0.8, body.id);
    assert.deepEqual(at(body.atmosphereTop), {pressure: 0, share: 0, push: 0, pushShare: 0});
  }
  for (const body of [MOON, SUN]) assert.equal(airReading(body, 10, 100).pressure, 0);
  assert.equal(airShare(10, 100), 0.8);
  // 300 m/s at the ground push with half the pressure there.
  const fast = airReading(PRIMARY, 0, 300);
  assert.ok(Math.abs(fast.push - 0.5 * 1.225 * 300 ** 2) < 600);
  assert.deepEqual([101325, 5420, 61, 2, 0.4].map(hectopascal), [
    '1,013',
    '54.2',
    '0.61',
    '0.02',
    '0.01 未満'
  ]);
});
test('a drive that pushes with light is felt the same whether the flight is stepped or on rails', () => {
  const {f, w, run} = flown(lightShip(), 'orbit', 1000);
  f.stageNext();
  f.throttle = 1;
  run(5);
  const stepped = felt(f).weight;
  assert.ok(stepped > 0.5, String(stepped));
  assert.ok(Math.abs(felt(f, true).weight / stepped - 1) < 0.02, felt(f, true).weight + ' and ' + stepped);
  // Lighter by what it burns, it is felt more; the rails run with the throttle shut for a moment, and that is not seen.
  f.omega.set(0, 0, 0);
  const done = advanceLight(
    f,
    300,
    {maxSteps: 64},
    (s, o) => w.coast(s, o),
    dt => w.step(dt, {})
  );
  assert.ok(done.advanced > 0, done.reason);
  assert.ok(felt(f, true).weight >= stepped * 0.99);
  f.dispose();
});
