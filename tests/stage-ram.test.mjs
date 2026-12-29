// A stage let go while it still pushes strikes the one above, crushes it and blows it up; whoever does it right never
// notices that it could.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {AscentSession} from '../dist/ascent-session.js';
import {preset, spec} from '../dist/catalog.js';
import {Flight} from '../dist/core.js';
import {examples} from '../dist/examples.js';
import {fleet} from '../dist/fleet.js';
import {flightOutcome} from '../dist/flight-result.js';
import {loadFlight, saveFlight} from '../dist/flight-save.js';
import {orbitCapability} from '../dist/orbit-capability.js';
import {burntShare, crushedShare} from '../dist/stage-ram.js';
import {burningWarning, nextDropBurns} from '../dist/still-burning.js';
import {resolveVesselCollisions, VESSEL_COLLISION} from '../dist/vessel-collision.js';

const events = f => [
    ...new Map(
      fleet(f)
        .flatMap(v => v.failureEvents)
        .map(e => [e.id, e])
    ).values()
  ],
  // What the ground does to a stage that falls is another matter.
  rams = f => events(f).filter(e => e.origin);
/** The craft `seconds` into its automatic ascent, given back at this throttle. */
function climbing(kind, seconds, throttle, parts = preset(kind)) {
  const f = new Flight(parts, 'land'),
    s = new AscentSession();
  s.start(f, {altitude: 80000, inclination: 0});
  for (let i = 0; i < seconds * 120; i++) {
    s.step(f, 1 / 120);
    f.step(1 / 120);
  }
  s.stop();
  f.throttle = throttle;
  for (let i = 0; i < 6; i++) f.step(1 / 120);
  return f;
}
const run = (f, seconds) => {
  for (let i = 0; i < seconds * 120; i++) f.step(1 / 120);
};
test('staged at 80 % thrust the lower stage crushes the upper one within seconds, and it explodes; the capsule comes through', () => {
  const f = climbing('crew-launcher', 60, 0.8);
  try {
    assert.equal(nextDropBurns(f), 'liquid');
    assert.match(burningWarning(f, false), /噴射中 · 燃えつきるまで待つ.*先にX/);
    const start = f.universalTime;
    f.stageNext();
    run(f, 4);
    const told = rams(f).sort((a, b) => a.time - b.time),
      bang = told.find(e => e.effect === 'fuel-burst');
    assert.equal(told[0].origin.by, 'stage');
    assert.ok(told[0].time - start > 0.2, 'first it is pressed');
    assert.ok(
      told.some(e => spec({type: e.type}).thrust),
      'the bell gives'
    );
    assert.ok(bang && bang.time - start < 3.5, 'and then it blows up: ' + (bang?.time - start));
    assert.ok(
      told.some(e => e.origin.blast),
      'which takes along what is near'
    );
    assert.ok(f.parts.some(p => p.type.startsWith('capsule')) && !f.failureDynamics);
    // The record survives a save, and the card names the cause.
    const saved = saveFlight(f),
      back = loadFlight(structuredClone(saved));
    assert.deepEqual(back.failureEvents, f.failureEvents);
    back.dispose();
    const own = [...f.failureEvents].sort((a, b) => a.time - b.time)[0],
      card = flightOutcome({
        crashed: true,
        failure: own,
        settled: null,
        flew: true,
        reached: new Set(),
        maxAltitude: 9000,
        time: 65,
        chute: true,
        chuteUsed: false
      });
    assert.match(card.lines[0], /切り離した段が追突しました/);
    // Down safely all the same, it is told what happened, and how to do it next time.
    const home = flightOutcome({
      crashed: false,
      failure: null,
      lost: {...own, origin: {by: 'stage', blast: true}},
      settled: 'land',
      flew: true,
      reached: new Set(),
      maxAltitude: 15000,
      time: 480,
      chute: true,
      chuteUsed: true
    });
    assert.equal(home.kind, 'landed');
    assert.ok(
      home.lines.some(l => /燃料タンクが爆発/.test(l)) && home.wishes.some(w => /推力を0%/.test(w.how))
    );
  } finally {
    f.dispose();
  }
});
test('at 10 % it only leans on it: nothing has given way after two seconds', () => {
  const f = climbing('crew-launcher', 60, 0.1);
  try {
    f.stageNext();
    run(f, 2);
    assert.deepEqual(rams(f), []);
  } finally {
    f.dispose();
  }
});
test('boosters let go at full thrust strike the core or each other; motors in the decouplers throw them clear', () => {
  const parts = preset('booster-launcher'),
    plain = parts.map(p => (p.type === 'radialDecouplerPush' ? {...p, type: 'radialDecoupler'} : p));
  for (const [craft, bangs] of [
    [plain, true],
    [parts, false]
  ]) {
    const f = climbing('booster-launcher', 48, 1, craft);
    try {
      f.stageNext();
      run(f, 3);
      assert.equal(
        rams(f).some(e => e.effect === 'fuel-burst'),
        bangs
      );
    } finally {
      f.dispose();
    }
  }
});
const LAUNCHERS = [
  ...Object.keys(examples).filter(
    k => examples[k][3] === 'land' && orbitCapability(preset(k), 'land')?.verdict === 'enough'
  ),
  ...['launcher', 'atlas', 'asparagus', 'lunar-expedition', 'tug-launcher']
];
for (const [name, dt] of LAUNCHERS.flatMap(k => [
  [k, 1 / 120],
  ...(k === 'crew-launcher' ? [[k, 1 / 30]] : [])
]))
  test(`${name} by its autopilot, ${Math.round(1 / dt)} steps a second: every stage leaves without a scratch`, () => {
    const f = new Flight(preset(name), 'land'),
      s = new AscentSession();
    let crushed = 0,
      burnt = 0,
      seen = 0;
    try {
      s.start(f, {altitude: 80000, inclination: 0});
      for (let i = 0; i < 700 / dt && s.owner; i++) {
        s.step(f, dt);
        f.step(dt);
        for (const child of f.detached.slice(seen))
          assert.ok(
            !child.lastThrust || child.parts.some(p => p.type === 'escapeTower'),
            'nothing is let go that still pushes'
          );
        seen = f.detached.length;
        if (seen && i % 4 === 0)
          for (const v of fleet(f))
            for (const p of v.parts) {
              crushed = Math.max(crushed, crushedShare(p));
              burnt = Math.max(burnt, burntShare(p));
            }
      }
      assert.equal(s.state, 'complete', s.message);
      assert.deepEqual(rams(f), []);
      assert.ok(crushed < 0.1 && burnt < 0.7, `crushed ${crushed}, burnt ${burnt}`);
    } finally {
      f.dispose();
    }
  });
