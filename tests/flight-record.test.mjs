// What ended a flight, told from what the craft did: flown here with the crafts a newcomer builds by the hall's proposals.
import test from 'node:test';
import assert from 'node:assert/strict';
import {follow, fly} from './support/hall-craft.mjs';
import {PRIMARY} from '../dist/celestial.js';
import {GOAL_PLACE} from '../dist/first-goals.js';
import {guidePrompt, flightGoal} from '../dist/flight-guide.js';
import {causeOf, cureOf, followOverturn, noteMoment, recordOf, tellCause} from '../dist/flight-record.js';
import {exchange} from '../dist/craft-exchange.js';
import {preset} from '../dist/catalog.js';
import {reshape} from '../dist/reshape.js';
import {lessonOf} from '../dist/flight-lesson.js';
import {flightOutcome} from '../dist/flight-result.js';
import {placeSight, turnText} from '../dist/runway-sight.js';
import {fixedToInertial, overWater} from '../dist/surface-frame.js';

/** The plane of the hall's proposals with the strong engine, its wing so far (m) from where it was proposed. */
function plane(back) {
  const parts = follow('plane'),
    ids = new Set(parts.filter(p => p.shape?.kind === 'wing' && Math.abs(p.p[0]) > 2).map(p => p.id));
  for (const p of parts) if (ids.has(p.parent)) ids.add(p.id);
  return parts.map(p => ({
    ...p,
    ...(p.type === 'jet' && {type: 'jetAfterburner'}),
    p: ids.has(p.id) ? [p.p[0], p.p[1], p.p[2] - back] : p.p
  }));
}
const climb = rate => f => ({
  pitch: f.telemetry.surfaceSpeed > 85 ? -Math.max(-0.5, Math.min(0.6, (rate - f.orbit.vertical) * 0.03)) : 0
});
/** Flies it by `hands(f, seconds)` until it lies still, and tells what ended that. */
const endOf = (parts, hands, seconds = 60) =>
  fly(parts, 'runway', f => {
    f.throttle = 1;
    f.stageNext();
    f.brake = false;
    for (let i = 0; i < seconds * 120 && !f.crashed; i++) {
      const input = hands(f, i / 120);
      f.step(1 / 120, input);
      noteMoment(f, {pull: -(input.pitch ?? 0), side: input.roll ?? 0, auto: false});
      if (f.failureEvents.length && f.telemetry.surfaceSpeed < 1) break;
    }
    const cause = causeOf(recordOf(f), f.failureEvents, 'aircraft');
    return {cause, first: f.failureEvents[0], failures: f.failureEvents.length};
  });

test('a nose that goes up by itself is the reason, not the ground it falls on; the cure is the wing', () => {
  // (Nobody touches it: it leaves the runway and turns over.)
  const {cause, first} = endOf(plane(0), () => ({}));
  assert.equal(first.cause, 'impact');
  assert.equal(cause.kind, 'over');
  assert.equal(cause.alone, true);
  const told = tellCause(cause);
  assert.match(told, /手をはなしても.*宙返り/);
  const card = flightOutcome({
    crashed: true,
    failure: {type: first.type, cause: 'impact', speed: 12},
    craft: 'aircraft',
    settled: null,
    flew: true,
    reached: new Set(),
    maxAltitude: 20,
    time: 20,
    chute: false,
    chuteUsed: false,
    design: true,
    cause: {kind: cause.kind},
    told
  });
  assert.ok(card.lines.includes(told) && card.wishes[0].how === '主翼をうしろへ');
  assert.ok(!card.lines.join().includes('十分に速くなってから'));
  const lesson = lessonOf(
    {
      rocket: false,
      flew: true,
      failure: {type: first.type, cause: 'impact', speed: 12, part: undefined},
      cause: {kind: cause.kind, what: told},
      chuteUsed: false,
      maxAltitude: 20,
      mass: 4000
    },
    null
  );
  assert.equal(lesson.id, 'margin');
  assert.equal(card.wishes[0].id, cureOf('over'));
});
test('broken in the air at speed: the hard turn is told, not what the pieces hit', () => {
  const {cause, first} = endOf(plane(0.5), (f, t) => {
    if (t < 30) return climb(25)(f);
    // (Without the flight controls, which keep a pull below what breaks the wing.)
    f.sas = false;
    return {pitch: -1, roll: 0.6};
  });
  assert.equal(first.cause, 'structural');
  assert.equal(cause.kind, 'load');
  assert.equal(cause.by, 'roll');
  assert.ok(cause.speed > 300);
  assert.match(tellCause(cause), /速いまま大きくかたむけて、空中で翼が折れました/);
});
test('flown into the ground, let down too hard, and out of fuel are three things', () => {
  const dive = endOf(plane(0.5), (f, t) => (t < 25 ? climb(20)(f) : {pitch: 0.6})),
    hard = endOf(plane(0.5), (f, t) => {
      if (t < 14) return climb(12)(f);
      f.throttle = 0;
      return {pitch: Math.max(-0.5, Math.min(0.5, (f.orbit.vertical + 14) * 0.05))};
    }),
    dry = endOf(
      plane(0.5),
      (f, t) => {
        if (t < 25) return climb(10)(f);
        for (const id of f.fuel.keys()) f.fuel.set(id, 0);
        return {};
      },
      160
    );
  assert.equal(dive.cause.kind, 'dive');
  assert.equal(hard.cause.kind, 'hard');
  assert.ok(hard.cause.speed < 25);
  assert.equal(dry.cause.kind, 'fuel');
});
test('a flight that is well has no cause; what was got over before the end is not it', () => {
  assert.equal(endOf(plane(0.5), climb(12), 40).cause, null);
  const moment = (at, more = {}) => ({
      ...{at, altitude: 500, speed: 100, vertical: 0, nose: 3, top: 1, off: 3, rise: 0, pull: 0, side: 0},
      ...{pressure: 6000, thrust: true, fuel: true, ground: false, stalled: false, auto: false},
      ...more
    }),
    record = [];
  for (let t = 0; t < 40; t += 0.1)
    record.push(
      moment(t, t > 3 && t < 6 ? {off: 40, nose: 60, top: 0.2, stalled: true, vertical: -10, rise: 1} : {})
    );
  for (let t = 40; t < 41; t += 0.1) record.push(moment(t, {vertical: -14, altitude: 5}));
  const hit = {id: 'a', partId: 'p', type: 'jet', cause: 'impact', time: 41, speed: 14, fuel: 0};
  assert.equal(causeOf(record, [hit], 'aircraft').kind, 'hard');
  // Its own stage rammed it: that is said by the event itself.
  assert.equal(causeOf(record, [{...hit, origin: {by: 'stage'}}], 'aircraft'), null);
});

