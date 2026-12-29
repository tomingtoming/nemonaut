// For one who shoots a rocket as far as it goes: the distance by the way it flew, beside the flight before; where it comes
// down; and what would carry it farther.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {follow as proposals, fly} from './support/hall-craft.mjs';
import {spec} from '../dist/catalog.js';
import {reshape} from '../dist/reshape.js';
import {trial} from '../dist/shot-trial.js';
import {downrange, follow, trackFrom} from '../dist/downrange.js';
import {beginTrack, comeSoFar, fallAhead, followTrack} from '../dist/fall-ahead.js';
import {AFTER_DISTANCE, formerFlights, isBest, keepFlight} from '../dist/flight-bests.js';
import {flightOutcome} from '../dist/flight-result.js';
import {lessonOf} from '../dist/flight-lesson.js';
import {flightGoal, guidePrompt} from '../dist/flight-guide.js';
import {nextPart} from '../dist/first-craft.js';
import {bodyOrbitState} from '../dist/celestial.js';
import {surfaceFoot} from '../dist/orbit-plan.js';
import {PRIMARY} from '../dist/bodies.js';

/** The newcomer's rocket: the hall's proposals without the parachute, its tank so many times as long. */
const rocket = (times = 1) => {
  const parts = proposals('rocket').filter(p => !spec(p).parachute),
    tank = parts.find(p => p.shape?.kind === 'body');
  return times === 1 ? parts : reshape(parts, tank.id, {...tank.shape, length: tank.shape.length * times});
};
const R = PRIMARY.radius,
  at = degrees => new T.Vector3(0, Math.cos((degrees * Math.PI) / 180), Math.sin((degrees * Math.PI) / 180)),
  way = (...degrees) => {
    const track = trackFrom(at(degrees[0]));
    for (const d of degrees) follow(track, at(d));
    return downrange(track, at(degrees.at(-1)), R) / R / (Math.PI / 180);
  };
