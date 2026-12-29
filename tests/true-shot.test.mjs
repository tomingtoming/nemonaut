// What is told of a shot is what the craft bears: judged by flying it, with the rockets of a newcomer who was told
// 1,346 km and 60°, obeyed three times and broke his wings three times (n5-far).
import test from 'node:test';
import assert from 'node:assert/strict';
import {first, second, stubby, third} from './support/far-craft.mjs';
import {fly} from './support/hall-craft.mjs';
import {climbStability, DESIGN_LIMIT} from '../dist/aero-stability.js';
import {weightOf} from '../dist/craft-figures.js';
import {farWishes, limitWords, reachWords} from '../dist/far-words.js';
import {brokeInAir, noteMoment, recordOf, tellCause} from '../dist/flight-record.js';
import {flightOutcome} from '../dist/flight-result.js';
import {guidePrompt} from '../dist/flight-guide.js';
import {improve, judge} from '../dist/shot-judge.js';
import {trial} from '../dist/shot-trial.js';
import {answering, bearing} from '../dist/shot-worker.js';

const done = work => {
  for (;;) {
    const next = work.next();
    if (next.done) return next.value;
  }
};
const near = (a, b, share) => assert.ok(Math.abs(a / b - 1) < share, a + ' for ' + b);
test('the rebuilt rockets are his', () => {
  for (const [craft, mass] of [
    [first(), 2920],
    [second(), 3410],
    [third(), 7750]
  ])
    near(weightOf(craft).mass, mass, 0.01);
});
test('what he was told to do breaks the third, at the speeds he saw; what he did before does not', () => {
  const told = trial(third(), {lean: 60});
  assert.equal(told.lost, 'breaks');
  assert.ok(told.speed > 450 && told.speed < 800, String(told.speed));
  assert.equal(trial(third(), {lean: 40}).lost, null);
  assert.equal(trial(stubby(), {lean: 45, throttle: 0.6}).lost, 'tumbles');
});
test('the first two are told what they flew', () => {
  for (const [craft, flown] of [
    [first(), 317000],
    [second(), 459000]
  ]) {
    const v = done(judge(craft));
    assert.equal(v.limit, null);
    near(v.best.range, flown, 0.15);
    assert.equal(limitWords(v), '');
    assert.match(reachWords(v), /^遠くへ撃てば 約 \d+ km（かたむき 4\d°）$/);
  }
});
test('the third is told a shot it survives, what stops it at full thrust, and one change that neither breaks nor tumbles', () => {
  const parts = third(),
    v = done(judge(parts));
  assert.equal(v.limit.how, 'breaks');
  assert.ok(v.full.lean < v.limit.lean);
  assert.ok(v.best.throttle < 1 && v.best.range > v.full.range);
  // It comes through, and five degrees lower as well.
  for (const more of [0, 5])
    assert.equal(trial(parts, {lean: v.best.lean + more, throttle: v.best.throttle}).lost, null);
  assert.match(limitWords(v), /^全開では、\d\d° まで寝かせると翼が折れそう$/);
  const better = done(improve(parts, v.best.range, true)),
    // (With the engine shut in time it goes farther as it is than its fins alone would add.)
    [change] = better;
  assert.ok(change);
  assert.equal(trial(change.parts, change).lost, null);
  // Done, the hall does not ask to have it undone.
  assert.ok(climbStability(change.parts).worst.share <= DESIGN_LIMIT);
  const wishes = farWishes(v, better, 13200, 60);
  assert.ok(
    wishes.some(w =>
      /^推力を\d\d%にして、\d\d° くらいまでかたむけ(る|て、途中でエンジンを止める)（さっきは 60°・約 [\d,]+ km）$/.test(
        w.how
      )
    )
  );
  assert.ok(wishes.every(w => !/短く/.test(w.how)));
});
test('with its fins short and thick it is not told a distance, and is offered fins that hold', () => {
  const parts = stubby(),
    v = done(judge(parts));
  assert.equal(v.best, null);
  assert.match(reachWords(v), /^かたむけると、(翼が折れそう|転倒しそう)$/);
  const fins = done(improve(parts, 0, true)).find(b => b.kind === 'fins');
  assert.ok(fins);
  assert.equal(trial(fins.parts, fins).lost, null);
});
test('where nothing better is known that is said, and nothing that would be worse', () => {
  const best = {lean: 45, throttle: 1, range: 486000},
    v = {full: best, limit: null, best};
  const [told, ...more] = farWishes(v, [], 480000, 44);
  assert.match(told.how, /^この作りでの見積もり（約 486 km）まで飛びました。/);
  assert.deepEqual(more, []);
  // Of a flight that fell short, and of a craft nobody has a figure for, that is not said.
  assert.doesNotMatch(farWishes(v, [], 158000, 56)[0].how, /まで飛びました/);
  assert.deepEqual(farWishes({full: null, limit: null, best: null}, [], 158000, 56), []);
  assert.deepEqual(farWishes(null, null, 1000, null), []);
  const list = farWishes(v, [{kind: 'tank', lean: 45, throttle: 1, range: 600000, parts: []}], 100000, 20);
  assert.deepEqual(
    list.map(w => w.label),
    ['伸ばす', '']
  );
});
test('the worker tells what it knows as it goes, and says when it is done', () => {
  const said = [];
  done(answering({id: 7, parts: first(), better: null}, a => said.push(a)));
  assert.ok(said.every(a => a.id === 7));
  assert.deepEqual(
    said.map(a => a.done),
    [...said.slice(1).map(() => false), true]
  );
  assert.ok(said.at(-1).verdict.best.range > 250000);
});
/** The fourth flight: laid over once more at speed, until a fin goes. */
const broken = () =>
  fly(third(), 'land', f => {
    f.throttle = 1;
    f.stageNext();
    for (let i = 0; i < 120 * 60 && !f.failureEvents.length; i++) {
      const yaw = (f.telemetry.surfaceSpeed ?? 0) > 60 && (i < 120 * 5 || f.time > 24) ? 0.5 : 0;
      f.step(1 / 120, {yaw});
      noteMoment(f, {pull: 0, side: yaw, auto: false});
    }
    const [event] = f.failureEvents;
    return {cause: brokeInAir(recordOf(f), event), event, throttle: f.throttle};
  });