const rocket = {
  ...{rocket: true, aircraft: false, fromHome: true, started: true, onGround: false, crashed: false},
  ...{controllable: true, piloted: false, altitude: 8300, vertical: 130, speed: 140, thrusting: false},
  ...{throttled: true, engineReady: true, aborted: false, tilt: 130, apoapsis: 9300, periapsis: -598000},
  ...{
    nextStage: ['separate'],
    chute: 'stowed',
    chuteStays: true,
    planned: false,
    maxAltitude: 8300,
    touch: false
  }
};
test('a rocket that has turned over is not told to open the throttle, but how what can land comes down', () => {
  assert.equal(guidePrompt(rocket).key, 'Z');
  const over = guidePrompt({...rocket, tumbled: true});
  assert.equal(over.key, 'Space');
  assert.match(over.text, /転倒しました · カプセルを切り離す/);
  assert.equal(guidePrompt({...rocket, tumbled: true, thrusting: true, throttled: false}).key, 'X');
  const free = {...rocket, tumbled: true, nextStage: ['chute'], engineReady: false, powerless: true};
  assert.match(guidePrompt(free).text, /落ちはじめたら/);
  assert.equal(guidePrompt({...free, vertical: -40}).key, 'Space');
});
test('an engine without fuel says so on the runway; a fast aircraft is told how to slow down, a new one how to turn', () => {
  const jet = {...rocket, rocket: false, aircraft: true, nextStage: [], chute: 'none', throttled: false};
  assert.match(guidePrompt({...jet, onGround: true, unfed: true}).text, /火がつきません/);
  assert.equal(flightGoal({...jet, onGround: true, unfed: true}).action, 'back');
  assert.match(guidePrompt({...jet, turnTip: true}).text, /傾けて、S で引くと曲がる/);
  const fast = guidePrompt({...jet, turnTip: true, tooFast: 'turn'});
  assert.deepEqual([fast.key, fast.level], ['C', 'warn']);
  assert.match(fast.text, /翼が折れる速さ/);
});
test('the sea is one place: its distance only falls on the way there, and an arrow leads to it', () => {
  fly(plane(0.5), 'runway', f => {
    f.step(1 / 120);
    const at = metres => {
      const unit = GOAL_PLACE.sea.clone();
      unit.set(-Math.sin(metres / PRIMARY.radius), Math.cos(metres / PRIMARY.radius), 0);
      f.pos.copy(fixedToInertial(unit.multiplyScalar(PRIMARY.radius + 1000), f.universalTime));
      return placeSight(f, GOAL_PLACE.sea).distance;
    };
    let last = Infinity;
    for (let south = -2000; south < 3400; south += 100) {
      const distance = at(south);
      assert.ok(Math.abs(last - distance - 100) < 3 || last === Infinity, south + ': ' + distance);
      last = distance;
    }
    assert.ok(last < 250);
    assert.ok(overWater(fixedToInertial(GOAL_PLACE.sea.clone().multiplyScalar(PRIMARY.radius), 0), 0));
    at(-2000);
    assert.match(turnText(placeSight(f, GOAL_PLACE.sea).turn), /^右へ (8|9)\d°$/);
  });
});