test('the halves of the fairing, let go above the thick air under thrust, clear the rocket', () => {
  const f = new Flight(preset('fairing-launcher'), 'land'),
    s = new AscentSession();
  try {
    s.start(f, {altitude: 80000, inclination: 0});
    for (let i = 0; i < 300 * 120 && !(f.orbit?.altitude > 40000); i++) {
      s.step(f, 1 / 120);
      f.step(1 / 120);
    }
    s.stop();
    f.throttle = 1;
    f.stageNext();
    run(f, 6);
    assert.equal(f.detached.length, 2);
    assert.deepEqual(events(f), []);
  } finally {
    f.dispose();
  }
});
test('what only stands on another is never crushed: stages let go on the pad, and an ascent stage on its lander', () => {
  for (const [kind, place, presses] of [
    ['crew-launcher', 'land', 0],
    ['moon-expedition', 'land', 0]
  ]) {
    const f = new Flight(preset(kind), place);
    try {
      run(f, 2);
      // Let go by hand, no engine lit.
      const joint = f.parts.find(
        p => spec(p).decoupler && p.shape?.kind === 'shell' && f.parts.some(q => q.parent === p.id)
      );
      f.started = true;
      f.separateRoots([joint]);
      run(f, 8);
      assert.deepEqual(rams(f), [], kind + presses);
    } finally {
      f.dispose();
    }
  }
  const f = new Flight(preset('moon-lander'), 'moon-surface');
  try {
    run(f, 4);
    f.throttle = 0;
    f.stageNext();
    f.stageNext();
    f.throttle = 1;
    let burnt = 0;
    for (let i = 0; i < 20 * 120; i++) {
      f.step(1 / 120);
      for (const v of fleet(f)) for (const p of v.parts) burnt = Math.max(burnt, burntShare(p));
    }
    assert.ok(f.orbit.altitude > 100, 'the ascent stage flies: ' + f.orbit.altitude);
    assert.deepEqual(rams(f), []);
    assert.ok(burnt < 0.7, 'the stage left behind is singed, no more: ' + burnt);
  } finally {
    f.dispose();
  }
});
test('two that overlap when they are let go may keep that overlap, and are solid beyond it', () => {
  const a = new Flight(preset('orbiter'), 'orbit'),
    b = new Flight(preset('orbiter'), 'orbit'),
    axis = new T.Vector3(1, 0, 0).applyQuaternion(a.q),
    dt = 1 / 120;
  try {
    a.sas = b.sas = false;
    a.detached.push(b);
    b.q.copy(a.q);
    b.omega.copy(a.omega);
    b.pos.copy(a.pos).addScaledVector(axis, 1.15);
    b.vel.copy(a.vel);
    // (The hulls stand 0.1 m in each other.)
    assert.equal(resolveVesselCollisions([a, b], dt).length, 0, 'at rest in each other');
    b.pos.addScaledVector(axis, 0.05);
    b.vel.copy(a.vel).addScaledVector(axis, 1);
    assert.equal(resolveVesselCollisions([a, b], dt).length, 0, 'it slides out');
    b.pos.addScaledVector(axis, -0.05);
    b.vel.copy(a.vel).addScaledVector(axis, -1);
    assert.equal(resolveVesselCollisions([a, b], dt).length, 1, 'and does not come in again');
  } finally {
    a.dispose();
  }
});
test('sixty pieces about a craft cost little', () => {
  const f = new Flight(preset('crew-launcher'), 'orbit');
  try {
    for (let i = 0; i < 60; i++) {
      const v = new Flight([{...preset('crew-launcher')[5], id: 'w' + i, parent: null}], 'orbit');
      v.universalTime = f.universalTime;
      v.failureDynamics = v.crashed = true;
      v.pos.copy(f.pos).add(new T.Vector3(8 * Math.cos(i), 8 * Math.sin(i), (i % 7) - 3));
      v.vel.copy(f.vel);
      f.detached.push(v);
    }
    const all = fleet(f);
    resolveVesselCollisions(all, 1 / 120);
    const from = process.cpuUsage().user;
    for (let i = 0; i < 60; i++) resolveVesselCollisions(all, 1 / 120);
    const ms = (process.cpuUsage().user - from) / 60e3;
    console.log('sixty pieces:', ms.toFixed(2), 'ms a step');
    assert.ok(ms < 6, ms + ' ms a step');
  } finally {
    f.dispose();
    VESSEL_COLLISION.onContact = null;
  }
});
