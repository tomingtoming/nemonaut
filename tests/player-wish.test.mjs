// What happened is known to the game; what was wanted only to the player. The card tells the flight in order and with
// figures, what could help stands under wishes, and only a goal that was taken is measured.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
import {flightOutcome} from '../dist/flight-result.js';
import {flightGoal, guidePrompt} from '../dist/flight-guide.js';
import {aim, isAway, offerAgain, putAway, reachedAim, takeAim} from '../dist/aims.js';
import {foresee, mayBe} from '../dist/foresight.js';
import {orbitCapability} from '../dist/orbit-capability.js';
import {heightStraightUp} from '../dist/shot.js';
import {orbitReach} from '../dist/info-hub.js';
import {beginnerRocket} from '../dist/beginner-craft.js';
import {preset} from '../dist/catalog.js';

const missile = {
  ...{crashed: true, settled: null, flew: true, reached: new Set(), craft: 'rocket'},
  ...{failure: {type: 'capsule', cause: 'impact', speed: 900.4}, maxAltitude: 61000, distance: 240000},
  ...{fastest: 1410, last: 900.4, time: 330, chute: false, chuteUsed: false, design: true, tank: true},
  far: [{how: 'タンクを長く（約 300 km）', label: '伸ばす'}]
};
test('a rocket that hit far away: height, reach and speed are told, and nothing calls it a failure', () => {
  const card = flightOutcome(missile);
  assert.equal(card.title, '地面に当たりました');
  assert.deepEqual(card.lines, ['最高点 61 km。出発点から 240 km 先に、秒速 900 m で当たりました。']);
  assert.deepEqual(card.figures, [
    ['最高高度', '61 km'],
    ['出発点からの距離', '240 km'],
    ['最大の速さ', '1,410 m/s'],
    ['最後の速さ', '900 m/s'],
    ['飛行時間', '5分30秒'],
    ['はじめにこわれた所', 'コマンドポッド · 当たって']
  ]);
  // The likeliest first, the other way as well, and never more than three.
  assert.deepEqual(
    card.wishes.map(w => [w.wish, w.label, w.id]),
    [
      ['もっと遠くへ当てたいなら', '伸ばす', 'far'],
      ['ゆっくり降ろしたいなら', '付ける', 'hard']
    ]
  );
  assert.equal(flightOutcome({...missile, onWater: true}).title, '水面に当たりました');
  // Without a design to go back to there is no button that could do nothing.
  assert.ok(flightOutcome({...missile, design: false}).wishes.every(w => !w.label));
});
test('a landing that broke an engine, one that turned over, one that came apart: each says what was', () => {
  const soft = flightOutcome({
    ...missile,
    ...{chute: true, chuteUsed: true, distance: 300, failure: {type: 'engine', cause: 'impact', speed: 9.2}}
  });
  assert.match(soft.lines[0], /^秒速 9 m で着地し、.*がこわれました。$/);
  assert.equal(soft.wishes[0].wish, 'ゆっくり降ろしたいなら');
  const over = flightOutcome({...missile, far: undefined, cause: {kind: 'tumble'}, told: '転倒しました。'});
  assert.deepEqual([over.wishes[0].wish, over.wishes[0].id], ['まっすぐ上げたいなら', 'tumbles']);
  assert.equal(
    flightOutcome({...missile, failure: {type: 'capsule', cause: 'structural', speed: 300}}).title,
    '機体がばらばらになりました'
  );
  assert.ok(
    flightOutcome({...missile, settled: 'land', crashed: false, failure: null, chuteUsed: true}).figures
      .length >= 5
  );
});
test('the figures that nobody has measured are left out, not made up', () => {
  const {distance: _d, fastest: _f, last: _l, ...bare} = missile;
  assert.deepEqual(
    flightOutcome(bare).figures.map(([name]) => name),
    ['最高高度', '飛行時間', 'はじめにこわれた所']
  );
});

