import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {preset} from '../dist/catalog.js';
import {MOON, PRIMARY, bodyState} from '../dist/celestial.js';
import {groundPicked, pickGround, pickingGround} from '../dist/landing-map.js';
import {centerOfMass} from '../dist/center-of-mass.js';
import {advanceChain} from '../dist/chain-flight.js';
import {Flight} from '../dist/core.js';
import {burntAside, givePlansBack, plansAside, setPlansAside} from '../dist/landing-plans.js';
import {addLater, planCount, startChain} from '../dist/maneuver-chain.js';
import {createManeuverNode} from '../dist/maneuver-node.js';
import {maneuverPreview} from '../dist/maneuver.js';
import {loadFlight, saveFlight} from '../dist/flight-save.js';
import {landingHere, landingSettings, setLanding} from '../dist/lander-settings.js';
import {
  landingPhase,
  landingRows,
  landingWait,
  landingWarpRefusal,
  pilotForecast
} from '../dist/landing-readout.js';
import {RocketLanding} from '../dist/rocket-landing.js';
import {pointBelow, pointDistance, pointFromUnit, pointUnit, validPoint} from '../dist/surface-point.js';
import {flyLanding, ground, orbit, place} from './fixtures/landing.mjs';
const STAGES = {lander: 1, 'lunar-surface-expedition': 3, launcher: 2};
function craft(kind, start) {
  const f = new Flight(preset(kind), 'moon-orbit');
  for (let i = 0; i < STAGES[kind]; i++) f.stageNext();
  start(f);
  return f;
}
const from = (r, v) => f => place(f, MOON, new T.Vector3(...r), new T.Vector3(...v));
function lands(kind, start, target, name, {miss = 30, seconds = 8} = {}) {
  const f = craft(kind, start),
    p = new RocketLanding();
  try {
    p.start(f, {target, touchdown: 0.7});
    const told = p.forecast,
      place = pointFromUnit('moon', told.place),
      began = f.universalTime,
      r = flyLanding(f, p),
      said = name + ': ' + JSON.stringify({...r, here: r.here, spent: p.spent, told: told.deltaV});
    assert.equal(r.state, 'complete', said);
    assert.ok(r.landed && !r.broken, said);
    assert.ok(r.touch < 1.2, said);
    assert.ok(r.tilt < 3, said);
    // What was said before the first burn is what happened: the place, the Δv and the time.
    assert.ok(r.from(target ?? place) < miss, said + ' off ' + r.from(target ?? place));
    assert.ok(Math.abs(p.spent - told.deltaV) < 6, said);
    assert.ok(Math.abs(r.seconds - (told.touchdown - began)) < seconds, said);
  } finally {
    f.dispose();
  }
}
test('from a low orbit: near here, at a target ahead and at one far off the orbit', () => {
  lands('lander', f => orbit(f, MOON, 15000), null, 'near');
  lands('lunar-surface-expedition', f => orbit(f, MOON, 15000), ground(MOON, 0, 150), 'ahead');
  lands('lander', f => orbit(f, MOON, 50000), ground(MOON, 45, -60), '45° north, on the night side');
});
test('from an ellipse, a falling arc, a steep fall and a flyby coming from the planet', () => {
  const low = MOON.radius + 20000,
    high = MOON.radius + 300000;
  lands(
    'launcher',
    from([0, low, 0], [0, 0, Math.sqrt((2 * MOON.mu * high) / (low * (low + high)))]),
    ground(MOON, 0, 100),
    'ellipse'
  );
  lands('lander', from([0, low, 0], [0, 50, 450]), ground(MOON, 3, 32), 'arc');
  lands('lunar-surface-expedition', from([0, MOON.radius + 3000, 0], [0, -60, 120]), null, 'steep');
  const far = MOON.radius + 1500000,
    speed = Math.sqrt((2 * MOON.mu) / far + 250 ** 2);
  lands(
    'lander',
    from([0, far, 0], [0, -speed * Math.cos(0.16), speed * Math.sin(0.16)]),
    ground(MOON, 20, 120),
    'flyby',
    {seconds: 15}
  );
});
test('refuses beforehand with its numbers: Δv, thrust, reach, the wrong body', () => {
  const ask = (kind, change, target = null, start = f => orbit(f, MOON, 15000)) => {
    const f = craft(kind, start);
    try {
      change(f);
      assert.throws(
        () => RocketLanding.plan(f, {target, touchdown: 0.7}),
        e => ((ask.said = e.message), true)
      );
      return ask.said;
    } finally {
      f.dispose();
    }
  };
  const little = f => f.fuel.forEach((v, id) => f.fuel.set(id, v * 0.12)),
    [, need, left] = /必要 約([\d,]+) m\/s・残り ([\d,]+) m\/s/.exec(ask('lander', little));
  assert.ok(Number(need) > 580 && Number(need) < 680 && Number(left) < Number(need), need + '/' + left);
  assert.match(
    ask('lander', f => f.fuel.forEach((v, id) => f.fuel.set(id, v * 0.137))),
    /必要 約\d+ m\/s＋予備 2\d m\/s・残り 6\d\d m\/s/
  );
  const weak = f => {
    for (const p of f.parts) if (p.type === 'engine') p.thrustLimit = 0.09;
  };
  assert.match(ask('lander', weak), /推力が足りません（モナカの地表での推力重量比 0\.\d+/);
  assert.match(
    ask('lander', () => {}, ground(MOON, 0, 60), from([0, MOON.radius + 3000, 0], [0, -60, 120])),
    /^このまま落ちる所から [\d,]+ km 離れていて、ここからは届きません$/
  );
  assert.match(
    ask('lander', () => {}, null, from([0, MOON.radius + 400, 0], [0, -160, 60])),
    /地表までに止まれません（高度 \d+ m・17\d m\/s）/
  );
  assert.match(
    ask('lander', () => {}, ground(PRIMARY, 0, 0)),
    /目標地点はラムネです。いまはモナカの近くにいます/
  );
  const home = new Flight(preset('lander'), 'orbit');
  try {
    home.stageNext();
    home.step(1 / 120, {});
    assert.throws(() => RocketLanding.plan(home, {target: null, touchdown: 0.7}), /パラシュート/);
  } finally {
    home.dispose();
  }
});
test('stopped in the middle of the braking it goes on: to the target, or to where the craft still can', () => {
  for (const [wait, diverted] of [
    [1, false],
    [5, true]
  ]) {
    const f = craft('lander', f => orbit(f, MOON, 15000)),
      p = new RocketLanding(),
      target = ground(MOON, 0, 150),
      settings = {target, touchdown: 0.7};
    let stopped = null;
    try {
      p.start(f, settings);
      flyLanding(f, p, {
        each: (f, p) => {
          if (stopped === null && p.phase === 'brake' && p.time < 25) {
            stopped = f.universalTime;
            p.stop('cancelled', '停止ボタン');
            assert.equal(f.throttle, 0);
            assert.ok(f.sas && f.sasMode === 'hold');
          }
        }
      });
      for (let i = 0; i < wait * 120; i++) f.step(1 / 120, {});
      p.start(f, settings, true);
      assert.equal(p.diverted, diverted);
      const r = flyLanding(f, p);
      assert.ok(r.landed && !r.broken && r.touch < 1.2, JSON.stringify(r));
      if (!diverted) assert.ok(r.from(target) < 30);
    } finally {
      f.dispose();
    }
  }
});
test('an attitude key held in the coast, the braking and the last metres leaves the landing possible', () => {
  for (const [phase, ready] of [
    ['coast', () => true],
    ['brake', p => p.time < 20],
    ['final', () => true]
  ]) {
    const f = craft('lunar-surface-expedition', f => orbit(f, MOON, 15000)),
      p = new RocketLanding();
    let since = null;
    try {
      p.start(f, {target: null, touchdown: 0.7});
      const r = flyLanding(f, p, {
        each: (f, p) => {
          if (since === null && p.phase === phase && ready(p)) since = f.universalTime;
          const held = since !== null && f.universalTime - since < 1;
          return {manual: held, input: held ? {pitch: 1} : {}};
        }
      });
      assert.ok(r.landed && !r.broken, phase + ' ' + JSON.stringify(r));
    } finally {
      f.dispose();
    }
  }
});
test('a rocket on a hop at home comes down on its engine, tail first through the air', () => {
  for (const [seconds, target] of [
    [25, null],
    [40, ground(PRIMARY, (600 / PRIMARY.radius) * (180 / Math.PI), 0)]
  ]) {
    const f = new Flight(preset('hopper'), 'land'),
      p = new RocketLanding();
    try {
      f.stageNext();
      f.throttle = 1;
      f.sasMode = 'radial';
      for (let i = 0; i < seconds * 120; i++) f.step(1 / 120, {});
      p.start(f, {target, touchdown: 0.7});
      const r = flyLanding(f, p);
      assert.ok(r.landed && !r.broken && r.touch < 1.5 && r.tilt < 3, JSON.stringify(r));
      if (target) assert.ok(r.from(target) < 60, String(r.from(target)));
    } finally {
      f.dispose();
    }
  }
});
test('the prediction converges: it never moves away from where the craft comes down', () => {
  const f = craft('lander', f => orbit(f, MOON, 15000)),
    p = new RocketLanding(),
    told = [];
  let last = -Infinity;
  try {
    p.start(f, {target: ground(MOON, 0, 150), touchdown: 0.7});
    const r = flyLanding(f, p, {
      each: (f, p) => {
        if (f.universalTime - last < 5) return;
        last = f.universalTime;
        const {place, touchdown} = pilotForecast(p);
        told.push([pointDistance(place, p.target), touchdown]);
      }
    });
    assert.ok(told.length > 10);
    for (const [miss, time] of told) {
      assert.ok(miss < 60, 'predicted ' + miss + ' m off');
      assert.ok(Math.abs(time - told[0][1]) < 4, 'time moved ' + (time - told[0][1]));
    }
    assert.ok(r.landed);
  } finally {
    f.dispose();
  }
});
test('its words, rows, waits and warp refusals follow the phase', () => {
  const f = craft('lander', f => orbit(f, MOON, 15000)),
    p = new RocketLanding(),
    phases = new Set();
  try {
    p.start(f, {target: ground(MOON, 0, 150), touchdown: 0.7});
    let counted = null;
    flyLanding(f, p, {
      each: (f, p) => {
        const {phase, next} = landingPhase(p, f),
          wait = landingWait(p, f);
        if (!p.slewing) phases.add(phase);
        assert.ok(next.length > 3, phase);
        if (p.phase === 'coast' && !p.turning && p.event > f.universalTime) {
          assert.equal(wait.event, '減速噴射まで');
          assert.ok(Math.abs(wait.eventIn - (p.event - f.universalTime)) < 1e-6);
          counted ??= p.event;
        }
        if (p.phase === 'brake' || p.phase === 'burn') {
          assert.equal(wait, null);
          assert.match(landingWarpRefusal(p, f, 10), /4倍まで/);
          assert.equal(landingWarpRefusal(p, f, 4), '');
        }
        if (p.phase === 'brake' && counted) {
          assert.ok(Math.abs(counted - f.universalTime) < 4 || counted < f.universalTime);
          counted = null;
        }
      }
    });
    for (const name of [
      '降下を始める噴射待ち',
      '降下を始める噴射',
      '減速噴射まで慣性飛行',
      '減速噴射',
      '最終降下'
    ])
      assert.ok(phases.has(name), name + ' of ' + [...phases]);
    const rows = landingRows(f, null);
    assert.deepEqual(
      rows.map(r => r[0]),
      [
        // It stands on the ground by now.
        '着地点（いまいる所）',
        '着地点のようす',
        '目標からのずれ',
        '着地までの時間',
        'Δv 必要 / 残り',
        '対地高度',
        '対地速度 水平 / 鉛直'
      ]
    );
  } finally {
    f.dispose();
  }
});
test('places on the ground: units, distances, the vessel below, bad values', () => {
  for (const p of [ground(MOON, 12, -170), ground(PRIMARY, -80, 45)]) {
    const back = pointFromUnit(p.body, pointUnit(p));
    assert.ok(Math.abs(back.latitude - p.latitude) < 1e-9 && Math.abs(back.longitude - p.longitude) < 1e-9);
  }
  const pad = new Flight(preset('hopper'), 'land', 5000);
  try {
    assert.ok(pointDistance(pointBelow(pad.pos, 5000, 'planet'), ground(PRIMARY, 0, 0)) < 1);
  } finally {
    pad.dispose();
  }
  assert.equal(validPoint({body: 'moon', latitude: 10, longitude: 190}).longitude, -170);
  for (const bad of [
    null,
    {},
    {body: 'sun', latitude: 0, longitude: 0},
    {body: 'moon', latitude: 91, longitude: 0},
    {body: 'moon', latitude: NaN, longitude: 0}
  ])
    assert.equal(validPoint(bad), null);
});
test('a target at another body is none where the craft is, and stands again there', () => {
  const f = craft('lander', f => orbit(f, MOON, 15000));
  try {
    const target = ground(MOON, 5, 6);
    setLanding(f, {target, touchdown: 1.1});
    assert.deepEqual(landingHere(f), {target, touchdown: 1.1});
    const there = f.pos.clone();
    f.pos.copy(bodyState(PRIMARY, f.universalTime).position).add(new T.Vector3(0, PRIMARY.radius + 90000, 0));
    assert.deepEqual(landingHere(f), {target: null, touchdown: 1.1});
    assert.deepEqual(landingSettings(f).target, target);
    f.pos.copy(there);
    assert.deepEqual(landingHere(f).target, target);
  } finally {
    f.dispose();
  }
});
test('the target and the touchdown speed are saved with the vessel; older saves and other builds do without', () => {
  const f = craft('lander', f => orbit(f, MOON, 15000));
  try {
    assert.ok(!('landing' in saveFlight(f)));
    const asked = {target: ground(MOON, 5, 6), touchdown: 1.1};
    setLanding(f, asked);
    assert.throws(() => setLanding(f, {target: null, touchdown: 30}), /接地速度/);
    const saved = saveFlight(f),
      back = loadFlight(structuredClone(saved));
    assert.deepEqual(landingSettings(back), asked);
    back.dispose();
    for (const bad of [
      5,
      {target: null, touchdown: 99},
      {target: {body: 'moon', latitude: 1e9, longitude: 0}, touchdown: 1}
    ])
      assert.throws(() => loadFlight({...structuredClone(saved), landing: bad}), /不正/);
    const old = structuredClone(saved);
    delete old.landing;
    const plain = loadFlight(old);
    assert.equal(landingSettings(plain).target, null);
    plain.dispose();
  } finally {
    f.dispose();
  }
});
test('the next press on the ground is the target, once; giving up answers with nothing', () => {
  const got = [];
  pickGround(p => got.push(p));
  assert.ok(pickingGround());
  groundPicked(ground(MOON, 1, 2));
  assert.ok(!pickingGround());
  groundPicked(ground(MOON, 3, 4));
  pickGround(p => got.push(p));
  pickGround(null);
  assert.deepEqual(got, [ground(MOON, 1, 2), null]);
});
test('planned burns are set aside for the landing and come back: as they were, or worked out anew', () => {
  const f = craft('lander', f => orbit(f, MOON, 30000));
  try {
    const at = centerOfMass(f),
      now = f.universalTime,
      plan = (wait, dv) =>
        createManeuverNode(maneuverPreview(at, f.vel, {universalTime: now + wait}, dv, now, 2), f.time);
    startChain(f, plan(600, 20));
    addLater(f, 1, plan(1500, 5), {
      at: 'after',
      after: 900,
      burn: {prograde: 5, normal: 0, radial: 0}
    });
    const first = f.maneuver;
    assert.equal(setPlansAside(f), 2);
    assert.equal(planCount(f), 0);
    assert.equal(f.maneuver, null);
    assert.equal(plansAside(f), 2);
    // Stopped before it burnt anything: the very same plans.
    assert.equal(givePlansBack(f), 2);
    assert.equal(f.maneuver, first);
    assert.equal(plansAside(f), 0);
    setPlansAside(f);
    f.vel.multiplyScalar(0.98);
    burntAside(f, 11);
    assert.equal(givePlansBack(f), 2);
    assert.equal(advanceChain(f).kind, 'next');
    assert.ok(f.maneuver && f.maneuver.universalTime > f.universalTime);
    assert.ok(Math.abs(Math.hypot(...f.maneuver.impulse) - 20) < 0.5, 'its Δv, on the new orbit');
    assert.equal(planCount(f), 2);
  } finally {
    f.dispose();
  }
});
