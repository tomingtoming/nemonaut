import test from 'node:test';
import assert from 'node:assert/strict';
import {
  WARP_LEVELS,
  LEVEL_SECONDS,
  PHYSICAL_LEAD,
  autoWarpIdle,
  autoWarpLevel,
  decideAutoWarp,
  burnPhase,
  ascentPhase,
  descentPhase
} from '../dist/auto-warp.js';
import {WARP_LEAD} from '../dist/maneuver-warp.js';

const free = {physicalStop: '', refusal: '', railsBlocker: ''};
const wait = (seconds, more = {}) => ({
  key: 'burn',
  event: '噴射まで',
  eventIn: seconds + 90,
  coast: seconds,
  physical: seconds + 75,
  hold: '',
  ...more
});
const input = more => ({enabled: true, phase: null, selected: 1, manual: false, ...free, ...more});

test('the warp list of the page is the list this module chooses from', async () => {
  const {readFile} = await import('node:fs/promises');
  const html = await readFile(new URL('../dist/index.html', import.meta.url), 'utf8'),
    select = html.match(/<select id="warp">(.*?)<\/select>/)[1];
  assert.deepEqual(
    [...select.matchAll(/value="(\d+)"/g)].map(m => Number(m[1])),
    WARP_LEVELS
  );
});
test('the fastest allowed level that the wait can still take, stepping down to 1× before the event', () => {
  const levels = [];
  for (const left of [100000, 5000, 4999, 500, 499, 25, 24.9, 5, 4.9, 2, 1.9, 1, 0.9, 0])
    levels.push(autoWarpLevel({...wait(0), coast: left, physical: left}, free));
  assert.deepEqual(levels, [10000, 10000, 1000, 1000, 50, 50, 10, 10, 4, 4, 2, 2, 1, 1]);
  // One frame at a level never runs past the wait: 64 steps of 1/120 s is the most a frame advances
  // below 1000×, and the coast above is cut to the budget by the frame loop.
  for (const level of WARP_LEVELS.filter(l => l > 1 && l <= 50))
    assert.ok(Math.min(64 / 120, 0.1 * level) <= level * LEVEL_SECONDS);
});
test('it selects only what the player could select at that moment', () => {
  const long = {...wait(0), coast: 1e6, physical: 1e6};
  assert.equal(autoWarpLevel(long, {...free, railsBlocker: '推力設定のある機体'}), 50);
  assert.equal(autoWarpLevel(long, {...free, refusal: '高度 70 km より下では 4× までです'}), 4);
  assert.equal(autoWarpLevel(long, {...free, physicalStop: '着地'}), 10000, 'fast time has its own rule');
  assert.equal(
    autoWarpLevel(long, {physicalStop: '操縦入力', refusal: '操縦キーを押しています', railsBlocker: ''}),
    1
  );
  // Past the alignment lead only physical warp is left, and only while its own budget lasts.
  assert.equal(autoWarpLevel({...wait(0), coast: 0, physical: 60}, free), 4);
  assert.equal(autoWarpLevel({...wait(0), coast: 0, physical: 0}, free), 1);
});
test('switched off, it never touches the warp', () => {
  let memory = autoWarpIdle();
  for (const selected of [1, 4, 1000]) {
    const d = decideAutoWarp(memory, input({enabled: false, phase: wait(5000), selected}));
    assert.equal(d.warp, null);
    assert.equal(d.status, null);
    memory = d.memory;
  }
});
test('a waiting phase is warped and says so; the acting phase after it gets 1× back', () => {
  let d = decideAutoWarp(autoWarpIdle(), input({phase: wait(5000)}));
  assert.equal(d.warp, 10000);
  assert.match(d.status, /^自動運転が加速中 · 噴射まで 1時間 24分 50秒$/);
  d = decideAutoWarp(d.memory, input({phase: wait(600), selected: 10000}));
  assert.equal(d.warp, 1000);
  d = decideAutoWarp(d.memory, input({phase: wait(600), selected: 1000}));
  assert.equal(d.warp, null, 'already selected');
  d = decideAutoWarp(d.memory, input({phase: null, selected: 1000}));
  assert.equal(d.warp, 1);
  assert.match(d.status, /^通常速度へ/);
  d = decideAutoWarp(d.memory, input({phase: null, selected: 4}));
  assert.equal(d.warp, null, 'a warp it did not raise is not taken back');
});
test('before the attitude is set nothing passes, and the status says what it waits for', () => {
  const d = decideAutoWarp(
    autoWarpIdle(),
    input({phase: {...wait(0), coast: 0, physical: 0, hold: '姿勢合わせ中'}})
  );
  assert.equal(d.warp, null);
  assert.equal(d.status, '自動加速は待機中 · 姿勢合わせ中');
});
test('a refusal leaves 1× and names the reason; the end of the wait names the event', () => {
  let d = decideAutoWarp(
    autoWarpIdle(),
    input({phase: wait(5000), physicalStop: '操縦入力', refusal: '操縦キーを押しています'})
  );
  assert.equal(d.warp, null);
  assert.match(d.status, /^自動加速は待機中 · 操縦入力 · 噴射まで/);
  d = decideAutoWarp(autoWarpIdle(), input({phase: {...wait(0), eventIn: 14, coast: 0, physical: 0}}));
  assert.equal(d.status, '自動加速を終了 · 噴射まで 0分 14秒');
});
test('a change by hand holds for the rest of the waiting phase and the next phase is automatic again', () => {
  let d = decideAutoWarp(autoWarpIdle(), input({phase: wait(5000)}));
  assert.equal(d.warp, 10000);
  // The player steps down to 50×.
  d = decideAutoWarp(d.memory, input({phase: wait(4000), selected: 50, manual: true}));
  assert.equal(d.warp, null);
  assert.equal(d.memory.suspended, true);
  for (const selected of [50, 1]) {
    d = decideAutoWarp(d.memory, input({phase: wait(3000), selected}));
    assert.equal(d.warp, null, 'left alone');
  }
  assert.match(d.status, /休止中/);
  // The burn (no phase): the warp chosen by hand is not taken back either.
  d = decideAutoWarp(d.memory, input({phase: null, selected: 4}));
  assert.equal(d.warp, null);
  assert.equal(d.memory.suspended, false);
  // The next wait is warped again.
  d = decideAutoWarp(d.memory, input({phase: wait(5000)}));
  assert.equal(d.warp, 10000);
  // Another kind of wait directly after a suspended one is a new phase too.
  d = decideAutoWarp(d.memory, input({phase: wait(5000), selected: 1, manual: true}));
  assert.equal(d.memory.suspended, true);
  d = decideAutoWarp(d.memory, input({phase: wait(5000, {key: 'descent'})}));
  assert.equal(d.warp, 10000);
});
test('switching the setting off during a warp it raised returns to 1×', () => {
  let d = decideAutoWarp(autoWarpIdle(), input({phase: wait(5000)}));
  d = decideAutoWarp(d.memory, input({enabled: false, phase: wait(5000), selected: 10000}));
  assert.equal(d.warp, 1);
});
test('an automatic burn waits from its alignment to the start; aligning, burning and "now" burns do not', () => {
  const f = {universalTime: 1000},
    session = {owner: f, state: 'waiting', lit: false, plan: {startTime: 2000}};
  assert.deepEqual(burnPhase(session, f, WARP_LEAD), {
    key: 'burn',
    event: '噴射まで',
    eventIn: 1000,
    coast: 1000 - WARP_LEAD,
    physical: 1000 - PHYSICAL_LEAD,
    hold: ''
  });
  const aligning = burnPhase({...session, state: 'aligning'}, f, WARP_LEAD);
  assert.equal(aligning.coast, 0);
  assert.equal(aligning.physical, 0);
  assert.equal(aligning.hold, '姿勢合わせ中');
  assert.equal(aligning.key, 'burn', 'the same phase as the wait after it');
  assert.equal(burnPhase({...session, state: 'burning'}, f, WARP_LEAD), null);
  assert.equal(burnPhase({...session, lit: true}, f, WARP_LEAD), null);
  assert.equal(burnPhase({...session, plan: {startTime: 2000, onAlignment: true}}, f, WARP_LEAD), null);
  assert.equal(burnPhase({...session, owner: {universalTime: 1000}}, f, WARP_LEAD), null);
  assert.equal(burnPhase({...session, owner: null}, f, WARP_LEAD), null);
  assert.equal(burnPhase(null, f, WARP_LEAD), null);
  assert.equal(burnPhase({...session, plan: {startTime: 999}}, f, WARP_LEAD), null);
  const near = burnPhase({...session, plan: {startTime: 1010}}, f, WARP_LEAD);
  assert.equal(near.coast, 0);
  assert.equal(near.physical, 0);
});
test('the orbital ascent waits only in its coast; the return demonstration only after the capsule is released', () => {
  assert.equal(ascentPhase({done: false, insertion: 'raise', coastRemaining: 0}), null);
  assert.equal(ascentPhase({done: false, insertion: 'circularise', coastRemaining: 0}), null);
  assert.equal(ascentPhase({done: false, insertion: 'coast', coastRemaining: 0}), null);
  assert.equal(ascentPhase({done: true, insertion: 'coast', coastRemaining: 50}), null);
  assert.equal(ascentPhase(null), null);
  const coast = ascentPhase({done: false, insertion: 'coast', coastRemaining: 120});
  assert.equal(coast.physical, 120);
  assert.equal(coast.eventIn, 120);
  assert.equal(descentPhase({done: false, released: false}, true), null);
  assert.equal(descentPhase({done: true, released: true}, true), null);
  assert.equal(
    descentPhase({done: false, released: true}, false),
    null,
    'the launch demonstration never waits'
  );
  assert.equal(descentPhase(null, false), null);
  assert.equal(descentPhase({done: false, released: true}, true).physical, Infinity);
});
