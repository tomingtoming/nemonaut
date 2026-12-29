// What a flight has shown of its craft: said with its figure and beside the flight before, and what is offered for it helps.
import test from 'node:test';
import assert from 'node:assert/strict';
import {spec} from '../dist/catalog.js';
import {follow, putOn} from './support/hall-craft.mjs';
import {PRIMARY} from '../dist/bodies.js';
import {weightOf} from '../dist/craft-figures.js';
import {forgetLesson, HARD, learnFrom, lessonFinding, lessonFor, lessonOf} from '../dist/flight-lesson.js';
import {foresee} from '../dist/foresight.js';
import {nextPart} from '../dist/first-craft.js';
import {touchdownSpeed} from '../dist/heat-clock.js';
import {stagePerformance} from '../dist/resources.js';
import {everReached, keepMilestone, recallMilestones} from '../dist/flight-milestones.js';
import {centerGuidance} from '../dist/center-facilities.js';
import {flightGoal, guidePrompt} from '../dist/flight-guide.js';

/** The rocket of the newcomer: as the hall proposed it then, all in one piece. */
const whole = () => {
  let parts = [];
  for (let next; (next = nextPart('rocket', parts));)
    parts = putOn(parts, next.id === 'ring' ? {...next, ...tankFor(parts)} : next, 'vab');
  return parts;
};
const tankFor = parts => {
  // (Asked for with the ring there already: the same place.)
  const {id, card, type, shape} = nextPart('rocket', [
    ...parts,
    {type: 'decoupler', p: [0, 0, 0], r: [0, 0, 0]}
  ]);
  return {id, card, type, shape};
};
const flown = {
    rocket: true,
    flew: true,
    failure: null,
    chuteUsed: true,
    maxAltitude: 61000,
    mass: 5000
  },
  storage = () => {
    const kept = new Map();
    return {getItem: k => kept.get(k) ?? null, setItem: (k, v) => void kept.set(k, v)};
  };

test('too fast under the parachute: the figure is said, and the parachutes offered bring it down whole', () => {
  const lesson = lessonOf(
    {...flown, maxAltitude: 145000, failure: {type: 'engine', cause: 'impact', speed: 9.2, part: 'e'}},
    null
  );
  assert.deepEqual([lesson.id, lesson.text], ['hard', '秒速 9 m で着地しました']);
  const parts = whole();
  assert.ok(!parts.some(p => spec(p).decoupler));
  assert.ok(touchdownSpeed(parts, PRIMARY) > HARD);
  const {offer} = foresee(lessonFinding(lesson), 'rocket', parts);
  assert.equal(offer.part.copies, '2');
  const helped = putOn(parts, offer.part, 'vab'),
    chutes = helped.filter(p => spec(p).parachute);
  assert.equal(chutes.length, 3);
  assert.ok(touchdownSpeed(helped, PRIMARY) < HARD - 2);
  assert.equal(new Set(chutes.map(p => p.stage)).size, 1, 'one press readies them all');
});
test('short of space: told beside the flight before, and a longer tank takes it further', () => {
  assert.equal(
    lessonOf(flown, {maxAltitude: 145000, mass: 4680}).text,
    '高度 61 km まで上がりました（その前は 145 km）。前より 0.3 t 重い機体です'
  );
  assert.equal(lessonOf(flown, null).text, '高度 61 km まで上がりました');
  assert.equal(lessonOf({...flown, maxAltitude: 145000}, null), null);
  assert.equal(lessonOf({...flown, rocket: false}, null), null);
  const parts = whole(),
    dv = craft => stagePerformance(craft, undefined, null).reduce((sum, s) => sum + (s.dv ?? 0), 0),
    made = foresee({id: 'short', text: '', grave: 50}, 'rocket', parts).offer.make();
  assert.ok(weightOf(made).mass > weightOf(parts).mass);
  assert.ok(stagePerformance(made, undefined, null)[0].seaTwr >= 1.25);
  assert.ok(dv(made) > dv(parts) || !dv(parts));
});
test('a rocket fin that broke is made larger and thicker, with its counterparts: shorter it would not hold the craft', () => {
  const parts = whole(),
    fin = parts.find(p => p.shape?.kind === 'wing'),
    lesson = lessonOf(
      {...flown, failure: {type: 'shapedWing', cause: 'structural', speed: 300, part: fin.id}},
      null
    );
  assert.equal(lesson.id, 'torn');
  const made = foresee(lessonFinding(lesson), 'rocket', parts).offer.make(),
    now = made.filter(p => p.shape?.kind === 'wing');
  assert.equal(now.length, 4);
  for (const p of now) {
    assert.ok(p.shape.span > fin.shape.span * 1.2);
    assert.ok(p.shape.thick[0] > fin.shape.thick[0]);
  }
});
test('a lesson stands beside the craft it was about, once', () => {
  learnFrom({...flown, maxAltitude: 145000}, new Set(['a']));
  assert.equal(lessonFor([{id: 'a'}]), null);
  assert.match(learnFrom(flown, new Set(['a', 'b'])).text, /その前は 145 km/);
  assert.equal(lessonFor([{id: 'x'}]), null);
  assert.equal(lessonFor([{id: 'b'}]).id, 'short');
  forgetLesson();
  assert.equal(lessonFor([{id: 'b'}]), null);
});
test('what was reached stays reached when the flight is undone', () => {
  const kept = storage();
  keepMilestone('one', 500, 'space', kept);
  keepMilestone('one', 900, 'orbit', kept);
  // The world is back before the departure: the next flight has reached nothing yet, the player has.
  assert.deepEqual(recallMilestones('two', 10, kept), []);
  assert.deepEqual([...everReached(kept)], ['space', 'orbit']);
  const orbit = centerGuidance({
    partCount: 1,
    designCount: 0,
    vesselCount: 0,
    history: [],
    reached: everReached(kept)
  })[1];
  assert.ok(orbit.completed);
  assert.match(orbit.title, /到達済み/);
  const pad = {rocket: true, fromHome: true, started: false, onGround: true, chute: 'stowed', maxAltitude: 0};
  assert.match(flightGoal({...pad, before: everReached(kept)}).text, /軌道に乗って、そこからモナカへ/);
  assert.match(flightGoal(pad).text, /宇宙へ行く/);
});
test('without fuel no automatic return is offered; the parachute is, and the wait for it is told', () => {
  const up = {
    rocket: true,
    fromHome: true,
    started: true,
    onGround: false,
    controllable: true,
    crashed: false,
    chute: 'stowed',
    chuteStays: true,
    nextStage: ['chute'],
    maxAltitude: 145000,
    altitude: 140000,
    apoapsis: 145000,
    periapsis: -590000,
    vertical: -40,
    thrusting: false,
    engineReady: false,
    reachesOrbit: false,
    powerless: true,
    returnsAlone: false,
    tilt: 0
  };
  const goal = flightGoal(up);
  assert.equal(goal.action, null);
  assert.match(goal.text, /傘で帰れます。開くときに知らせます/);
  assert.equal(flightGoal({...up, returnsAlone: true}).action, 'home');
  assert.match(guidePrompt(up).text, /まだ早い/);
  assert.equal(guidePrompt({...up, altitude: 60000}).key, 'Space');
  // One in a stage of its own is still to be readied.
  assert.deepEqual(guidePrompt({...up, altitude: 60000, chute: 'armed'}).key, 'Space');
  assert.equal(guidePrompt({...up, altitude: 60000, chute: 'armed', nextStage: []}).key, '');
});
