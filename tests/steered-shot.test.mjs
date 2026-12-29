// What the hint asks of one who shoots does not turn his rocket over. A newcomer (n7-far) who did what it said lost three
// of six flights to it: a touch in fast air lets the nose go, for the SAS leans against the air by the angle that a key
// sets to nothing. With the rockets of his second, fourth and fifth flight.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  flightFive,
  flightFour,
  flightOne,
  flightTwo,
  pointedOne,
  staged,
  threeStages
} from './support/shooter-craft.mjs';
import {fly} from './support/hall-craft.mjs';
import {dice, shotBy} from './support/shot-pilot.mjs';
import {weightOf} from '../dist/craft-figures.js';
import {betterWords, farWishes, reachWords} from '../dist/far-words.js';
import {countLeanFrom, leanOf} from '../dist/flight-lean.js';
import {bodyUp} from '../dist/celestial.js';
import {MOON} from '../dist/bodies.js';
import {shotKey} from '../dist/steer-key.js';
import {followOverturn, lastPress, noteMoment, recordOf} from '../dist/flight-record.js';
import {flightGoal, guidePrompt} from '../dist/flight-guide.js';
import {improve, judge} from '../dist/shot-judge.js';
import {climbStability, DESIGN_LIMIT} from '../dist/aero-stability.js';
import {spec} from '../dist/catalog.js';
import {longer, withStage} from '../dist/farther.js';
import {isBest, keepFarthest, learned, recordOfCraft} from '../dist/flight-bests.js';
import {cureOf, withCure} from '../dist/fin-cure.js';
import {LOOKED, shotSteer, shutDue, steerOf} from '../dist/shot-steer.js';
import {wishesFor} from '../dist/wishes.js';

