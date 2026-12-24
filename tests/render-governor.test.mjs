import test from 'node:test';
import assert from 'node:assert/strict';
import {RenderGovernor, renderLadder, GOVERNOR_DEFAULTS} from '../dist/render-governor.js';

/**
 * Runs `seconds` of frames. `frameMs(level)` is the frame time the "device" delivers at a level. Returns
 * the levels the governor went through.
 */
function run(governor, clock, seconds, frameMs) {
  const seen = [governor.level],
    end = clock.now + seconds * 1000;
  while (clock.now < end) {
    clock.now += frameMs(governor.level);
    if (governor.frame(clock.now)) seen.push(governor.level);
  }
  return seen;
}

test('the ladder lowers resolution first, then bloom levels, then bloom; AO leaves with the first step', () => {
  assert.deepEqual(renderLadder(6, 0.6, true), [
    {scale: 1, bloomLevels: 6, ao: true},
    {scale: 0.85, bloomLevels: 6, ao: false},
    {scale: 0.72, bloomLevels: 6, ao: false},
    {scale: 0.6, bloomLevels: 6, ao: false},
    {scale: 0.6, bloomLevels: 3, ao: false},
    {scale: 0.6, bloomLevels: 0, ao: false}
  ]);
  assert.deepEqual(renderLadder(0, 1), [{scale: 1, bloomLevels: 0, ao: false}]);
  assert.deepEqual(renderLadder(0, 1, true), [{scale: 1, bloomLevels: 0, ao: true}]);
  assert.deepEqual(
    renderLadder(3, 0.8).map(l => l.scale),
    [1, 0.85, 0.85]
  );
  assert.ok(renderLadder(6).every(l => !l.ao));
});

test('on the phone the skin of the craft goes plain after the first step in resolution, and only there', () => {
  const ladder = renderLadder(4, 0.6, false, true);
  assert.deepEqual(
    ladder.map(l => [l.scale, l.bloomLevels, !!l.plainSkin]),
    [
      [1, 4, false],
      [0.85, 4, false],
      [0.85, 4, true],
      [0.72, 4, true],
      [0.6, 4, true],
      [0.6, 3, true],
      [0.6, 0, true]
    ]
  );
  assert.ok(renderLadder(4, 0.6, false).every(l => !l.plainSkin));
  // The rung may bring nothing (a small craft): the governor still gets to the steps below it.
  const cost = [40, 36, 36, 30, 24, 23, 21],
    governor = new RenderGovernor(ladder.length);
  for (let t = 0, i = 0; i < 4000; i++) governor.frame((t += cost[governor.level]));
  assert.equal(governor.level, 6);
  governor.restart(1e6);
  assert.equal(governor.level, 0);
});

test('a device where AO is a small part of the frame still reaches the floor', () => {
  // 40 ms at rung 0, of which AO is 1.2 ms (3%): had AO a rung of its own, dropping it would look
  // useless and freeze the ladder. Each rung here takes 4 ms off; the device is in budget at rung 5.
  const ladder = renderLadder(6, 0.6, true),
    governor = new RenderGovernor(ladder.length),
    clock = {now: 0};
  const seen = run(governor, clock, 60, level => 40 - 1.2 * (ladder[level].ao ? 0 : 1) - 3.6 * level);
  assert.deepEqual(seen, [0, 1, 2, 3, 4, 5]);
  assert.equal(ladder[1].ao, false);
  assert.ok(ladder[1].scale < 1);
});

test('a fast device stays at full quality', () => {
  const governor = new RenderGovernor(6),
    clock = {now: 0};
  assert.deepEqual(
    run(governor, clock, 120, () => 16.7),
    [0]
  );
  assert.deepEqual(
    run(governor, clock, 120, () => 8.3),
    [0]
  );
});

test('a pixel-bound device steps down until it is within budget and stays there', () => {
  const governor = new RenderGovernor(6),
    clock = {now: 0},
    // 30 ms at full resolution, 4 ms less per rung: within the 22 ms budget from rung 2.
    device = level => 30 - 4 * level;
  const seen = run(governor, clock, 60, device);
  assert.deepEqual(seen, [0, 1, 2]);
  // 22 ms is not "comfortable": no probe upward, no oscillation.
  assert.deepEqual(run(governor, clock, 300, device), [2]);
});

test('nothing is measured during the hold after a scene change or a gap', () => {
  const governor = new RenderGovernor(6),
    clock = {now: 0};
  // Slow frames only inside the settle hold, again and again: never judged.
  for (let i = 0; i < 20; i++) {
    governor.settle(clock.now);
    run(governor, clock, (GOVERNOR_DEFAULTS.settleMs - 100) / 1000, () => 50);
  }
  assert.equal(governor.level, 0);
  // A hidden tab: one huge interval, then slow frames for less than the hold, then normal frames.
  clock.now += 60000;
  governor.frame(clock.now);
  run(governor, clock, 2.5, () => 60);
  assert.deepEqual(
    run(governor, clock, 30, () => 16.7),
    [0]
  );
  // Sustained slowness after the hold is acted on.
  assert.deepEqual(
    run(governor, clock, 10, level => (level ? 16.7 : 40)),
    [0, 1]
  );
});

