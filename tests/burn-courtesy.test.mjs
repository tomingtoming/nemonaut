// Warp before planned burns: one stop before a burn flown by hand and no lock afterwards; with the automatic
// burn the limits stand and name themselves.
import test from 'node:test';
import assert from 'node:assert/strict';
import {BurnCourtesy, COURTESY_LEAD} from '../dist/burn-courtesy.js';
import {ascentWarpRefusal, burnWarpRefusal} from '../dist/warp-refusal.js';
import {physicalWarpStop} from '../dist/physics-clock.js';
import {advanceCoastFleet} from '../dist/coast-flight.js';
import {Flight} from '../dist/core.js';
import {preset} from '../dist/catalog.js';
import {raiseTime} from '../dist/ascent-estimate.js';

test('fast time stops once before the ignition, then runs on past the burn', () => {
  const courtesy = new BurnCourtesy(),
    f = {universalTime: 0, maneuver: {universalTime: 1000, complete: false}},
    ignition = () => 990 - f.universalTime;
  assert.equal(courtesy.budget(f, ignition), 990 - COURTESY_LEAD);
  f.universalTime = 940;
  assert.equal(courtesy.budget(f, ignition), 0, 'due');
  courtesy.announce(f, ignition);
  assert.equal(courtesy.budget(f, ignition), Infinity, 'not again');
  f.universalTime = 1500;
  assert.equal(courtesy.budget(f, ignition), Infinity);
  // Another plan has a stop of its own; one that is overdue already has none.
  f.maneuver = {universalTime: 3000, complete: false};
  assert.equal(
    courtesy.budget(f, () => 1490),
    1430
  );
  f.maneuver = {universalTime: 1400, complete: false};
  assert.equal(
    courtesy.budget(f, () => -110),
    Infinity
  );
  assert.equal(physicalWarpStop({...f, maneuver: {universalTime: 1400}}, false, false), '');
});
test('the automatic burn names the time left and the level it allows', () => {
  assert.equal(burnWarpRefusal(null, 1000), '');
  assert.equal(burnWarpRefusal(91, 1000), '');
  assert.match(burnWarpRefusal(80, 10), /4倍まで.*点火まで 1分 20秒/);
  assert.equal(burnWarpRefusal(80, 4), '');
  assert.match(burnWarpRefusal(44, 2), /向きが定まるまで.*点火まで 0分 44秒/);
  // Pointed and steady it may run on, up to ten seconds before the ignition.
  assert.equal(burnWarpRefusal(44, 4, true), '');
  assert.match(burnWarpRefusal(44, 10, true), /4倍まで/);
  assert.match(burnWarpRefusal(9, 2, true), /点火の直前/);
  assert.match(burnWarpRefusal('burning', 2), /噴射中/);
  assert.equal(burnWarpRefusal('burning', 1), '');
});
test('the ascent refuses fast time while it burns, and only the rails in its coast', () => {
  assert.equal(ascentWarpRefusal(null, 1000), '');
  assert.equal(ascentWarpRefusal('powered', 4), '');
  assert.match(ascentWarpRefusal('powered', 10), /4倍まで/);
  assert.equal(ascentWarpRefusal('coast', 50), '');
  assert.match(ascentWarpRefusal('coast', 100), /50倍まで/);
});
test('the coast on rails runs past overdue plans and plans that had their stop', () => {
  const f = new Flight(preset('orbital-tug'), 'orbit', 100);
  try {
    f.maneuver = {universalTime: 220, time: 120, complete: false};
    const seen = new Set();
    let result = advanceCoastFleet(f, 300, {maxSteps: 10000, passed: plan => seen.has(plan)});
    assert.equal(result.reason, '予定噴射の直前');
    seen.add(f.maneuver);
    result = advanceCoastFleet(f, 300, {maxSteps: 10000, passed: plan => seen.has(plan)});
    assert.equal(result.reason, null);
    assert.equal(result.advanced, 300);
    result = advanceCoastFleet(f, 300, {maxSteps: 10000, passed: () => false});
    assert.equal(result.advanced, 300, 'overdue');
  } finally {
    f.dispose();
  }
});
test('the raising burn is timed ahead by flying it: it counts down with the clock', async () => {
  const {AscentSession} = await import('../dist/ascent-session.js'),
    {ascentReadout} = await import('../dist/ascent-status.js'),
    f = new Flight(preset('launcher'), 'land'),
    ascent = new AscentSession(),
    seen = [];
  try {
    ascent.start(f, {altitude: 100000, inclination: 0});
    for (let i = 0; ascent.owner && ascent.pilot.phase !== '遠点へ慣性飛行'; i++) {
      ascent.step(f, 1 / 60);
      f.step(1 / 60);
      if (i % 600 === 0 && ascent.pilot?.phase === '遠点上昇') {
        const [, m, s] = /(\d+)分 (\d+)秒/.exec(ascentReadout(ascent.pilot, f, 100000).next);
        seen.push([f.universalTime, Number(m) * 60 + Number(s)]);
      }
    }
    assert.ok(seen.length > 8);
    for (const [at, left] of seen)
      assert.ok(Math.abs(at + left - f.universalTime) < 4, `${left} s said, ${f.universalTime - at} s left`);
  } finally {
    f.dispose();
  }
  assert.equal(
    raiseTime({radius: 700000, vertical: 0, horizontal: 2290, acceleration: 10, exhaust: 3000}, 90000),
    0,
    'already there'
  );
});
