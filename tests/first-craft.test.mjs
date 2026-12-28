// The craft one gets by doing what the hall says next, part by part at the places it marks: each is finished, and does
// what it is for. A step that somebody has done his own way is not asked for again.
import test from 'node:test';
import assert from 'node:assert/strict';
import {preset, spec} from '../dist/catalog.js';
import {KINDS, hallOf, kindOf, nextPart, opensBelow} from '../dist/first-craft.js';
import {PRIMARY} from '../dist/bodies.js';
import {chuteStays, guidePrompt} from '../dist/flight-guide.js';
import {HARD} from '../dist/flight-lesson.js';
import {flightPrompt} from '../dist/flight-prompt.js';
import {touchdownSpeed} from '../dist/heat-clock.js';
import {stagePlan} from '../dist/staging.js';
import {presentAttitude} from '../dist/steered-attitude.js';
import {fly, follow} from './support/hall-craft.mjs';

/** The hint on the screen, from what the flight shows of itself. */
function hint(f, maxAltitude) {
  const o = f.orbit,
    onGround = f.landed || !!f.telemetry.groundContact,
    launch = flightPrompt({
      started: f.started,
      landed: onGround,
      crashed: f.crashed,
      controllable: true,
      throttle: f.throttle,
      thrust: f.parts.some(p => spec(p).thrust),
      braked: false,
      touch: false
    });
  if (launch || !o) return launch;
  const next = stagePlan(f.parts).find(s => s.stage === f.stage + 1),
    states = [...f.chutes.values()].map(c => c.status),
    thrusting = (f.telemetry.engineForce?.length() ?? 0) > 1;
  return guidePrompt({
    rocket: f.rocketAxes,
    fromHome: true,
    started: f.started,
    onGround,
    crashed: f.crashed,
    controllable: true,
    altitude: o.altitude,
    vertical: o.vertical,
    apoapsis: o.apoapsis,
    periapsis: o.periapsis,
    speed: f.telemetry.surfaceSpeed,
    thrusting,
    engineReady: thrusting,
    powerless: !thrusting,
    throttled: f.throttle === 0,
    tilt: 0,
    reachesOrbit: false,
    nextStage: next ? next.actions.filter(a => a.effective).map(a => a.kind) : [],
    chute: states.some(s => s === 'reefed' || s === 'open')
      ? 'open'
      : states.includes('armed')
        ? 'armed'
        : 'stowed',
    chuteStays: chuteStays(f.parts, f.stage),
    maxAltitude
  });
}
test('the rocket, flown as the hints say, goes to space, lets go what is below and comes home whole', () => {
  const parts = follow('rocket');
  assert.equal(parts.filter(p => spec(p).wing).length, 4);
  // One press each: the engine, what is below the capsule, the parachute.
  const stageOf = type => parts.find(p => p.type === type).stage;
  assert.deepEqual([stageOf('engine'), stageOf('decoupler'), stageOf('parachute')], [0, 1, 2]);
  assert.ok(touchdownSpeed(parts, PRIMARY) < HARD);
  fly(parts, 'land', f => {
    const said = [];
    let top = 0,
      down = 0;
    for (let t = 0; t < 1500 && down < 6; t += 1 / 60) {
      if (Math.round(t * 60) % 30 === 0) {
        const {key, text} = hint(f, top) ?? {key: ''};
        if (/^(Z|Space)$/.test(key) && text !== said.at(-1)) said.push(text);
        if (key === 'Z') f.throttle = 1;
        else if (key === 'Space') f.stageNext();
      }
      f.step(1 / 60);
      top = Math.max(top, f.orbit.altitude);
      // Not at the first touch: what it breaks shows a moment later.
      if (t > 20 && f.telemetry.groundContact) down += 1 / 60;
    }
    assert.ok(top > 70000, String(top));
    assert.deepEqual(said, [
      'スロットル全開',
      'エンジン点火',
      '帰り道：下の段を切り離す',
      'パラシュートを用意（安全な高さで自動でひらきます）'
    ]);
    assert.ok(down >= 6 && !f.crashed);
    assert.deepEqual(f.failureEvents, []);
    assert.equal(f.parts.length, 2, 'the capsule and its parachute');
  });
});
test('the plane takes off by the stick alone and climbs', () => {
  fly(follow('plane'), 'runway', f => {
    f.throttle = 1;
    f.stageNext();
    f.brake = false;
    let off = null;
    for (let t = 0; t < 60; t += 1 / 60) {
      const v = f.telemetry.surfaceSpeed ?? 0;
      f.step(1 / 60, {pitch: v > 45 && presentAttitude(f).pitch < 9 ? -1 : 0});
      if (off === null && t > 3 && !f.telemetry.groundContact) off = t;
      if (off !== null && t - off > 20) break;
    }
    assert.ok(off !== null && f.orbit.altitude > 100, `${off} ${f.orbit.altitude}`);
    assert.equal(f.failureEvents.length, 0);
    assert.ok(Math.abs(presentAttitude(f).roll) < 15);
  });
});
test('the car drives and turns; the ship floats, goes and turns', () => {
  fly(follow('car'), 'runway', f => {
    f.brake = false;
    for (let i = 0; i < 60; i++) f.step(1 / 60);
    for (let i = 0; i < 120; i++) f.step(1 / 60, {drive: 1});
    assert.ok(f.telemetry.surfaceSpeed > 3 && f.telemetry.contacts === 4);
    const before = presentAttitude(f).heading;
    for (let i = 0; i < 90; i++) f.step(1 / 60, {yaw: -1});
    assert.ok(presentAttitude(f).heading - before > 5);
  });
  fly(follow('ship'), 'water', f => {
    for (let i = 0; i < 300; i++) f.step(1 / 60);
    f.throttle = 0.5;
    f.stageNext();
    for (let i = 0; i < 900; i++) f.step(1 / 60);
    assert.ok(f.telemetry.surfaceSpeed > 5, String(f.telemetry.surfaceSpeed));
    const before = presentAttitude(f).heading;
    for (let i = 0; i < 300; i++) f.step(1 / 60, {yaw: -0.4});
    assert.ok(Math.abs(presentAttitude(f).heading - before) > 5 && !f.crashed);
  });
});
test('it goes on by what is there', () => {
  assert.equal(nextPart('rocket', []).id, 'pod');
  // A nose of an aircraft stood up in the hall of the rockets commands as well; its tip carries nothing.
  const nose = [
      {
        id: 'n',
        type: 'shapedBody',
        shape: nextPart('plane', []).shape,
        p: [0, 5, 0],
        r: [0, 0, 0],
        parent: null,
        stage: 0
      }
    ],
    next = nextPart(kindOf(nose, 'vab'), nose);
  assert.equal(next.id, 'chute');
  assert.equal(next.at, null, 'no place is pointed at where there is none');
  assert.ok(opensBelow(nose), 'and there is room below');
  for (const [name, kind] of [
    ['sport-jet', 'plane'],
    ['first-rocket', 'rocket'],
    ['research-ship', 'ship']
  ])
    assert.equal(nextPart(kind, preset(name)), null, name + ' lacks nothing');
  assert.deepEqual([...KINDS].map(hallOf), ['vab', 'sph', 'sph', 'sph']);
});
