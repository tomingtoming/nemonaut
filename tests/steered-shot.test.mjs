// What the hint asks of one who shoots does not turn his rocket over. A newcomer (n7-far) who did what it said lost three
// of six flights to it: a touch in fast air lets the nose go, for the SAS leans against the air by the angle that a key
// sets to nothing. With the rockets of his second, fourth and fifth flight.
import test from 'node:test';
import assert from 'node:assert/strict';
import {flightFive, flightFour, flightOne, flightTwo, pointedOne, staged} from './support/shooter-craft.mjs';
import {fly} from './support/hall-craft.mjs';
import {dice, shotBy} from './support/shot-pilot.mjs';
import {weightOf} from '../dist/craft-figures.js';
import {betterWords, farWishes, reachWords} from '../dist/far-words.js';
import {leanOf} from '../dist/flight-lean.js';
import {lastPress} from '../dist/flight-record.js';
import {guidePrompt} from '../dist/flight-guide.js';
import {improve, judge} from '../dist/shot-judge.js';
import {climbStability, DESIGN_LIMIT} from '../dist/aero-stability.js';
import {spec} from '../dist/catalog.js';
import {withStage} from '../dist/farther.js';
import {farthestOf, keepFarthest} from '../dist/flight-bests.js';
import {cureOf, withCure} from '../dist/fin-cure.js';
import {pastItsBest, shotSteer, steerOf} from '../dist/shot-steer.js';
import {wishesFor} from '../dist/wishes.js';

const done = work => {
  for (;;) {
    const next = work.next();
    if (next.done) return next.value;
  }
};
/** The craft, what the hall told him of it: the lean, and how far (m). */
const HIS = {
  second: [flightTwo(), 55, 1252000],
  fourth: [flightFour(), 55, 1313000],
  fifth: [flightFive(), 65, 1628000]
};
test('the rockets are his', () => {
  for (const [name, mass] of [
    ['second', 4870],
    ['fourth', 5000],
    ['fifth', 5590]
  ])
    assert.ok(Math.abs(weightOf(HIS[name][0]).mass - mass) < 10, name);
});
for (const [name, [parts, lean, told]] of Object.entries(HIS)) {
  test(`${name}: who does what the hint asks, looking up every few seconds, comes about as far as he was told`, () => {
    for (let seed = 1; seed <= 5; seed++) {
      const roll = dice(seed * 7919),
        blind = 2 + 5 * roll(),
        press = ({seconds}) => (seconds > 0.5 ? 0.5 + 0.4 * roll() : 0.2 + 0.25 * roll()),
        {came, tumbled, keys} = shotBy(parts, lean, {press, blind}),
        what = `${seed}: ${Math.round(came / 1000)} km, ${keys.join('; ')}`;
      assert.equal(tumbled, false, what);
      assert.ok(came > told * 0.85, what);
    }
  });
  test(`${name}: nor does it turn over when the keys are held for as long as he likes, or as long as is said`, () => {
    for (let seed = 1; seed <= 3; seed++) {
      const roll = dice(seed * 104729),
        {tumbled, keys} = shotBy(parts, lean, {press: () => 0.2 + 0.7 * roll(), blind: 2 + 5 * roll()});
      assert.equal(tumbled, false, keys.join('; '));
    }
    const {came, tumbled} = shotBy(parts, lean, {press: ({seconds}) => seconds, blind: 3});
    assert.equal(tumbled, false);
    assert.ok(came > told * 0.85, String(came));
  });
}
/** His own keys, with the seconds after each; what the hint has to say at the end of them. */
const after = (parts, aim, wait, keys) =>
  fly(parts, 'land', f => {
    f.throttle = 1;
    f.stageNext();
    const go = (seconds, input = {}) => {
      for (let t = 0; t < seconds - 1e-9; t += 1 / 60) f.step(1 / 60, input);
    };
    go(wait);
    for (const [input, held, rest] of keys) {
      go(held, input);
      go(rest);
    }
    return {steer: steerOf(f, aim), lean: leanOf(f)};
  });
const D = {yaw: 1},
  A = {yaw: -1};
