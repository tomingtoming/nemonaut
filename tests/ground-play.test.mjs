// What a rover, a boat and a submarine need that a rocket does not: time that passes beside a parked craft, a
// view from behind, a depth that is kept, and what the two observations of a site compare.
import test from 'node:test';
import assert from 'node:assert/strict';
import {Quaternion, Vector3} from 'three';
import {Flight} from '../dist/core.js';
import {PARTS, preset} from '../dist/catalog.js';
import {StandingWarp, standingRefusal, warpRefusal} from '../dist/warp-refusal.js';
import {advanceCoastFleet, isParked} from '../dist/coast-flight.js';
import {loadFlight, saveFlight} from '../dist/flight-save.js';
import {setPartAction} from '../dist/part-actions.js';
import {powerTotals} from '../dist/power.js';
import {inertialToFixed, surfaceOrientation} from '../dist/surface-frame.js';
import {bodyUp} from '../dist/celestial.js';
import {chaseOffset, groundTurn, wayAhead} from '../dist/chase-view.js';
import {followDive, greatestDepth, waterDepth} from '../dist/dive-record.js';
import {situation} from '../dist/flight-situation.js';
import {flightOutcome} from '../dist/flight-result.js';
import {recoveryResult} from '../dist/recovery-result.js';
import {dayAndNight} from '../dist/day-night.js';
import {DELIVERY_SITE} from '../dist/delivery-sites.js';
import {stagePlan} from '../dist/staging.js';

