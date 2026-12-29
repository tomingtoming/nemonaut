import {pointPhase, RailsRetry} from '../dist/auto-warp.js';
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
  approachPhase,
  APPROACH_LEAD,
  launchPhase
} from '../dist/auto-warp.js';
import {WARP_LEAD} from '../dist/maneuver-warp.js';

const free = {physicalStop: '', refusal: '', railsBlocker: ''};
const wait = (seconds, more = {}) => ({
  key: 'burn',
  event: '点火まで',
  eventIn: seconds + 90,
  coast: seconds,
  physical: seconds + 75,
  hold: '',
  rails: '',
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
  for (const left of [100000, 5000, 4999, 500, 499, 50, 49, 25, 24.9, 5, 4.9, 2, 1.9, 1, 0.9, 0])
    levels.push(autoWarpLevel({...wait(0), coast: left, physical: left}, free));
  assert.deepEqual(levels, [10000, 10000, 1000, 1000, 100, 100, 50, 50, 10, 10, 4, 4, 2, 2, 1, 1]);
  // One frame at a level never runs past the wait: 64 steps of 1/120 s is the most a frame advances
  // below 100×, and the coast above is cut to the budget by the frame loop.
  for (const level of WARP_LEVELS.filter(l => l > 1 && l <= 50))
    assert.ok(Math.min(64 / 120, 0.1 * level) <= level * LEVEL_SECONDS);
});
test('it selects only what the player could select at that moment', () => {
  const long = {...wait(0), coast: 1e6, physical: 1e6};
  assert.equal(autoWarpLevel(long, {...free, railsBlocker: 'スロットルが入ったまま'}), 50);
  assert.equal(autoWarpLevel(long, {...free, refusal: '高度 70 km より下では 4× までです'}), 4);
  assert.equal(autoWarpLevel(long, {...free, physicalStop: '着地'}), 100000, 'fast time has its own rule');
  // A day and a half to a moon is still seen going by; the months between planets are not.
  assert.equal(autoWarpLevel({...long, coast: 120000}, free), 10000);
  assert.equal(autoWarpLevel({...long, coast: 5e6}, free), 1000000);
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
  assert.match(d.status, /^自動運転が加速中 · 点火まで 1時間 24分 50秒$/);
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
  assert.match(d.status, /^自動加速は待機中 · 操縦入力 · 点火まで/);
  d = decideAutoWarp(autoWarpIdle(), input({phase: {...wait(0), eventIn: 14, coast: 0, physical: 0}}));
  assert.equal(d.status, '自動加速を終了 · 点火まで 0分 14秒');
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
test('an automatic burn waits until its start, on rails only at rest; burning and "now" burns do not wait', () => {
  const f = {universalTime: 1000},
    session = {owner: f, state: 'waiting', lit: false, plan: {startTime: 2000}};
  assert.deepEqual(burnPhase(session, f, WARP_LEAD), {
    key: 'burn',
    event: '点火まで',
    eventIn: 1000,
    coast: 1000 - WARP_LEAD,
    physical: 1000 - PHYSICAL_LEAD,
    rails: '',
    hold: ''
  });
  const aligning = burnPhase({...session, state: 'aligning'}, f, WARP_LEAD);
  // Settling: stepped time (up to 50×) may pass with the session flying every step, rails may not.
  assert.equal(aligning.coast, 1000 - WARP_LEAD);
  assert.equal(aligning.physical, 0);
  assert.equal(autoWarpLevel(aligning, free), 50);
  const pointed = {...session, angle: 0.001},
    turning = rate => ({...f, omega: {length: () => rate}});
  for (const [rate, level] of [
    [0.02, 50],
    [0.0001, 1000]
  ]) {
    const owner = turning(rate);
    assert.equal(autoWarpLevel(burnPhase({...pointed, owner}, owner, WARP_LEAD), free), level);
  }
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
test('the orbital ascent waits only in its coast', () => {
  assert.equal(ascentPhase({done: false, insertion: 'raise', coastRemaining: 0}), null);
  assert.equal(ascentPhase({done: false, insertion: 'circularise', coastRemaining: 0}), null);
  assert.equal(ascentPhase({done: false, insertion: 'coast', coastRemaining: 0}), null);
  assert.equal(ascentPhase({done: true, insertion: 'coast', coastRemaining: 50}), null);
  assert.equal(ascentPhase(null), null);
  const coast = ascentPhase({done: false, insertion: 'coast', coastRemaining: 120});
  assert.equal(coast.physical, 120);
  assert.equal(coast.eventIn, 120);
  // Counted down to the ignition like every other readout, warped only until the turn for it begins.
  const turning = ascentPhase({done: false, insertion: 'coast', coastRemaining: 120, ignitionIn: 131});
  assert.equal(turning.eventIn, 131);
  assert.equal(turning.coast, 120);
});
test('switched on with nothing to do, the status says why the warp stays at 1×', () => {
  const busy = decideAutoWarp(autoWarpIdle(), input({busy: '動力飛行中'}));
  assert.equal(busy.warp, null);
  assert.equal(busy.status, '自動加速は待機中 · 動力飛行中は1倍');
  assert.equal(decideAutoWarp(autoWarpIdle(), input({busy: '動力飛行中', selected: 4})).status, null);
  assert.equal(decideAutoWarp(autoWarpIdle(), input({})).status, null, 'no autopilot: nothing to say');
  assert.equal(decideAutoWarp(autoWarpIdle(), input({enabled: false, busy: '動力飛行中'})).status, null);
});
test('the way to a burn flown by hand steps up and down again and ends a minute before the ignition', () => {
  let left = 1500,
    d = {memory: autoWarpIdle(), warp: null},
    warp = 1;
  const seen = [];
  for (let i = 0; i < 100000; i++) {
    const phase = approachPhase(left);
    d = decideAutoWarp(d.memory, input({phase, selected: warp}));
    warp = d.warp ?? warp;
    if (seen.at(-1) !== warp) seen.push(warp);
    if (!phase) break;
    left -= warp / 60;
  }
  assert.deepEqual(seen, [1000, 100, 50, 10, 4, 2, 1]);
  assert.ok(left > APPROACH_LEAD && left < APPROACH_LEAD + 1.01, String(left));
});
test('「ここまで早送り」 ends half a minute before its point, or at the moment it names itself', () => {
  const ap = {event: '遠点 Ap まで', universalTime: 1000};
  assert.equal(pointPhase(ap, 100).coast, 870);
  assert.equal(pointPhase(ap, 100).eventIn, 900);
  assert.equal(pointPhase(ap, 969.5), null);
  assert.equal(pointPhase({...ap, lead: 0}, 969.5).coast, 30.5);
});
test('the line names an autopilot only where one flies: else the button the player pressed', () => {
  const said = phase => decideAutoWarp(autoWarpIdle(), input({phase, selected: 1})).status;
  assert.match(said(wait(5000)), /^自動運転が加速中 · 点火まで/);
  assert.match(said(approachPhase(5000)), /^噴射前まで早送り中 · 点火まで/);
  assert.match(
    said(pointPhase({event: '遠点 Ap まで', universalTime: 1000}, 100)),
    /^ここまで早送り中 · 遠点 Ap まで/
  );
});

test('a refusal of the rails holds for a while, longer when repeated, and never for an earlier clock or another vessel', () => {
  const rails = new RailsRetry();
  assert.equal(rails.waits('a', 0), false);
  // Stopped at the edge of the Moon's sphere, then a new flight or a loaded one with an earlier clock.
  rails.refused('a', 26000, 5);
  assert.equal(rails.waits('a', 26010), true);
  assert.equal(rails.waits('b', 26010), false);
  assert.equal(rails.waits('a', 2703), false, 'the clock went back');
  assert.equal(rails.waits('a', 26020), false);
  rails.refused('a', 26021, 0);
  assert.equal(rails.waits('a', 26060), true, 'refused again at once: 40 s');
  assert.equal(rails.waits('a', 26061), false);
  rails.refused('a', 2703, 0);
  assert.equal(rails.waits('a', 2724), false, 'a new series starts with the short wait');
});

test('a wait long enough for the rails says why it stays at 50×', () => {
  const near = decideAutoWarp(
    autoWarpIdle(),
    input({phase: wait(20000, {key: 'point', event: '遠点 Ap まで'}), railsBlocker: '他機体への接近'})
  );
  assert.equal(near.warp, 50);
  assert.match(near.status, / · 50倍まで：他機体への接近$/);
  const free = decideAutoWarp(autoWarpIdle(), input({phase: wait(20000)}));
  assert.equal(free.warp, 10000);
  assert.doesNotMatch(free.status, /50倍/);
});

test('the autopilot indicator offers the setting while an autopilot waits, and only then', async () => {
  const {autoWarpOffered, stepAutoWarp} = await import('../dist/auto-warp-ui.js'),
    frame = {selected: 1, physicalStop: '', refusal: '', railsBlocker: ''},
    wait = launchPhase(3600);
  stepAutoWarp({...frame, phase: wait});
  assert.equal(autoWarpOffered(), true);
  // Offered, not forced: without the setting the warp stays where it is.
  assert.equal(stepAutoWarp({...frame, phase: wait}).warp, null);
  stepAutoWarp({...frame, phase: null});
  assert.equal(autoWarpOffered(), false);
});