test('where he was led to turn over, no key is asked for any more', () => {
  const [two, , five] = Object.values(HIS).map(([parts]) => parts),
    // Picture 42: 64° at an aim of 55°; A turned it over.
    over = [
      [D, 1, 0.8],
      [D, 0.7, 7.2],
      [D, 0.5, 4],
      [D, 0.9, 4]
    ];
  assert.equal(after(two, 55, 17, over).steer.press, null);
  // Picture 96: at 27 m/s it was laid over; picture 98: 420 m up, climbing at 10 m/s; picture 101: steady at 41°.
  assert.equal(after(five, 65, 22, []).steer.why, 'slow');
  const slow = [
    [D, 1.8, 2.5],
    [D, 0.5, 3.5]
  ];
  assert.equal(after(five, 65, 22, slow).steer.press, null);
  const steady = after(five, 65, 22, [...slow, [D, 0.6, 15]]);
  assert.ok(steady.lean > 35 && steady.lean < 47, String(steady.lean));
  assert.equal(steady.steer.why, 'held');
});
test('the hint says how long, and when to leave it alone', () => {
  const calm = {lean: 0, aim: 55, speed: 70, off: 0, held: 0, rate: 0, grip: null};
  const long = shotSteer(calm),
    short = shotSteer({...calm, lean: 45});
  assert.ok(long.press === 'more' && long.seconds > 1.3 && long.until < 55);
  assert.ok(short.press === 'more' && short.seconds <= 0.5);
  assert.equal(shotSteer({...calm, lean: 66}).why, 'there');
  assert.equal(shotSteer({...calm, lean: 90}).press, 'less');
  assert.equal(shotSteer({...calm, rate: 20}).why, 'turning');
  const flying = {
      ...{rocket: true, aircraft: false, fromHome: true, started: true, onGround: false, crashed: false},
      ...{
        controllable: true,
        piloted: false,
        altitude: 900,
        vertical: 60,
        speed: 70,
        thrusting: true,
        tilt: 0
      },
      ...{apoapsis: 4000, periapsis: -598000, nextStage: [], chute: 'none', planned: false, maxAltitude: 900},
      ...{touch: false, reachesOrbit: false, aim: 'far', leanKey: 'D', shooter: true, engineReady: true}
    },
    way = {lean: 55, throttle: 1, now: 1, fast: false},
    say = (steer, more = {}) => guidePrompt({...flying, ...more, shotWay: {...way, steer}});
  assert.match(say(long).text, /^かたむき 目標 55° · いま 0° · 押しつづける：約 1\.\d 秒（4\d° で離す）$/);
  assert.equal(say(long).key, 'D');
  assert.match(say(short, {tilt: 45}).text, /チョンと短く$/);
  for (const why of ['slow', 'turning', 'held', 'air', 'there'])
    assert.equal(say({press: null, why}).key, '');
  // Once it has turned over neither X nor Z are asked for in turns.
  const lost = say({press: null, why: 'turning'}, {tumbled: true, tilt: 134, altitude: 1500});
  assert.deepEqual([lost.key, /立ち直るのを待つ$/.test(lost.text)], ['', true]);
});
test('the engine is shut before the place where it comes down moves back', () => {
  const falls = [];
  for (let t = 0; t < 40; t++) falls.push(100000 + 45000 * t - 600 * t * t);
  const first = falls.findIndex((_, i) => pastItsBest(falls.slice(0, i + 1))),
    best = falls.indexOf(Math.max(...falls));
  assert.ok(first > 3 && first < best);
});
test('after a tumble the card says first what turned it over; one who shoots is not offered a parachute', () => {
  const record = [];
  for (let i = 0; i < 100; i++) record.push({at: i / 10, side: i >= 40 && i < 42 ? 1 : 0, pull: 0});
  const press = lastPress(record, 8);
  assert.ok(Math.abs(press.held - 0.2) < 0.01 && Math.abs(press.before - 3.9) < 0.01);
  assert.equal(lastPress(record, 3), null);
  const far = [{how: '55° くらいまでかたむける', label: ''}],
    base = {
      ...{craft: 'rocket', cause: {kind: 'tumble'}, broke: 'impact', settled: false, flew: true, impact: 90},
      ...{chute: false, chuteUsed: false, maxAltitude: 9e5, distance: 7e5, far, design: true, tank: true}
    },
    [first, second, ...rest] = wishesFor({...base, press, shoots: true});
  assert.match(first.how, /キーにさわらない（倒れる 4 秒前に、0\.2 秒押していました）$/);
  assert.equal(second.how, far[0].how);
  assert.deepEqual(rest, []);
  assert.equal(wishesFor({...base, press: null, shoots: true})[0].id, 'tumbles');
  assert.ok(wishesFor(base).some(w => w.how === 'パラシュート'));
});
test('what carried it farther is found, and at the end of that a step is named that was not reckoned', () => {
  const better = done(improve(flightTwo(), 1251000, false));
  assert.deepEqual(better.map(b => b.kind).sort(), ['nose', 'tank']);
  assert.ok(better[0].range > 1.55e6, betterWords(better[0]));
  const best = {lean: 65, throttle: 1, range: 1628000};
  assert.match(
    farWishes({full: best, limit: null, best}, [], 1606000, 63)[0].how,
    /^見積もり 約 1,628 kmに対し、約 1,606 kmでした。まだ計算していない手：/
  );
  assert.match(reachWords({full: best, limit: null, best, rough: true}), /計算中…$/);
  assert.equal(flightOne().length, 7);
});