/** The rocket of the hall's proposals, its tank so many times as long. */
const stretched = times => {
  const parts = follow('rocket'),
    tank = parts.find(p => p.shape?.kind === 'body');
  return times === 1 ? parts : reshape(parts, tank.id, {...tank.shape, length: tank.shape.length * times});
};
/** Flies it up by `yaw(seconds, flight)` and lists when it was said to have turned over (true), and when no longer. */
const overturns = (parts, yaw, seconds) =>
  fly(parts, 'land', f => {
    f.throttle = 1;
    f.stageNext();
    let was = null,
      most = 0;
    const said = [];
    for (let i = 0; i < seconds * 120 && !f.crashed; i++) {
      const input = {yaw: yaw(i / 120, f) ?? 0};
      f.step(1 / 120, input);
      noteMoment(f, {pull: 0, side: input.yaw, auto: false});
      if (i % 30) continue;
      const now = recordOf(f).at(-1),
        before = !!was?.over;
      if (now.pressure > 400) most = Math.max(most, now.off);
      was = followOverturn(recordOf(f), was);
      if (was.over !== before) said.push({at: i / 120, over: was.over, off: now.off});
    }
    // (What the card would say of it, had it ended there.)
    return {said, most, altitude: f.orbit.altitude, cause: causeOf(recordOf(f), [], 'rocket')?.kind};
  });
const during = (t, from, to) => t > from && t < to;
test('a rocket leant over by hand that climbs has not turned over, however slowly its way follows', () => {
  for (const side of [1, -1]) {
    // The first shot of a player who wants it to go far: D for two seconds, back with A.
    const light = overturns(stretched(1), t => (during(t, 5, 7) ? side : during(t, 8, 9) ? -side : 0), 40);
    assert.deepEqual(light.said, []);
    assert.ok(light.altitude > 1000);
    // The second, with the longer tank: it hardly lifts itself, and flies far off its nose for a while.
    const heavy = overturns(stretched(1.6), t => (during(t, 5, 6) ? side : 0), 60);
    assert.deepEqual(heavy.said, []);
    assert.deepEqual([light.cause, heavy.cause], [undefined, undefined]);
    assert.ok(heavy.most > 50 && heavy.altitude > 1000, heavy.most + '° ' + heavy.altitude + ' m');
  }
});
test('one that the air turns over is told so, and stays told while it whirls', () => {
  const long = stretched(3),
    {id} = long.find(p => p.type === 'engine'),
    {parts} = exchange(long, id, {type: 'engineSeaLarge', shape: undefined});
  for (const [yaw, by] of [
    [() => 0, 13],
    [t => (during(t, 8, 8.6) ? 1 : 0), 13],
    // A key held against it all the while does not hide it.
    [t => (during(t, 8, 8.6) ? 1 : t > 9.5 ? -1 : 0), 18]
  ]) {
    const {said, cause} = overturns(parts, yaw, 30);
    assert.equal(said[0]?.over, true);
    assert.ok(said[0].at < by, String(said[0].at));
    assert.equal(cause, 'tumble');
  }
});
test('letting a stage go is no turning over, nor is a turn the SAS was asked for', () => {
  for (const craft of ['booster-launcher', 'first-rocket']) {
    let last = 0,
      pressed = 0;
    const {said} = overturns(
      preset(craft),
      (t, f) => {
        if (t < 5 || f.lastThrust || t - last < 3) return;
        last = t;
        pressed++;
        f.stageNext();
      },
      150
    );
    assert.ok(pressed > 0);
    assert.deepEqual(said, []);
  }
  const asked = overturns(
    stretched(1),
    (t, f) => {
      if (during(t, 10, 10.02)) f.sasMode = 'normal';
    },
    14
  );
  assert.ok(asked.most > 50);
  assert.deepEqual(asked.said, []);
});
test('it is over as soon as it climbs calmly again', () => {
  const moment = (at, more) => ({
      ...{at, altitude: 900, speed: 80, vertical: 40, nose: -10, top: 0, off: 100, slip: 0, rise: 0},
      ...{turn: 1, strayed: 90 + at, pull: 0, side: 0, pressure: 3000, thrust: true, fuel: true},
      ...{ground: false, stalled: false, auto: false, ...more}
    }),
    record = [];
  let was = null;
  const go = (from, to, more) => {
    for (let t = from; t < to; t += 0.1) was = followOverturn((record.push(moment(t, more)), record), was);
    return was.over;
  };
  assert.equal(go(0, 2, {}), true);
  assert.equal(go(2, 3.4, {nose: 66, off: 52, turn: 0.02, strayed: 1}), false);
  // The same with a key held all the while was never one.
  record.length = 0;
  was = null;
  assert.equal(go(0, 2, {side: 1, nose: 30, off: 60}), false);
});