test('the distance is that of the way flown: beyond the far side it goes on growing, and coming back it shrinks', () => {
  const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-3, a + ' ' + b);
  near(way(0, 20, 60, 89), 89);
  near(way(0, 60, 120, 179, 200, 262), 262);
  near(way(0, 60, 120, 200, 300, 359, 380), 380);
  near(way(0, 60, 100, 60, 20), 20);
  near(way(0, 20, 5, -30), 30);
  // A little to the side of the far point it is the same.
  const track = trackFrom(at(0));
  for (let d = 0; d <= 230; d += 5)
    follow(
      track,
      at(d)
        .add(new T.Vector3(0.04 * Math.sin(d / 40), 0, 0))
        .normalize()
    );
  assert.ok(Math.abs(downrange(track, at(230), R) / R - (230 * Math.PI) / 180) < 0.05);
});
test('the estimate of a shot agrees with the flight, and so does the point where it falls', () => {
  for (const [times, lean] of [
    [1, 45],
    [1.6, 45]
  ]) {
    const parts = rocket(times),
      reckoned = trial(parts, {lean});
    fly(parts, 'land', f => {
      f.throttle = 1;
      f.stageNext();
      f.step(1 / 60);
      beginTrack(f);
      let leant = false,
        ahead = null;
      for (let i = 0; i < 60 * 2000 && !f.crashed; i++) {
        const nose = new T.Vector3(0, 1, 0).applyQuaternion(f.q),
          turn = !leant && f.telemetry.surfaceSpeed > 60;
        if (turn && nose.angleTo(f.orbit.r) > (lean * Math.PI) / 180) leant = true;
        f.step(f.orbit.altitude > 75000 ? 1 / 20 : 1 / 60, turn && !leant ? {yaw: 0.5} : {});
        if (i % 60 === 0) followTrack(f);
        if (!ahead && f.time > 60 && f.lastThrust === 0) ahead = fallAhead(f);
      }
      const {distance, beyond} = comeSoFar(f);
      assert.equal(beyond, false);
      assert.ok(Math.abs(reckoned.range / distance - 1) < 0.15, reckoned.range + ' for ' + distance);
      assert.ok(Math.abs(ahead.distance / distance - 1) < 0.15, ahead.distance + ' for ' + distance);
    });
  }
});
test('the arc on the map ends on the ground, on the way down', () => {
  const o = bodyOrbitState(
      PRIMARY.radius ? new T.Vector3(0, 30000, 0) : null,
      new T.Vector3(0, 300, 900),
      0,
      PRIMARY
    ),
    foot = surfaceFoot(o);
  assert.ok(Math.abs(foot.length() - R) < 1);
  // Ahead of it, not behind.
  assert.ok(foot.clone().normalize().dot(o.relativeVelocity) > 0);
  assert.equal(surfaceFoot({...o, periapsis: 1000}), null);
});
const kept = () => {
  const map = new Map();
  return {getItem: k => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v)};
};
const shotCard = {
  ...{crashed: true, settled: null, flew: true, reached: new Set(), craft: 'rocket'},
  ...{failure: {type: 'capsule', cause: 'impact', speed: 180}, maxAltitude: 251000, distance: 780000},
  ...{fastest: 1900, last: 180, time: 1000, chute: false, chuteUsed: false, design: true, tank: true}
};
test('beside the figures stands the flight before, and the best so far; with the player, by kind of craft', () => {
  const store = kept();
  assert.deepEqual(formerFlights('rocket', store), {last: {}, best: {}, thrown: 0});
  let former = formerFlights('rocket', store);
  keepFlight('rocket', {distance: 337000, height: 99000, speed: 148}, true, former, store);
  // The card of one flight shown twice counts once.
  keepFlight('rocket', {distance: 337000, height: 99000, speed: 148}, true, former, store);
  former = formerFlights('rocket', store);
  assert.equal(former.thrown, 1);
  const beside = Object.fromEntries(
    flightOutcome({...shotCard, former}).figures.map(([name, , note]) => [name, note])
  );
  assert.equal(beside['出発点からの距離'], 'これまでで一番遠い · 前回 337 km');
  assert.equal(beside['最高高度'], 'これまでで一番高い · 前回 99 km');
  assert.equal(beside['最後の速さ'], 'これまでで一番速い · 前回 148 m/s');
  assert.equal(beside['飛行時間'], undefined);
  keepFlight('rocket', {distance: 780000, height: 251000, speed: 180}, true, former, store);
  keepFlight(
    'rocket',
    {distance: 500000, height: 90000, speed: 29},
    true,
    formerFlights('rocket', store),
    store
  );
  former = formerFlights('rocket', store);
  assert.equal(former.thrown, 3);
  const again = flightOutcome({...shotCard, distance: 600000, former}).figures.find(([n]) => /距離/.test(n));
  assert.equal(again[2], '前回 500 km · 自己最高 780 km');
  assert.equal(isBest('distance', 781000, former), false, 'the same again');
  assert.deepEqual(formerFlights('aircraft', store).last, {});
  keepFlight('rocket', {height: 80000}, false, former, store);
  assert.equal(formerFlights('rocket', store).thrown, 0);
  assert.equal(
    formerFlights('rocket', {getItem: () => '{"rocket":{"last":7,"best":{"height":"x"}}}'}).thrown,
    0
  );
});
test('beyond the far side the card says so, and the hall keeps the distance', () => {
  assert.match(flightOutcome({...shotCard, beyond: true}).lines.join(), /星の裏側をこえた先/);
  assert.doesNotMatch(flightOutcome(shotCard).lines.join(), /裏側/);
  const lesson = lessonOf(
    {
      ...{rocket: false, flew: true, failure: {type: 'capsule', cause: 'impact', speed: 180}},
      ...{chuteUsed: false, maxAltitude: 251000, mass: 5000, thrown: {distance: 780000, before: 337000}}
    },
    null
  );
  assert.deepEqual([lesson.id, lesson.text], ['far', '780 km 先に当たりました（その前は 337 km）']);
});
const up = {
  ...{rocket: true, aircraft: false, fromHome: true, backHome: false, started: false, onGround: true},
  ...{
    crashed: false,
    controllable: true,
    piloted: false,
    altitude: 0,
    vertical: 0,
    speed: 0,
    thrusting: false
  },
  ...{tilt: 0, apoapsis: 0, periapsis: -600000, nextStage: [], chute: 'none', planned: false, maxAltitude: 0},
  ...{touch: false, reachesOrbit: false, aim: null}
};
test('after a far shot the pad offers a farther one; taken, it says where this one goes', () => {
  assert.equal(AFTER_DISTANCE, 1);
  const pad = flightGoal({...up, farBefore: 780000});
  assert.deepEqual([pad.text, pad.offer], ['たとえば：前より遠くへ（780 km）', 'far']);
  const flying = {
    ...up,
    started: true,
    onGround: false,
    altitude: 90000,
    maxAltitude: 90000,
    farBefore: 780000
  };
  assert.equal(
    flightGoal({...flying, aim: 'far', ahead: 812000}).text,
    '目標：前より遠くへ（780 km） · このままなら 約 812 km 先'
  );
  assert.equal(flightGoal({...up, farBefore: 780000, passed: a => a === 'far'}).offer, 'space');
  assert.equal(flightGoal({...up, aim: 'space', farBefore: 780000}).text, '目標：宇宙へ行く（高度70 km）');
});
test('who points it the way it falls, or lets it fall, is not told how one comes home', () => {
  const down = {
    ...{...up, started: true, onGround: false, orbited: false, altitude: 90000, maxAltitude: 251000},
    ...{vertical: -900, airIn: 100, retroOff: 180, powerless: true, tail: 'engine'}
  };
  assert.match(guidePrompt(down).text, /逆行/);
  assert.equal(guidePrompt({...down, sas: 'prograde'}), null);
  assert.equal(guidePrompt({...down, shot: true}), null);
  const low = {...down, airIn: undefined, altitude: 9000, apoapsis: 9000};
  assert.equal(guidePrompt(low), null, 'without fuel no engine slows it');
  assert.match(guidePrompt({...low, powerless: false}).text, /エンジンで減速/);
  const lies = {...up, unfed: true};
  assert.match(guidePrompt(lies).text, /火がつきません/);
  assert.equal(guidePrompt({...lies, flown: true, started: false}), null);
});
test('a part that is turned down is passed over, with what serves only beside it', () => {
  const pod = proposals('rocket').slice(0, 1);
  assert.equal(nextPart('rocket', pod).id, 'chute');
  assert.equal(nextPart('rocket', pod, new Set(['chute'])).id, 'tank');
});
