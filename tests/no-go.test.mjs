// A craft that does not do what is asked of it says why; and the first goals of one that does.
import test from 'node:test';
import assert from 'node:assert/strict';
import {whyNoseDown, whyStanding} from '../dist/no-go.js';
import {firstGoal, goalAfter, goalsDone, goalsNow, keepGoals} from '../dist/first-goals.js';
import {flightGoal, guidePrompt} from '../dist/flight-guide.js';
import {flightPrompt} from '../dist/flight-prompt.js';
import {flightOutcome} from '../dist/flight-result.js';

const late = {held: 4, speed: 90, off: {speed: 148, limit: 'nose'}, scrapes: false, tail: false};
test('the stick held back and the nose down: why, and what helps', () => {
  const told = whyNoseDown(late);
  assert.equal(told.id, 'late');
  assert.match(told.text, /約 148 m\/s から/);
  assert.match(told.help, /早く上げたいなら、うしろに水平尾翼を/);
  assert.match(whyNoseDown({...late, tail: true}).help, /水平尾翼を大きく/);
  assert.equal(whyNoseDown({...late, held: 1}), null, 'not at once');
  assert.equal(whyNoseDown({...late, speed: 30}), null, 'nor at a walk');
  assert.equal(whyNoseDown({...late, off: 'none'}).id, 'nolift');
  assert.equal(whyNoseDown({...late, off: 'none', scrapes: true}).id, 'scrapes');
  assert.equal(whyNoseDown({...late, off: {speed: 120, limit: 'lift'}}).id, 'slow');
  assert.equal(whyNoseDown({...late, speed: 150}), null, 'it is about to come up');
  assert.equal(whyNoseDown({...late, off: null}), null);
});
test('the reason stands over the console, with the way back to the hall', () => {
  const run = {
      aircraft: true,
      rocket: false,
      fromHome: true,
      started: true,
      onGround: true,
      controllable: true,
      crashed: false,
      thrusting: true,
      speed: 90,
      liftSpeed: 148,
      maxAltitude: 0
    },
    noGo = whyNoseDown(late).text;
  assert.match(guidePrompt(run).text, /加速中/);
  assert.deepEqual(guidePrompt({...run, noGo}), {key: '', text: noGo, level: 'warn'});
  assert.equal(flightGoal(run).action, null);
  assert.equal(flightGoal({...run, noGo}).action, 'back');
});
test('a car that stands with the drive held says why; before that it is told the keys', () => {
  const stands = {held: 4, brake: false, driven: 2, touching: 4, wheels: 4, power: true};
  assert.match(whyStanding(stands).text, /重さに負けているか/);
  assert.match(whyStanding({...stands, touching: 2}).text, /届いていない車輪/);
  assert.match(whyStanding({...stands, power: false}).text, /電気/);
  assert.match(whyStanding({...stands, driven: 0}).text, /駆動が切れて/);
  assert.equal(whyStanding({...stands, brake: true}), null, 'the brake has its own hint');
  const car = {started: false, landed: true, crashed: false, controllable: true, throttle: 0, thrust: false};
  assert.equal(flightPrompt({...car, car: true}).text, 'W 走る · A D 曲がる · B 止まる');
  assert.equal(flightPrompt({...car, car: true, driven: true}), null);
});
test('up first, then the sea, then home; each goal once', () => {
  const at = {altitude: 3, over: false, shore: 4000, sea: 5500, coast: 4000},
    done = new Set();
  assert.deepEqual(firstGoal('aircraft', at, done), {
    aim: 'high',
    text: '高度1000 mまで上がる',
    left: ' · あと 1000 m'
  });
  assert.deepEqual(goalsNow('aircraft', {...at, altitude: 1200}), ['high']);
  done.add('high');
  assert.equal(firstGoal('aircraft', at, done).text, '南の海の上まで飛ぶ');
  assert.deepEqual(
    goalAfter(done).map(w => w.aim),
    ['sea']
  );
  assert.deepEqual(goalsNow('aircraft', {altitude: 300, over: true, shore: 0}), ['sea']);
  done.add('sea');
  assert.equal(firstGoal('aircraft', at, done), null);
  const air = {aircraft: true, rocket: false, fromHome: true, started: true, onGround: false, maxAltitude: 9};
  assert.match(flightGoal({...air, first: {aim: 'high', text: '高度', left: ''}}).text, /高度/);
  assert.equal(flightGoal({...air, first: null}).runway, true);
  assert.equal(firstGoal('car', at, done).text, '南の海岸まで走る');
  assert.deepEqual(goalsNow('car', {altitude: 0, over: false, shore: 40}), ['coast']);
  const kept = new Map(),
    storage = {getItem: k => kept.get(k) ?? null, setItem: (k, v) => void kept.set(k, v)};
  keepGoals(done, storage);
  assert.deepEqual([...goalsDone(storage)], ['high', 'sea']);
});
test('the result of a first flight names what to try after it', () => {
  const landed = {
    crashed: false,
    failure: null,
    craft: 'aircraft',
    settled: 'land',
    flew: true,
    reached: new Set(),
    maxAltitude: 300,
    time: 90,
    chute: false,
    chuteUsed: false,
    next: goalAfter(new Set())
  };
  assert.deepEqual(
    flightOutcome(landed).wishes.map(w => w.aim),
    ['high']
  );
});