// Another newcomer (n8-far) put a stage below his rocket: no distance was told, nothing said when to lay it over, and it
// turned over at 9 and at 14 km. On the card it was offered nothing that went as far as he had been.
const TWO = {
  his: staged(),
  offered: withStage(pointedOne())
};
test('the rocket of two stages is his, and the one that is offered holds', () => {
  assert.ok(Math.abs(weightOf(TWO.his).mass - 8620) < 60, String(weightOf(TWO.his).mass));
  assert.deepEqual([...new Set(TWO.his.filter(p => spec(p).thrust).map(p => p.stage))].sort(), [0, 1]);
  assert.ok(climbStability(TWO.offered).worst.share <= DESIGN_LIMIT);
  assert.equal(withStage(TWO.offered), null);
});
for (const [name, parts] of Object.entries(TWO))
  test(`two stages, ${name}: laid over above the thick air it is told a distance, and comes about so far`, () => {
    const {best} = done(judge(parts));
    assert.ok(best.late > 20000 && best.range > 2.6e6 && best.range < Infinity, JSON.stringify(best));
    assert.match(
      reachWords({full: best, limit: null, best}),
      /^遠くへ撃てば 約 2,\d+ km（高度 \d\d km をこえて かたむき 80°、途中で止める）$/
    );
    for (let seed = 1; seed <= 5; seed++) {
      const roll = dice(seed * 7919),
        blind = 2 + 4 * roll(),
        press = ({seconds}) => seconds * (0.75 + 0.45 * roll()),
        {came, tumbled, keys} = shotBy(parts, best.lean, {press, blind}, {late: true, told: best.range}),
        what = `${seed}: ${Math.round(came / 1000)} of ${Math.round(best.range / 1000)} km, ${keys.join('; ')}`;
      assert.equal(tumbled, false, what);
      assert.ok(came > best.range * 0.85, what);
    }
    for (let seed = 1; seed <= 3; seed++) {
      const roll = dice(seed * 104729),
        {tumbled, keys} = shotBy(
          parts,
          best.lean,
          {press: () => 0.2 + 0.7 * roll(), blind: 2 + 5 * roll()},
          {late: true, told: best.range}
        );
      assert.equal(tumbled, false, keys.join('; '));
    }
  });