const done = work => {
  for (;;) {
    const next = work.next();
    if (next.done) return next.value;
  }
};
/** The craft, and what the hall tells of it now: the lean, and how far (m) one who obeys comes (he was told a tenth more). */
const HIS = {
  second: [flightTwo(), 55, 1143000],
  fourth: [flightFour(), 55, 1147000],
  fifth: [flightFive(), 65, 1497000]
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
      assert.ok(came > told * 0.93, what);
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
    assert.ok(came > told * 0.93, String(came));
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
test('the engine is shut at the peak that lies ahead, not where it only grows more slowly for a while', () => {
  // (Kilometres, for the seconds of LOOKED.)
  const at = (...km) => shutDue(km.map(d => d && d * 1000));
  // Picture 159: slower for some seconds, and then on.
  assert.equal(at(2270, 2280, 2290, 2300, 2360, 2420, 2470, 2490, 2480, 2460), null);
  assert.equal(at(2480, 2490, 2492, 2490, 2480, 2470, 2440, 2380, 2300, 2200), 'best');
  // What comes back after it has fallen off is another way altogether.
  assert.equal(at(2180, 2189, 2185, 2172, 2146, 2050, 1831, 1233, 676, 2301), 'best');
  assert.equal(at(2700, 2720, null, null, null, null, null, null, null, null), 'last');
  assert.equal(at(null, null, null, null, null, null, null, null, null, null), null);
  // n11-far, picture 190: low in the air it falls off first, where it would turn over, and then goes on to five times as far.
  assert.equal(at(606, 616, 658, 261, 272, 285, 304, 328, 375, 449, 1200, 2400, 2800, 2100), null);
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
  const better = done(improve(flightTwo(), 1143000, false));
  assert.deepEqual(better.map(b => b.kind).sort(), ['nose', 'tank']);
  assert.ok(better[0].range > 1.4e6, betterWords(better[0]));
  const best = {lean: 65, throttle: 1, range: 1628000};
  assert.match(
    farWishes({full: best, limit: null, best}, [], 1606000, 63)[0].how,
    /^見積もり 約 1,628 kmに対し、約 1,606 kmでした。.*まだ計算していない手：/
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
/** And the third stage that a fourth one (n10-far) put below that, before and after the fins of the middle one were made larger. */
/** The two stages of n11-far with the longer tank of his eighth flight: at 88 degrees it sank with its engine burning. */
const LONG = {'two, the tank longer': longer(TWO.offered, [1.15], 1.05)[0]};
const THREE = {three: threeStages(), 'three as it was put together': threeStages({cure: false})};
test('the rocket of two stages is his, and the one that is offered holds', () => {
  assert.ok(Math.abs(weightOf(TWO.his).mass - 8620) < 60, String(weightOf(TWO.his).mass));
  assert.deepEqual([...new Set(TWO.his.filter(p => spec(p).thrust).map(p => p.stage))].sort(), [0, 1]);
  assert.ok(climbStability(TWO.offered).worst.share <= DESIGN_LIMIT);
  // A third can be put below it, a fourth not.
  const third = withStage(TWO.offered);
  assert.deepEqual([...new Set(third.filter(p => spec(p).thrust).map(p => p.stage))].sort(), [0, 1, 2]);
  assert.ok(climbStability(third).worst.share <= DESIGN_LIMIT);
  assert.equal(withStage(third), null);
  assert.ok(Math.abs(weightOf(THREE.three).mass - 12010) < 20, String(weightOf(THREE.three).mass));
});
for (const [name, parts] of Object.entries({...TWO, ...LONG, ...THREE}))
  test(`more than one stage, ${name}: laid over above the thick air it is told a distance, and comes about so far`, () => {
    const {best} = done(judge(parts));
    assert.ok(best.late > 20000 && best.range > 2.1e6 && best.range < Infinity, JSON.stringify(best));
    assert.match(
      reachWords({full: best, limit: null, best}),
      /^遠くへ撃てば 約 2,\d+ km（高度 \d\d km をこえて かたむき 8[48]°、途中で止める）$/
    );
    for (let seed = 1; seed <= 5; seed++) {
      const roll = dice(seed * 7919),
        blind = 2 + 4 * roll(),
        press = ({seconds}) => seconds * (0.75 + 0.45 * roll()),
        {came, tumbled, keys} = shotBy(parts, best.lean, {press, blind}, {late: true, sees: 3 * roll()}),
        what = `${seed}: ${Math.round(came / 1000)} of ${Math.round(best.range / 1000)} km, ${keys.join('; ')}`;
      assert.equal(tumbled, false, what);
      assert.ok(came > best.range * 0.93, what);
    }
    for (let seed = 1; seed <= 3; seed++) {
      const roll = dice(seed * 104729),
        {tumbled, keys} = shotBy(
          parts,
          best.lean,
          {press: () => 0.2 + 0.7 * roll(), blind: 2 + 5 * roll()},
          {late: true, sees: 3 * roll()}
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
  keepFarthest('a', {far: 2921000, lean: 88}, storage);
  keepFarthest('a', {far: 1619000, lean: 60}, storage);
  keepFarthest('b', {far: 1000, lean: null}, storage);
  assert.deepEqual(recordOfCraft('a', storage), {far: 2921000, lean: 88});
  assert.equal(recordOfCraft('b', storage).far, 1000);
  assert.equal(recordOfCraft('c', storage), null);
  // Flown clearly farther at another lean, that is the next aim.
  const told = {lean: 80, range: 2283000};
  assert.equal(learned(told, {far: 2812000, lean: 88}).lean, 88);
  assert.equal(learned(told, {far: 2300000, lean: 88}).lean, 80);
  assert.equal(learned(told, null).lean, 80);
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
  assert.ok(due.press === 'more' && due.seconds > 1 && due.seconds <= 1.5);
  const high = say({press: null, why: 'high'});
  assert.deepEqual([high.key, high.text], ['', 'まっすぐ上へ · 高度 約 26 km から、かたむき 目標 80°']);
  assert.equal(say(due).key, 'D');
  const shut = say({press: null, why: 'there'}, {shutNow: 1754000}).text;
  assert.match(shut, /約 1754 km 先（このあたりがいちばん遠い · 前は 2921 km）$/);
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

// A third newcomer (n9b-far) did all that was asked with the rocket of two stages, and came to 80 to 91 % of what he was
// told; the forecast in the air fell by 5 to 7 % as it came down; and on the way to its best the flight was called lost.
test('where it comes down is told as it falls: held by the SAS it comes in side on', () => {
  const {best} = done(judge(TWO.offered)),
    {came, landed} = shotBy(
      TWO.offered,
      best.lean,
      {press: ({seconds}) => seconds, blind: 3},
      {late: true, down: true}
    );
  assert.ok(Math.abs(came / landed - 1) < 0.03, came + ' for ' + landed);
  assert.ok(landed > best.range * 0.93, landed + ' of ' + best.range);
});
test('laid flat above the thick air it has not turned over, and the hints go on', () => {
  const seen = fly(TWO.offered, 'land', f => {
    f.throttle = 1;
    f.stageNext();
    let over = null,
      ever = false;
    const go = (seconds, yaw = 0) => {
      for (let t = 0; t < seconds - 1e-9; t += 1 / 60) {
        f.step(1 / 60, yaw ? {yaw} : {});
        noteMoment(f, {pull: 0, side: yaw, auto: false});
        over = followOverturn(recordOf(f), over);
        ever ||= over.over;
      }
    };
    // His sixth flight, pictures 129 to 133.
    go(21.6);
    f.stageNext();
    go(53);
    go(1.7, 1);
    go(3);
    go(0.8, 1);
    go(17);
    return {ever, lean: leanOf(f), steer: steerOf(f, 80, true)};
  });
  assert.equal(seen.ever, false);
  assert.ok(Math.abs(seen.lean - 80) < 6, String(seen.lean));
  assert.equal(seen.steer.why, 'there');
});
test('the time and the lean at which a key is let go belong together, whatever the craft', () => {
  for (const parts of [HIS.second[0], HIS.fifth[0], flightOne()])
    fly(parts, 'land', f => {
      f.throttle = 1;
      f.stageNext();
      while (!((f.telemetry.surfaceSpeed ?? 0) > 60)) f.step(1 / 60);
      const {seconds, until} = steerOf(f, 60);
      for (let t = 0; t < seconds - 1e-9; t += 1 / 120) f.step(1 / 120, {yaw: 1});
      const release = leanOf(f);
      for (let t = 0; t < 3; t += 1 / 120) f.step(1 / 120);
      assert.ok(Math.abs(release - until) < 6, `${seconds} s: ${release} for ${until}`);
      assert.ok(Math.abs(leanOf(f) - until) < 8, `it settles at ${leanOf(f)} for ${until}`);
    });
});
test('a lean that the hints let pass is no reason afterwards; at the end of what a shape gives that is said', () => {
  const best = {lean: 80, throttle: 1, range: 2700000, most: 2750000, stop: 60000, late: 26000},
    verdict = {full: best, limit: null, best},
    [only] = farWishes(verdict, [], 2372000, 77);
  assert.doesNotMatch(only.how, /77|かたむける/);
  assert.match(
    only.how,
    /^見積もり 約 2,700 kmに対し、約 2,372 kmでした。これより遠くへ飛ばす変え方は、計算ではまだ見つかっていません$/
  );
  // With stages the figure is a careful one: flights go beyond it, and nothing says that this was the end.
  assert.doesNotMatch(farWishes(verdict, [], 2500000, 77)[0].how, /このあたりまで/);
  const single = {lean: 55, throttle: 1, range: 1628000, most: 1700000},
    alone = {full: single, limit: null, best: single};
  assert.match(farWishes(alone, [], 1606000, 55)[0].how, /この形で届くのは、このあたりまでです。まだ計算/);
  assert.doesNotMatch(farWishes(alone, [], 1606000, 55, 1900000)[0].how, /このあたりまで/);
  assert.match(farWishes(verdict, [], 1900000, 60)[0].how, /さっきは 60°/);
  assert.equal(isBest('distance', 2503000, {last: {}, best: {distance: 2484000}, thrown: 3}), true);
});
test('that it falls short of what was told is said in the air, with the reason; and a first shot has its figure there', () => {
  const flying = {
      ...{rocket: true, aircraft: false, fromHome: true, started: true, onGround: false, crashed: false},
      ...{
        controllable: true,
        piloted: false,
        altitude: 60000,
        vertical: 600,
        speed: 2300,
        thrusting: true,
        tilt: 74
      },
      ...{
        apoapsis: 400000,
        periapsis: -598000,
        nextStage: [],
        chute: 'none',
        planned: false,
        maxAltitude: 60000
      },
      ...{touch: false, reachesOrbit: true, leanKey: 'D', shooter: true, engineReady: true}
    },
    way = {lean: 80, throttle: 1, now: 1, fast: false, stop: 2750000, late: 26000, told: 2700000};
  assert.match(
    guidePrompt({...flying, aim: 'far', shotWay: way, shutNow: 2300000}).text,
    /約 2300 km 先（見積もり 2700 km より近い：かたむきが 6° 浅い）$/
  );
  const farFirst = {lean: 40, range: 273000},
    first = {...flying, shooter: false, aim: null, altitude: 0, maxAltitude: 0, vertical: 0, farFirst},
    pad = flightGoal({...first, started: false, onGround: true, thrusting: false});
  assert.match(pad.text, /遠くへ撃つ · かたむき 40° で 約 273 km$/);
  assert.equal(pad.offer, 'far');
  assert.match(
    flightGoal({...first, altitude: 900, maxAltitude: 900, ahead: 12000}).text,
    /このままなら 約 12/
  );
});
test('after a tumble nothing is offered to be changed on a design that holds', () => {
  const base = {
    ...{craft: 'rocket', cause: {kind: 'tumble'}, broke: 'impact', settled: false, flew: true, impact: 90},
    ...{
      chute: false,
      chuteUsed: false,
      maxAltitude: 9e5,
      distance: 7e5,
      design: true,
      tank: true,
      shoots: true
    },
    ...{far: [{how: 'x', label: ''}], press: null}
  };
  assert.equal(wishesFor({...base, holds: true})[0].label, '');
  assert.equal(wishesFor(base)[0].id, 'tumbles');
});

test('the key that is asked for brings the lean to the aim, however far the ground has turned away', () => {
  fly(THREE.three, 'land', f => {
    f.throttle = 1;
    f.stageNext();
    f.step(1 / 60);
    countLeanFrom(f, bodyUp(f.pos, f.universalTime));
    const go = (seconds, input = {}) => {
      for (let t = 0; t < seconds; t += 1 / 60) {
        f.step(1 / 60, input);
        if (!f.lastThrust && f.stage < 2) {
          f.stageNext();
          f.step(1 / 60);
        }
      }
    };
    while (!steerOf(f, 80, true).press && f.time < 120) go(0.5);
    go(1.5, D);
    go(4);
    go(1.25, D);
    // Pictures 176 to 178: laid too far, and a hundred seconds on the way to the east.
    go(100);
    const lean = leanOf(f),
      steer = steerOf(f, 80, true);
    assert.ok(lean > 84, String(lean));
    assert.equal(steer.press, 'less');
    const key = shotKey(f, false, false);
    go(0.3, {A: {yaw: -1}, D: {yaw: 1}, W: {pitch: 1}, S: {pitch: -1}}[key]);
    assert.ok(leanOf(f) < lean - 1, `${key}: ${lean} to ${leanOf(f)}`);
  });
});
test('once the engine is shut the hints keep to the shot, and one that does not come down is told so', () => {
  const shut = {
    ...{rocket: true, aircraft: false, fromHome: true, started: true, onGround: false, crashed: false},
    ...{
      controllable: true,
      piloted: false,
      altitude: 62200,
      vertical: 257,
      speed: 2435,
      thrusting: false,
      tilt: 80
    },
    ...{apoapsis: 261000, periapsis: 31400, nextStage: [], chute: 'none', planned: false, maxAltitude: 62200},
    ...{touch: false, reachesOrbit: true, aim: 'far', shooter: true, engineReady: true, throttled: true}
  };
  // Pictures 183 to 186.
  assert.match(guidePrompt({...shut, ahead: 2812000}).text, /このまま落ちるのを待つ · 約 2812 km 先$/);
  assert.match(guidePrompt(shut).text, /このまま落ちるのを待つ$/);
  assert.equal(guidePrompt(shut).key, '');
  assert.match(
    guidePrompt({...shut, engineReady: false, powerless: true, ahead: 273000}).text,
    /^燃料を使いきりました · このまま落ちるのを待つ · 約 273 km 先$/
  );
  const edge = guidePrompt({...shut, thrusting: true, throttled: false, shutNow: 2889000, shutEdge: true});
  assert.equal(edge.key, 'X');
  assert.doesNotMatch(edge.text, /km/);
  // Pictures 162 to 165.
  const past = guidePrompt({
    ...shut,
    thrusting: true,
    throttled: false,
    shutNow: 2410000,
    shutPassed: 2492000
  });
  assert.match(past.text, /^いちばん遠い所（約 2492 km）は過ぎました · いま止めると 約 2410 km 先$/);
  const gone = {
    ...shut,
    gone: true,
    powerless: true,
    engineReady: false,
    apoapsis: Infinity,
    farBefore: 2592000
  };
  assert.match(flightGoal(gone).text, /もう落ちてきません/);
  assert.equal(guidePrompt({...gone, thrusting: true, throttled: false}), null);
  assert.match(flightGoal({...gone, moon: 'passing', about: MOON}).text, /モナカの近くまで来ました/);
  assert.doesNotMatch(flightGoal({...gone, moon: 'passing', about: MOON}).text, /マニューバ/);
});
test('above the thick air a press comes to rest at the aim, and none is asked for just before 35 km', () => {
  for (const [parts, aim] of [
    [TWO.offered, 84],
    [THREE.three, 88],
    [THREE['three as it was put together'], 88]
  ])
    fly(parts, 'land', f => {
      f.throttle = 1;
      f.stageNext();
      f.step(1 / 60);
      countLeanFrom(f, bodyUp(f.pos, f.universalTime));
      const go = (seconds, input = {}) => {
          for (let t = 0; t < seconds - 1e-9; t += 1 / 60) {
            f.step(1 / 60, input);
            if (!f.lastThrust && f.stage < 2 && f.time < 60) {
              f.stageNext();
              f.step(1 / 60);
            }
          }
        },
        rests = [];
      let most = 0;
      while (f.time < 125) {
        const steer = steerOf(f, aim, true);
        if (steer.press) {
          const height = f.orbit.altitude;
          go(steer.seconds, steer.press === 'more' ? D : A);
          go(5);
          assert.ok(!(height < 35000 && f.orbit.altitude > 35000 && leanOf(f) > aim + 5), String(leanOf(f)));
          rests.push(Math.round(leanOf(f)));
          most = Math.max(most, leanOf(f));
        } else go(0.5);
      }
      // (Pictures 176 to 181: 92 and 96 for 80.)
      assert.ok(most < aim + 4, `${rests} for ${aim}`);
      assert.ok(Math.abs(leanOf(f) - aim) < 5 && rests.length <= 4, `${rests} for ${aim}`);
    });
});

test('no lean is told at which it sinks with its engine burning; and a flight does not talk it into one', () => {
  const [parts] = Object.values(LONG),
    {best} = done(judge(parts));
  assert.ok(best.lean <= 84 && best.flattest === 84, JSON.stringify(best));
  assert.equal(learned(best, {far: best.range * 1.3, lean: 88}).lean, 84);
  // Held at 88 all the same, as he held it (pictures 186 to 200): it sinks, and X is asked for at the end only.
  const {came, tumbled} = shotBy(parts, 90, {press: ({seconds}) => seconds, blind: 3}, {late: true});
  assert.equal(tumbled, false);
  assert.ok(came > 2.4e6, String(came));
});
test('sinking while its engine burns, a shot keeps its hints and is not sent straight up again', () => {
  const s = {
    ...{lean: 88, aim: 88, speed: 1500, off: 12, held: 0, rate: 0, late: true, height: 36800},
    grip: {share: 0, air: 0, helm: 1, pressure: 2100}
  };
  assert.equal(shotSteer(s).why, 'there');
  assert.equal(shotSteer({...s, lean: 95}).why, 'air');
  assert.equal(shotSteer({...s, lean: 3}).why, 'high');
  const sinking = {
    ...{rocket: true, aircraft: false, fromHome: true, started: true, onGround: false, crashed: false},
    ...{
      controllable: true,
      piloted: false,
      altitude: 36800,
      vertical: -51,
      speed: 1600,
      thrusting: true,
      tilt: 88
    },
    ...{
      apoapsis: 37500,
      periapsis: -200000,
      nextStage: [],
      chute: 'none',
      planned: false,
      maxAltitude: 37500
    },
    ...{touch: false, reachesOrbit: true, aim: 'far', shooter: true, engineReady: true, throttled: false},
    shotWay: {lean: 88, throttle: 1, now: 1, fast: true, stop: 48000, late: 24000, steer: shotSteer(s)}
  };
  assert.match(guidePrompt(sinking).text, /このまま · 止めるときは知らせます$/);
});
test('under fine control a key is held for as long as it then takes', () => {
  for (const parts of [flightOne(), pointedOne()])
    fly(parts, 'land', f => {
      f.throttle = 1;
      f.stageNext();
      while (!((f.telemetry.surfaceSpeed ?? 0) > 60)) f.step(1 / 60);
      const {seconds, until} = steerOf(f, 30, false, true),
        full = steerOf(f, 30).seconds;
      assert.ok(seconds > full * 1.8, `${seconds} and ${full}`);
      for (let t = 0; t < seconds - 1e-9; t += 1 / 120) f.step(1 / 120, {yaw: 0.25});
      assert.ok(Math.abs(leanOf(f) - until) < 6, `${leanOf(f)} for ${until}`);
    });
});
test('the card offers what the hall offers, and says where its figure is under what was flown', () => {
  const best = {lean: 84, throttle: 1, range: 2391000, stop: 61000, late: 26000},
    tank = {kind: 'tank', lean: 88, throttle: 1, range: 2671000, stop: 42000, late: 24000, parts: []},
    [wish] = farWishes({full: best, limit: null, best}, [tank], 2064000, 84, 2731000);
  assert.equal(wish.label, '伸ばす');
  assert.equal(wish.how, betterWords(tank, {told: 2391000, flown: 2731000}));
  assert.match(wish.how, /約 2,671 km · いまの形の見積もりは 約 2,391 km、飛んだ最高は 約 2,731 km）$/);
  assert.doesNotMatch(betterWords(tank, {told: 2391000, flown: 2064000}), /見積もり/);
});
test('after it has hit, the highest point is that of the flight', () => {
  const down = {
    ...{rocket: true, aircraft: false, fromHome: true, started: true, onGround: false, crashed: false},
    ...{controllable: true, piloted: false, altitude: 21, vertical: 3, speed: 40, thrusting: false, tilt: 80},
    ...{apoapsis: 24, periapsis: -600000, nextStage: [], chute: 'none', planned: false, maxAltitude: 1083000},
    ...{
      touch: false,
      reachesOrbit: true,
      shooter: true,
      engineReady: false,
      powerless: true,
      throttled: false
    }
  };
  assert.match(guidePrompt(down).text, /最高点は 1083 km$/);
});