const settle = (kind, environment, time = 0) => {
  const f = new Flight(preset(kind), environment, time);
  for (let i = 0; i < 240; i++) f.step(1 / 120);
  return f;
};
test('a craft at rest may be warped where it stands; a touchdown under warp ends the warp once', () => {
  const craft = {},
    warp = new StandingWarp();
  assert.equal(warp.update(craft, 4, false, false), false, 'flying');
  assert.equal(warp.update(craft, 4, true, true), false, 'down under 4×: the warp ends');
  assert.equal(warp.update(craft, 1, true, true), true, 'and may be raised again from 1×');
  assert.equal(warp.update(craft, 1000, true, true), true);
  assert.equal(warp.update(craft, 1000, true, false), true, 'the jitter of the solver does not end it');
  assert.equal(warp.update(craft, 1000, false, false), false);
  assert.equal(warp.update({}, 50, true, true), true, 'another craft that stood already');
  const ground = {
    ...{docking: false, burn: '', ascent: '', autopilot: false, altitude: 0, floor: 70000},
    ...{throttle: 0, keys: false, crashed: false, touch: false}
  };
  assert.equal(warpRefusal({...ground, floor: -Infinity}), '');
  assert.match(warpRefusal({...ground, ground: standingRefusal(true, 3.2, true, false)}), /3\.2 m\/s · B/);
  assert.match(warpRefusal({...ground, ground: standingRefusal(false, 0, true, false)}), /高度 70 km/);
});
test('time beside a landed craft passes on the rails as it does at 1×, for it and for the craft in orbit', () => {
  // Sunset at the pad falls into the span.
  const f = new Flight(preset('courier'), 'land', 5020);
  let slow, fast, orbiter;
  try {
    for (let i = 0; i < 360; i++) f.step(1 / 120);
    orbiter = new Flight(preset('orbiter'), 'orbit', f.universalTime);
    orbiter.sas = false;
    f.detached.push(orbiter);
    f.step(1 / 120);
    assert.ok(isParked(f));
    for (const id of f.observations.keys()) assert.ok(setPartAction(f, id, 'observation', true));
    slow = loadFlight(saveFlight(f));
    fast = loadFlight(saveFlight(f));
    for (let i = 0; i < 300 * 120; i++) slow.step(1 / 120);
    for (let left = 300; left > 1e-6;) {
      const r = advanceCoastFleet(fast, Math.min(left, 1000 / 60));
      assert.equal(r.reason, null);
      left -= r.advanced;
    }
    const ground = v => inertialToFixed(v.pos, v.universalTime);
    assert.ok(ground(fast).distanceTo(ground(f)) < 1e-3, 'it does not move');
    assert.ok(ground(fast).distanceTo(ground(slow)) < 1e-3);
    assert.ok(
      Math.abs(powerTotals(fast.parts, fast.charge).stored - powerTotals(slow.parts, slow.charge).stored) <
        0.5
    );
    assert.ok(Math.abs(fast.loopTemperature - slow.loopTemperature) < 0.05);
    assert.ok(fast.detached[0].pos.distanceTo(slow.detached[0].pos) < 0.1);
    assert.ok(isParked(fast));
  } finally {
    for (const v of [f, slow, fast]) v?.dispose();
  }
});
test('the view from behind looks where a rover, an aircraft and a boat go; a rocket has none', () => {
  for (const [kind, environment] of [
    ['courier', 'land'],
    ['rover', 'land'],
    ['plane', 'runway'],
    ['boat', 'water'],
    ['sub', 'water']
  ]) {
    const f = settle(kind, environment);
    try {
      const up = bodyUp(f.pos, f.universalTime);
      let ahead = wayAhead(f);
      assert.ok(ahead && Math.abs(ahead.dot(up)) < 1e-9, kind);
      const nose = new Vector3(0, 0, 1).applyQuaternion(f.q);
      assert.ok(ahead.dot(nose) > 0.95, kind + ' looks along its nose');
      // Turned about the vertical the view turns with it.
      const turn = new Quaternion().setFromAxisAngle(up, 2);
      f.q.premultiply(turn);
      assert.ok(wayAhead(f).angleTo(ahead.applyQuaternion(turn)) < 0.02, kind);
      ahead = wayAhead(f);
      const eye = chaseOffset(20, up, ahead, environment === 'water');
      assert.ok(Math.abs(eye.length() - 20) < 1e-9 && eye.dot(ahead) < -19 && eye.dot(up) > 2, kind);
    } finally {
      f.dispose();
    }
  }
  const rocket = settle('rocket', 'land');
  assert.equal(wayAhead(rocket), null);
  rocket.dispose();
});
test('the view of a craft on the ground stays with the ground, that of a craft in orbit among the stars', () => {
  const rover = settle('rover', 'land');
  assert.ok(groundTurn(rover, 100).angleTo(surfaceOrientation(100)) < 1e-9);
  assert.equal(groundTurn(rover, 0), null);
  rover.dispose();
  const orbiter = settle('orbiter', 'orbit');
  assert.equal(groundTurn(orbiter, 100), null);
  orbiter.dispose();
});
test('the greatest depth of a dive is kept, saved, told, and refused where a file made it up', () => {
  const f = settle('sub', 'water');
  let back;
  try {
    assert.equal(situation(f), '水上');
    followDive(f);
    assert.equal(greatestDepth(f), 0, 'its draught is no dive');
    assert.equal('maxDepth' in saveFlight(f), false);
    const up = bodyUp(f.pos, f.universalTime);
    f.pos.addScaledVector(up, -1526);
    assert.ok(Math.abs(waterDepth(f) - 1526) < 2);
    assert.equal(situation(f), '潜航中');
    followDive(f);
    f.pos.addScaledVector(up, 1526);
    followDive(f);
    const saved = saveFlight(f);
    assert.ok(Math.abs(saved.maxDepth - 1526) < 2);
    back = loadFlight(saved);
    assert.equal(greatestDepth(back), saved.maxDepth);
    for (const maxDepth of [-1, NaN, 1e9, '5', null])
      assert.throws(() => loadFlight({...structuredClone(saved), maxDepth}), String(maxDepth));
    const result = recoveryResult({...saved, state: saved.state}, f.universalTime, [], {getItem: () => null});
    assert.match(result.figures[0].join(' '), /最大深度 1,52\d m/);
    assert.ok(!result.figures.some(([name]) => name === '最高高度'));
  } finally {
    f.dispose();
    back?.dispose();
  }
  const input = {
    ...{crashed: false, failure: null, craft: 'aircraft', settled: 'water', flew: true, reached: new Set()},
    ...{maxAltitude: 0.2, maxDepth: 1526, time: 1546, chute: false, chuteUsed: false}
  };
  const outcome = flightOutcome(input);
  assert.equal(outcome.title, '浮上成功！');
  assert.deepEqual(outcome.figures, [
    ['最大深度', '1,526 m'],
    ['飛行時間', '25分46秒']
  ]);
  assert.match(flightOutcome({...input, maxDepth: 0}).figures[0].join(' '), /最高高度 0 m/);
});
test('a rover drives and does not fly', () => {
  const f = settle('rover', 'land');
  try {
    assert.equal(situation(f), '着地');
    f.brake = false;
    for (let i = 0; i < 240; i++) f.step(1 / 120, {drive: 1});
    assert.equal(situation(f), '走行中');
  } finally {
    f.dispose();
  }
});
test('the first Space sets the station of the courier down', () => {
  const first = stagePlan(preset('courier')).find(s => s.stage === 0);
  assert.ok(first.actions.some(a => PARTS[a.type]?.decoupler || /decoup|separat/.test(a.kind)));
});
test('day and night at a site are what a day flown there gives', () => {
  // Panels up, as the courier sets them down.
  const f = settle('courier', 'land', 0);
  try {
    const {day, night} = dayAndNight(DELIVERY_SITE, f, f.universalTime);
    assert.ok(day.sun > 60 && day.sun < 70 && Math.abs(night.sun + day.sun) < 1);
    assert.equal(night.power, 0);
    let most = 0,
      warm = -Infinity,
      cold = Infinity;
    for (let t = 0; t < 2 * 21600; t += 50) {
      assert.equal(advanceCoastFleet(f, 50).reason, null);
      const {generation, eclipse} = f.telemetry.power;
      most = Math.max(most, generation);
      if (t < 21600) continue;
      if (eclipse) cold = Math.min(cold, f.loopTemperature);
      else warm = Math.max(warm, f.loopTemperature);
    }
    assert.ok(Math.abs(day.power - most) < 0.02, day.power + ' ' + most);
    assert.ok(Math.abs(day.inside - warm) < 0.5, day.inside + ' ' + warm);
    assert.ok(Math.abs(night.inside - cold) < 0.5, night.inside + ' ' + cold);
    const gone = dayAndNight(DELIVERY_SITE, null, 0);
    assert.equal(gone.day.power, null);
    assert.equal(gone.day.inside, null);
  } finally {
    f.dispose();
  }
});