test('a descent that buys nothing is undone and stepping down is frozen', () => {
  const governor = new RenderGovernor(6),
    clock = {now: 0};
  // CPU bound (or capped at 30 Hz): 33 ms whatever the resolution. Three rungs are tried, then given back.
  const seen = run(governor, clock, 50, () => 33.3);
  assert.deepEqual(seen, [0, 1, 2, 3, 0]);
  // Tried again only after the 60 s freeze, and the next freeze is twice as long.
  assert.deepEqual(
    run(governor, clock, 100, () => 33.3),
    [0, 1, 2, 3, 0]
  );
  assert.deepEqual(
    run(governor, clock, 30, () => 33.3),
    [0]
  );
  assert.deepEqual(
    run(governor, clock, 40, () => 33.3),
    [0, 1, 2, 3, 0]
  );
});

// A 60 Hz display: the frame interval is the work rounded up to a multiple of 16.7 ms.
const vsync = work => Math.ceil(work / (1000 / 60)) * (1000 / 60);

test('behind vsync a GPU-bound frame steps down until it crosses the boundary and holds 60 fps', () => {
  // 42 ms of pixel work at full resolution (shown as 50 ms) and 1 ms that no resolution removes. The
  // first two rungs still show 33.3 ms; the third fits in 16.7 ms.
  const ladder = renderLadder(4, 0.6, false),
    governor = new RenderGovernor(ladder.length),
    clock = {now: 0},
    device = level => vsync(1 + 42 * ladder[level].scale ** 2);
  assert.deepEqual([0, 1, 2, 3].map(device).map(Math.round), [50, 33, 33, 17]);
  assert.deepEqual(run(governor, clock, 20, device), [0, 1, 2, 3]);
  // It stays there: each probe upward lands back on 33.3 ms, is taken back, and the next waits longer.
  const later = run(governor, clock, 600, device);
  assert.equal(governor.level, 3);
  const probes = later.filter(level => level === 2).length;
  assert.ok(probes >= 1 && probes <= 6, 'probes back off: ' + later.join());
  // No more than one probe in any 30 s after the first failure.
  const again = run(governor, clock, 25, device);
  assert.ok(again.filter(level => level === 2).length <= 1);
});

test('behind vsync a frame at 33.3 ms from the start (the medium tier at 4K) still finds 60 fps', () => {
  const ladder = renderLadder(4, 0.6, false),
    governor = new RenderGovernor(ladder.length),
    clock = {now: 0},
    // 33 ms shown at rungs 0 and 1: the first step alone changes nothing on screen.
    device = level => vsync(2 + 24 * ladder[level].scale ** 2);
  assert.deepEqual([0, 1, 2, 3].map(device).map(Math.round), [33, 33, 17, 17]);
  run(governor, clock, 30, device);
  assert.equal(Math.round(device(governor.level)), 17);
  assert.equal(governor.level, 2);
});

test('behind vsync a CPU-bound 30 fps frame gets its resolution back', () => {
  const ladder = renderLadder(4, 0.6, false),
    governor = new RenderGovernor(ladder.length),
    clock = {now: 0},
    // 20 ms of game logic: no resolution brings the frame under 16.7 ms.
    device = level => vsync(20 + 10 * ladder[level].scale ** 2);
  const seen = run(governor, clock, 40, device);
  assert.deepEqual(seen, [0, 1, 2, 3, 0]);
  assert.equal(governor.level, 0);
});

test('a descent goes on past rungs that help but do not suffice, and stops where one does', () => {
  const governor = new RenderGovernor(6),
    clock = {now: 0};
  // Every rung helps by 10%; the budget is met at rung 4.
  const device = level => 33 * 0.9 ** level;
  assert.deepEqual(run(governor, clock, 60, device), [0, 1, 2, 3, 4]);
});

test('resolution creeps back up after a long comfortable stretch, with backoff when it does not hold', () => {
  const governor = new RenderGovernor(6),
    clock = {now: 0};
  let heavy = true;
  const device = level => (heavy ? 30 - 6 * level : 16.7);
  assert.deepEqual(run(governor, clock, 30, device), [0, 1, 2]);
  // Still heavy but vsync-locked at rung 2: each probe upward fails and the next one waits twice as long.
  const locked = level => (level >= 2 ? 16.7 : 30 - 6 * level);
  const probes = run(governor, clock, 100, locked);
  assert.deepEqual(probes.slice(0, 5), [2, 1, 2, 1, 2]);
  assert.ok(probes.length <= 7, 'probes back off: ' + probes.join());
  // The load goes away: one rung at a time back to full quality.
  heavy = false;
  const up = run(governor, clock, 1500, device);
  assert.equal(governor.level, 0);
  assert.deepEqual(up.slice(-3), [2, 1, 0]);
});

test('one rung means nothing to govern', () => {
  const governor = new RenderGovernor(1),
    clock = {now: 0};
  assert.deepEqual(
    run(governor, clock, 60, () => 50),
    [0]
  );
});