const up = {
  ...{rocket: true, aircraft: false, fromHome: true, backHome: false, started: true, onGround: false},
  ...{crashed: false, controllable: true, piloted: false, altitude: 20000, vertical: 300, speed: 500},
  ...{thrusting: true, tilt: 70, apoapsis: 50000, periapsis: -600000, nextStage: [], chute: 'none'},
  ...{planned: false, maxAltitude: 20000, touch: false, reachesOrbit: true}
};
test('a goal is an offer until it is taken: then it is measured, and it can be left again', () => {
  const offered = flightGoal({...up, aim: null});
  assert.deepEqual([offered.text, offered.offer], ['たとえば：高度70 kmで宇宙へ', 'space']);
  const taken = flightGoal({...up, aim: 'space'});
  assert.deepEqual([taken.text, taken.offer], ['目標：高度70 kmで宇宙へ · あと 50 km', undefined]);
  assert.match(flightGoal({...up, aim: 'orbit'}).text, /^目標：高度70 km/);
  assert.equal(flightGoal({...up, aim: null, passed: () => true}), null);
  const first = {aim: 'high', text: '高度1000 mまで上がる', left: ' · あと 400 m'},
    plane = {...up, rocket: false, aircraft: true, first};
  assert.equal(flightGoal({...plane, aim: null}).text, 'たとえば：高度1000 mまで上がる');
  assert.equal(flightGoal({...plane, aim: 'high'}).text, '目標：高度1000 mまで上がる · あと 400 m');
  // On the pad as well, and past space.
  const pad = {...up, started: false, onGround: true, maxAltitude: 0, altitude: 0};
  assert.equal(flightGoal({...pad, aim: null}).offer, 'space');
  assert.equal(flightGoal({...pad, aim: null, before: new Set(['space'])}).offer, 'orbit');
  const space = {...up, altitude: 80000, maxAltitude: 80000};
  assert.match(flightGoal({...space, aim: null}).text, /^宇宙に到達！ つぎは、たとえば：/);
  assert.match(flightGoal({...space, aim: 'orbit'}).text, /^宇宙に到達！ つぎの目標：/);
});
test('where the nose belongs is said to one who is out for an orbit or for space, and to nobody else', () => {
  assert.equal(guidePrompt({...up, aim: null}), null);
  assert.match(guidePrompt({...up, aim: 'orbit'}).text, /目標 34°/);
  assert.match(guidePrompt({...up, aim: 'space'}).text, /まっすぐ上へ/);
  assert.match(guidePrompt({...up, aim: null, uprightTo: 24000}).text, /かたむけると転倒/);
  // It dives with its engine lit: it may be meant to.
  const dive = {...up, vertical: -200, tilt: 150, apoapsis: 21000};
  assert.equal(guidePrompt({...dive, aim: null}), null);
  assert.match(guidePrompt({...dive, aim: 'space'}).text, /地面へ向けて噴射/);
});
test('one aim at a time; reached or put away it is gone', () => {
  takeAim('space');
  takeAim('orbit');
  assert.equal(aim(), 'orbit');
  reachedAim(['space']);
  assert.equal(aim(), 'orbit');
  reachedAim(['space', 'orbit']);
  assert.equal(aim(), null);
  takeAim('sea');
  putAway('sea');
  reachedAim(['high']);
  assert.deepEqual([aim(), isAway('sea')], [null, true]);
  offerAgain();
  assert.equal(isAway('sea'), false);
});
test('the hall foresees with figures and puts a wish before what it offers', () => {
  const parts = beginnerRocket(),
    says = foresee({id: 'hard', text: '秒速 9 m で着地して', grave: 54}, 'rocket', parts);
  assert.equal(says.text, '秒速 9 m で着地しそう');
  assert.equal(says.wish, 'ゆっくり降ろしたいなら');
  assert.equal(mayBe({id: 'tumbles', text: '', grave: 58}), '途中で転倒しそう');
});
test('how far a craft goes is told as a height; what is left to orbit only to one who is out for it', () => {
  const small = beginnerRocket(),
    reach = orbitCapability(small, 'land');
  assert.equal(reach.verdict, 'short');
  const free = orbitReach(small, reach, false),
    goes = orbitReach(small, reach, true);
  assert.match(free.value, /^高度 \d+ km$/);
  assert.equal(free.more, '', 'the distance only once it has been judged');
  assert.match(goes.more, /^軌道まで あと [\d,]+ m\/s$/);
  // (Flown straight up by hand it comes to 118 km: tests/flight-flow.test.mjs has the same craft in space.)
  assert.ok(Math.abs(heightStraightUp(small) - 118400) < 12000, String(heightStraightUp(small)));
  const large = preset('crew-launcher');
  assert.equal(orbitReach(large, orbitCapability(large, 'land'), false).value, '軌道');
});

/** Every text of a module as the player may read it: comments and names in the code are none. */
function texts(file) {
  const list = [],
    walk = node => {
      if (
        ts.isStringLiteral(node) ||
        ts.isNoSubstitutionTemplateLiteral(node) ||
        ts.isTemplateHead(node) ||
        ts.isTemplateMiddleOrTemplateTail(node)
      )
        list.push(node.text);
      ts.forEachChild(node, walk);
    };
  walk(ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true));
  return list;
}
const MODULES = [
    ...[
      'aims',
      'wishes',
      'flight-result',
      'flight-lesson',
      'flight-record',
      'flight-flow-ui',
      'flight-guide'
    ],
    ...['flight-menu', 'no-go', 'first-goals', 'first-steps', 'climb-coach', 'burn-coach', 'foresight'],
    ...['craft-will', 'craft-summary', 'first-build', 'recovery-result', 'info-hub', 'staging-panel'],
    ...['aero-panel', 'workshop-toolbar', 'frame-loop', 'ksp-layout']
  ],
  JUDGES =
    /こわれてしま|届きません|届かな|足りな|足りません|不足|すぎました|すぎます|すぎて|すぎ！|なおす|なおし|直す|直し|失敗|残念/,
  // Said again from the start; and a course, which has a place it leads to because the player has given it one.
  PLAIN = /やり直|道すじを?(直|なお)|軌道マップで直す|大きすぎます/g;
test('no text about a craft or a flight regrets, blames or mends', () => {
  const found = MODULES.flatMap(name =>
    texts('src/' + name + '.ts')
      .filter(text => JUDGES.test(text.replace(PLAIN, '')))
      .map(text => name + ': ' + text)
  );
  assert.deepEqual(found, []);
});