test('a wing that gives way is told on the first line, though the craft flew on for minutes after it', () => {
  const {cause, event} = broken();
  assert.equal(event.cause, 'structural');
  assert.match(tellCause(cause), /空中で翼が折れました（秒速 \d+ m）/);
  const card = flightOutcome({
    ...{
      crashed: true,
      settled: null,
      flew: true,
      reached: new Set(),
      craft: 'rocket',
      told: tellCause(cause)
    },
    ...{cause: {kind: 'load'}, failure: {type: 'capsule', cause: 'scrape', speed: 12}, maxAltitude: 12000},
    ...{distance: 13200, last: 88, fastest: 640, time: 180, chute: false, chuteUsed: false, design: true},
    first: {type: event.type, cause: event.cause},
    far: [{how: 'フィンを大きく、厚く', label: '変える', kind: 'fins'}]
  });
  assert.equal(card.title, '地面に当たりました');
  assert.match(card.lines[0], /翼が折れました/);
  assert.equal(card.lines[1], '最高点 12 km。出発点から 13.2 km 先に、秒速 88 m で当たりました。');
  assert.equal(card.figures.find(([n]) => n === 'はじめにこわれた所')[1], '翼 · 空中で折れて');
  assert.deepEqual([card.wishes[0].wish, card.wishes[0].id], ['もっと遠くへ当てたいなら', 'far']);
  assert.ok(card.wishes.every(w => !/高く|折れない/.test(w.wish)));
});
test('a rocket that fell from the sky has hit the ground, though the part that broke slid on it', () => {
  const card = flightOutcome({
    ...{crashed: true, settled: null, flew: true, reached: new Set(), craft: 'rocket'},
    ...{failure: {type: 'shapedWing', cause: 'scrape', speed: 40}, maxAltitude: 2095000, distance: 502000},
    ...{last: 40, time: 5400, chute: false, chuteUsed: false}
  });
  assert.equal(card.title, '地面に当たりました');
  assert.match(card.lines[0], /出発点から 502 km 先に、秒速 40 m で当たりました/);
});
test('in flight it stands over the console before anything else', () => {
  const text = '速いまま大きくかたむけて、空中で翼が折れました · そのとき推力は0%になりました',
    now = guidePrompt({
      ...{rocket: true, aircraft: false, fromHome: true, started: true, onGround: false, crashed: false},
      ...{controllable: true, piloted: false, altitude: 7000, vertical: 100, loss: text, tumbled: true},
      ...{nextStage: [], chute: 'none', tilt: 60, apoapsis: 9000, periapsis: -600000, maxAltitude: 7000}
    });
  assert.deepEqual([now.text, now.level, now.first], [text, 'warn', true]);
});
