import {MOON} from '../dist/bodies.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {
  milestonesNow,
  greatest,
  deedText,
  keepMilestone,
  recallMilestones,
  MILESTONES,
  milestoneNews
} from '../dist/flight-milestones.js';
import {flightGoal, guidePrompt} from '../dist/flight-guide.js';
import {flightOutcome} from '../dist/flight-result.js';
import {flightAlerts} from '../dist/flight-prompt.js';
import {openOrbitView} from '../dist/map-site.js';

const home = {
    bodyId: 'planet',
    altitude: 80000,
    periapsis: -4e5,
    apoapsis: 81000,
    surfaceSpeed: 900,
    landed: false,
    crashed: false
  },
  moon = {...home, bodyId: 'moon', periapsis: 80000, apoapsis: Infinity, influence: 2e6};
test('each milestone is proven by the path of the moment', () => {
  assert.deepEqual(milestonesNow({...home, altitude: 69000}), []);
  assert.deepEqual(milestonesNow(home), ['space']);
  assert.deepEqual(milestonesNow({...home, periapsis: 71000}), ['space', 'orbit']);
  assert.deepEqual(milestonesNow(moon), ['space', 'moon-arrival'], 'a pass is no orbit');
  assert.deepEqual(milestonesNow({...moon, apoapsis: 3e6}), ['space', 'moon-arrival'], 'leaves its sphere');
  assert.equal(greatest(new Set(milestonesNow({...moon, apoapsis: 90000}))), 'moon-orbit');
  assert.equal(
    greatest(new Set(milestonesNow({...moon, periapsis: -100, landed: true, surfaceSpeed: 0.1}))),
    'moon-landing'
  );
  assert.deepEqual(milestonesNow({...moon, crashed: true}), []);
  for (const m of MILESTONES) assert.ok(milestoneNews(m));
});
test('a flight keeps its list over a reload, but not over a return to an earlier save', () => {
  const data = new Map(),
    storage = {getItem: k => data.get(k) ?? null, setItem: (k, v) => data.set(k, v)};
  keepMilestone('a', 1000, 'orbit', storage);
  keepMilestone('a', 5000, 'moon-orbit', storage);
  keepMilestone('b', 10, 'space', storage);
  assert.deepEqual(recallMilestones('a', 6000, storage), ['orbit', 'moon-orbit']);
  assert.deepEqual(recallMilestones('a', 4000, storage), ['orbit']);
  for (const bad of ['{', '{"a":1}', '[[1,2,3],["a",0,["nonsense"]]]']) {
    data.set([...data.keys()][0], bad);
    assert.deepEqual(recallMilestones('a', 6000, storage), []);
  }
});
test('the card and the goal name the greatest thing done, not the same line for every flight', () => {
  const base = {
      crashed: false,
      failure: null,
      settled: 'land',
      flew: true,
      reached: new Set(['space']),
      maxAltitude: 97000,
      time: 63799,
      chute: true,
      chuteUsed: true
    },
    hop = flightOutcome(base),
    trip = flightOutcome({
      ...base,
      reached: new Set(['space', 'orbit', 'moon-arrival', 'moon-orbit']),
      maxAltitude: 11824000
    });
  assert.equal(hop.title, '着陸成功！');
  assert.equal(trip.title, 'モナカから帰ってきました！');
  assert.match(trip.lines.join(' '), /モナカを回って、ぶじに帰ってきました！/);
  assert.match(trip.figures.join(' '), /11,824 km.*飛行時間,17時間 43分 19秒/);
  const there = flightOutcome({...base, reached: new Set(MILESTONES), onMoon: MOON});
  assert.equal(there.title, 'モナカに着陸しました！');
  assert.doesNotMatch(there.lines.join(' '), /帰ってきました/);
  assert.notEqual(deedText(new Set(['orbit'])), deedText(new Set(['space'])));
});
const flying = {
  rocket: true,
  aircraft: false,
  fromHome: true,
  backHome: false,
  started: true,
  onGround: false,
  crashed: false,
  controllable: true,
  piloted: false,
  altitude: 68500,
  vertical: 362,
  speed: 1300,
  thrusting: false,
  throttled: true,
  engineReady: true,
  aborted: false,
  tilt: 90,
  apoapsis: 81000,
  periapsis: -470000,
  nextStage: ['separate'],
  chute: 'stowed',
  planned: false,
  maxAltitude: 68500,
  touch: false
};
test('while a planned burn is waited for the hint says to wait, then to burn', () => {
  assert.equal(guidePrompt({...flying, apoapsis: 72000}).key, 'Z', 'without a plan: go on climbing');
  assert.match(guidePrompt(flying).text, /最高点 81 km/, 'high enough: on to the top');
  const waiting = guidePrompt({...flying, planned: true, pending: true, ignitionIn: 39});
  assert.equal(waiting.key, '');
  assert.match(waiting.text, /待つ · 点火まで 39秒/);
  assert.equal(guidePrompt({...flying, planned: true, pending: true, ignitionIn: 0.3}).key, 'Z');
  assert.equal(guidePrompt({...flying, planned: true, between: true}), null, 'between two plans: quiet');
  const falling = {...flying, vertical: -20, reachesOrbit: true, maxAltitude: 69000};
  assert.match(guidePrompt({...falling, pending: true, ignitionIn: 20}).text, /待つ/);
  assert.equal(guidePrompt({...falling, planned: true, between: true}), null);
});
test('a nose the air pushes over is told so, one the pilot leaned is not', () => {
  const climb = {...flying, altitude: 6000, vertical: 230, thrusting: true, throttled: false, tilt: 26};
  assert.match(guidePrompt({...climb, pushedOff: 8}).text, /空気に押されて/);
  assert.match(guidePrompt({...climb, pushedOff: 1}).text, /目標より寝ています/);
});
test('about the Moon the goal line always has something to say', () => {
  const away = {...flying, fromHome: false, moon: 'passing', reached: new Set(['moon-arrival'])};
  for (const path of ['passing', 'orbit', 'falling', 'landed'])
    for (const pending of [false, true])
      for (const touch of [false, true])
        assert.ok(flightGoal({...away, moon: path, pending, touch}).text, path);
  assert.match(flightGoal({...away, moon: 'orbit'}).text, /母星へ帰るマニューバ/);
  assert.match(flightGoal({...away, reached: new Set(['moon-orbit'])}).text, /母星へ帰る/);
  // Burnt for home: the wait has the button of the next moment beside the goal (next-moment.ts).
  assert.equal(flightGoal({...away, vertical: 200, reached: new Set(['moon-orbit'])}).action, null);
  assert.match(flightGoal({...away, moon: 'landed'}).text, /離陸して母星へ帰る/);
  assert.equal(flightGoal({...away, moon: 'orbit', legs: true}).action, 'moon');
  assert.equal(flightGoal({...away, moon: 'orbit'}).action, null, 'no legs, no invitation');
  assert.equal(
    flightGoal({...away, moon: 'orbit', piloted: true, landing: true}).text,
    '目標：モナカに着陸する'
  );
  const homeward = {...flying, reached: new Set(['moon-arrival', 'moon-orbit']), orbited: true};
  for (const periapsis of [22000, 120000])
    assert.equal(flightGoal({...homeward, maxAltitude: 1e7, periapsis}).action, 'home');
  assert.equal(flightGoal({...away, moon: null}), null);
});
test('the heat of the air is a share of the limit, coloured by how near it is', () => {
  const base = {
    started: true,
    landed: false,
    crashed: false,
    thrust: false,
    fuelRatio: 1,
    heat: 'ok',
    stalled: false
  };
  const chip = share => flightAlerts({...base, entry: {share, name: 'コマンドポッド'}})[0];
  assert.equal(chip(0.5).level, 'info');
  assert.equal(chip(0.75).level, 'warn');
  assert.equal(chip(0.93).level, 'danger');
  assert.match(chip(0.75).text, /75%/);
  assert.deepEqual(flightAlerts({...base, entry: null}), []);
});
test('the whole map is never opened edge-on', () => {
  const normal = new T.Vector3(0, 0, 1),
    sight = v => Math.abs(Math.cos(v.pitch) * Math.sin(v.yaw)),
    edge = openOrbitView(normal, {yaw: 0, pitch: 0}, 1.15, 0.4);
  assert.ok(Math.abs(sight(edge) - Math.sin((38 * Math.PI) / 180)) < 1e-9);
  const own = {yaw: 1.3, pitch: 0.2};
  assert.equal(openOrbitView(normal, own, 1.15, 0.4), own, 'a view that shows them stays');
});
