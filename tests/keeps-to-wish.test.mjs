// The game keeps to what the player is after: distance in the hall, on the pad and in flight, counted one way; and it says
// beforehand what he would find out too late.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {first, second, stubby, third} from './support/far-craft.mjs';
import {fly} from './support/hall-craft.mjs';
import {MOON} from '../dist/bodies.js';
import {preset} from '../dist/catalog.js';
import {roadTurn} from '../dist/chase-view.js';
import {spec} from '../dist/catalog.js';
import {beginTrack, fallAhead, followTrack} from '../dist/fall-ahead.js';
import {reachWords} from '../dist/far-words.js';
import {cureOf, thickened, withCure} from '../dist/fin-cure.js';
import {afterDistance, keepFlight} from '../dist/flight-bests.js';
import {flightGoal, guidePrompt} from '../dist/flight-guide.js';
import {forgetLesson, lessonFor, teach, wasPressed} from '../dist/flight-lesson.js';
import {improve, judge} from '../dist/shot-judge.js';
import {trial} from '../dist/shot-trial.js';
import {bearing} from '../dist/shot-worker.js';
import {deltaVLeft, returnShort} from '../dist/way-home.js';
import {Flight} from '../dist/core.js';

const done = work => {
  for (;;) {
    const next = work.next();
    if (next.done) return next.value;
  }
};
const up = {
  ...{rocket: true, aircraft: false, fromHome: true, started: true, onGround: false, crashed: false},
  ...{controllable: true, piloted: false, altitude: 900, vertical: 80, speed: 120, thrusting: true, tilt: 38},
  ...{apoapsis: 4000, periapsis: -598000, nextStage: [], chute: 'none', planned: false, maxAltitude: 900},
  ...{touch: false, reachesOrbit: false, aim: 'far', farBefore: 502000, leanKey: 'D'}
};
const way = {lean: 45, throttle: 1, now: 1, fast: false};
test('the lean is counted one way, against its target, before the shot and in it', () => {
  assert.deepEqual(guidePrompt({...up, shotWay: way}), {key: 'D', text: 'かたむき 目標 45° · いま 38°'});
  assert.equal(guidePrompt({...up, tilt: 44, shotWay: way}).key, '');
  // Where the air is thick and it is fast, nobody is told to push: that breaks a fin.
  const fast = guidePrompt({...up, shotWay: {...way, fast: true}});
  assert.equal(fast.key, '');
  assert.match(fast.text, /このまま/);
  assert.match(guidePrompt({...up, shotWay: {...way, throttle: 0.6}}).text, /推力 目標 60% · いま 100%$/);
  assert.match(guidePrompt({...up, altitude: 80, tilt: 0, shotWay: way}).text, /^まっすぐ上へ/);
  const pad = {...up, started: false, onGround: true, thrusting: false, maxAltitude: 0};
  assert.equal(
    flightGoal({...pad, shotWay: {...way, throttle: 0.6}}).text,
    '目標：前より遠くへ（502 km） · かたむき 45°、推力 60%'
  );
});
test('after one far shot the game keeps to distance, until something else is taken', () => {
  const map = new Map(),
    store = {getItem: k => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v)};
  assert.equal(afterDistance(null, store), false);
  assert.equal(afterDistance('far', store), true);
  keepFlight('rocket', {distance: 317000}, true, {last: {}, best: {}, thrown: 0}, store);
  assert.equal(afterDistance(null, store), true);
  assert.equal(afterDistance('orbit', store), false);
});
test('a button pressed on the card is done in the hall, once', () => {
  const lesson = {id: 'far', text: '', parts: ['tank']};
  teach(lesson, new Set(['a']), true);
  assert.equal(lessonFor([{id: 'a'}]), lesson);
  assert.equal(wasPressed(), true);
  assert.equal(wasPressed(true), true);
  assert.equal(wasPressed(true), false);
  teach(lesson, new Set(['a']));
  assert.equal(wasPressed(true), false);
  forgetLesson();
});
test('the first figure in the hall is one it surely reaches', () => {
  for (const craft of [first(), second()]) {
    const work = judge(craft),
      {value} = work.next();
    assert.equal(value.rough, true);
    assert.ok(value.best.range > 0 && value.best.range < trial(craft, value.best).range);
    assert.match(reachWords(value), /^遠くへ撃てば \d+0 km 以上（かたむき 20°）· 計算中…$/);
  }
  // Nor does any later one turn out to be too much: with a longer tank, and with a stronger engine too.
  for (const craft of [second(), ...done(improve(first(), 0, true)).map(b => b.parts)]) {
    const told = [],
      work = judge(craft);
    let step = work.next();
    for (; !step.done; step = work.next()) if (step.value) told.push(step.value);
    for (const {best} of told)
      assert.ok(best.range <= step.value.best.range, JSON.stringify([best, step.value.best]));
  }
  // One whose reckoning is no word to give is told nothing until it has flown.
  assert.equal(judge(stubby()).next().value, null);
});
test('a cure for turning over is asked whether it breaks before it is offered', () => {
  const thin = stubby(),
    cure = done(cureOf(thin)),
    tried = [cure, ...thickened(cure)].map(c => withCure(thin, c));
  assert.ok(tried.length > 1 && tried.every(Boolean));
  let said = null;
  done(bearing({id: 1, tried}, a => (said = a)));
  assert.equal(said.id, 1);
  if (said.bears >= 0) assert.equal(trial(tried[said.bears], {lean: 45}).lost, null);
  for (let i = 0; i < (said.bears < 0 ? tried.length : said.bears); i++)
    assert.ok(trial(tried[i], {lean: 45}).lost, 'one passed over does break');
  // The rocket that broke its fins at speed: none of them as it was.
  done(bearing({id: 2, tried: [stubby(), third()]}, a => (said = a)));
  assert.equal(said.bears, 1);
});
test('once the air has hold of it the time to the ground is the time it takes', () => {
  fly(first(), 'land', f => {
    f.throttle = 1;
    f.stageNext();
    f.step(1 / 60);
    beginTrack(f);
    let laid = false;
    const told = [];
    for (let i = 0; i < 60 * 1500 && !f.crashed; i++) {
      const speed = f.telemetry.surfaceSpeed ?? 0,
        lean = new T.Vector3(0, 1, 0).applyQuaternion(f.q).angleTo(f.orbit.r) * (180 / Math.PI);
      if (speed > 60 && lean >= 42) laid = true;
      f.step(1 / 60, !laid && speed > 60 ? {yaw: 0.5} : {});
      if (i % 600) continue;
      followTrack(f);
      const now = f.lastThrust ? null : fallAhead(f);
      if (now?.sure && f.orbit.altitude < 12000) told.push({at: f.time, left: now.time});
    }
    assert.ok(told.length > 5);
    for (const {at, left} of told) {
      const true_ = f.time - at;
      assert.ok(Math.abs(left - true_) < 0.15 * true_ + 5, `${at}: ${left} for ${true_}`);
    }
  });
});
test('a car that floats is told why nothing happens, with a way back', () => {
  const car = {...up, rocket: false, car: true, aim: null, first: null, onGround: false, floating: true};
  const said = flightGoal(car);
  assert.equal(said.text, '水の上では、車輪は効きません');
  assert.equal(said.action, 'back');
});
test('the view behind a car turns as far as the car has turned', () => {
  const parts = preset('scout-rover'),
    f = new Flight(parts, 'land');
  try {
    for (let i = 0; i < 240; i++) f.step(1 / 120);
    const {ahead} = roadTurn(f, null);
    assert.ok(ahead);
    assert.equal(roadTurn(f, ahead.clone()).turn, 0);
    const upward = f.pos.clone().sub(f.orbit.center).normalize();
    f.q.premultiply(new T.Quaternion().setFromAxisAngle(upward, 0.2));
    assert.ok(Math.abs(roadTurn(f, ahead).turn - 0.2) < 0.01);
  } finally {
    f.dispose();
  }
});
test('before it leaves for Monaka a craft that could not come home from there is told what it lacks', () => {
  const f = new Flight(preset('crew-launcher'), 'orbit');
  try {
    const have = deltaVLeft(f),
      lack = returnShort(f, MOON, have);
    assert.ok(lack > 100 && lack < 1500, String(lack));
    assert.equal(returnShort(f, MOON, have - lack - 1), null);
    const probe = {parts: f.parts.filter(p => !spec(p).parachute)};
    assert.equal(returnShort(Object.assign(Object.create(f), probe), MOON, have), null);
  } finally {
    f.dispose();
  }
});