test('one press puts the stage below, once nothing smaller helps; and a rocket of two that turns over is given fins', () => {
  const better = done(improve(pointedOne(), 1.6e6, false));
  assert.deepEqual(
    better.map(b => b.kind),
    ['stage']
  );
  assert.match(betterWords(better[0]), /^下に、もう1段.*約 2,\d+ km）$/);
  for (const parts of [staged(), staged({fins: false})]) {
    const made = withCure(parts, done(cureOf(parts)));
    assert.ok(made && climbStability(made).worst.share <= DESIGN_LIMIT);
  }
});
test('nothing shorter than what this craft has done is offered as farther', () => {
  const store = new Map(),
    storage = {getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v)};
  keepFarthest('a', 2921000, storage);
  keepFarthest('a', 1619000, storage);
  keepFarthest('b', 1000, storage);
  assert.deepEqual(
    [farthestOf('a', storage), farthestOf('b', storage), farthestOf('c', storage)],
    [2921000, 1000, 0]
  );
  const best = {lean: 65, throttle: 1, range: 1754000, stop: 94000},
    verdict = {full: best, limit: null, best},
    fins = {kind: 'fins', lean: 65, throttle: 1, range: 1615000, parts: []},
    [only, ...rest] = farWishes(verdict, [fins], 1500000, 50, 2921000);
  assert.deepEqual(rest, []);
  assert.match(only.how, /^見積もり 約 1,754 kmに対し、約 1,500 kmでした（この機体の最高は 約 2,921 km）/);
  assert.match(reachWords(verdict, 2921000), /この機体の最高は 約 2,921 km$/);
  assert.equal(farWishes(verdict, [fins], 1000000, 50).length, 2);
});
test('in flight the hint does not speak against the goal, and one of two stages goes straight up first', () => {
  const flying = {
      ...{rocket: true, aircraft: false, fromHome: true, started: true, onGround: false, crashed: false},
      ...{
        controllable: true,
        piloted: false,
        altitude: 9500,
        vertical: 300,
        speed: 380,
        thrusting: true,
        tilt: 0
      },
      ...{
        apoapsis: 20000,
        periapsis: -598000,
        nextStage: [],
        chute: 'none',
        planned: false,
        maxAltitude: 9500
      },
      ...{touch: false, reachesOrbit: true, aim: 'far', leanKey: 'D', shooter: true, engineReady: true},
      ...{farBefore: 2921000, uprightTo: 9000}
    },
    calm = {lean: 0, aim: 80, speed: 380, off: 0, held: 0, rate: 0, late: true},
    way = {lean: 80, throttle: 1, now: 1, fast: false, stop: 2950000, late: 26000},
    say = (steer, more = {}) => guidePrompt({...flying, ...more, shotWay: {...way, steer}});
  assert.equal(
    shotSteer({...calm, height: 9500, grip: {pressure: 30000, share: 2, air: 1, helm: 1}}).why,
    'high'
  );
  assert.equal(
    shotSteer({...calm, height: 22000, grip: {pressure: 2500, share: 2, air: 1, helm: 1}}).why,
    'high'
  );
  const due = shotSteer({...calm, height: 27000, grip: {pressure: 1200, share: 2, air: 1, helm: 1}});
  assert.ok(due.press === 'more' && due.seconds > 1 && due.seconds <= 1.2);
  const high = say({press: null, why: 'high'});
  assert.deepEqual([high.key, high.text], ['', 'まっすぐ上へ · 高度 約 26 km から、かたむき 目標 80°']);
  assert.equal(say(due).key, 'D');
  const shut = say({press: null, why: 'there'}, {shutNow: 1754000}).text;
  assert.match(shut, /約 1754 km 先（ここがいちばん遠い · 前は 2921 km）$/);
  assert.doesNotMatch(shut, /近くなる/);
  assert.match(say({press: null, why: 'there'}, {shutNow: 2960000}).text, /近くなる/);
});
test('after a flight that has shot far no parachute is spoken of, whatever is known of the shot', () => {
  const list = wishesFor({
    ...{craft: 'rocket', cause: null, broke: 'impact', settled: false, flew: true, impact: 90, far: []},
    ...{
      chute: false,
      chuteUsed: false,
      maxAltitude: 9e5,
      distance: 7e5,
      design: true,
      tank: true,
      shoots: true
    }
  });
  assert.ok(list.every(w => !/パラシュート/.test(w.how)));
});
