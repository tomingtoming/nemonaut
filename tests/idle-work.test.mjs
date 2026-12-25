// Background work (idle-work.ts): turns that fit between frames, nothing while the player's hands are on
// the controls, and the textures painted in turns come out byte for byte as when painted in one go.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

// A page as far as idle-work.ts looks: a document, event listeners, and idle callbacks the test runs.
const listeners = new Map();
let idle = [];
globalThis.document = {};
globalThis.addEventListener = (type, listener) =>
  listeners.set(type, [...(listeners.get(type) ?? []), listener]);
globalThis.requestIdleCallback = callback => idle.push(callback);
const fire = type => (listeners.get(type) ?? []).forEach(listener => listener({}));
/** Runs the idle callbacks that are waiting, each with `ms` of idle time; returns how many there were. */
const pump = (ms = 5) => {
  const waiting = idle;
  idle = [];
  for (const callback of waiting) {
    const start = performance.now();
    callback({didTimeout: false, timeRemaining: () => Math.max(0, ms - (performance.now() - start))});
  }
  return waiting.length;
};
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const {idleWork, idleTurn, holdIdleWork} = await import('../dist/idle-work.js');

test('a job is asked again turn after turn until it is done, and a turn is short', t => {
  // A clock the job itself moves, half a millisecond a step: what a turn takes does not hang on the machine's load.
  let now = performance.now();
  t.mock.method(performance, 'now', () => now);
  let steps = 0,
    longest = 0;
  assert.equal(
    idleWork(left => {
      const start = performance.now();
      do {
        steps++;
        now += 0.5;
      } while (left() > 0);
      longest = Math.max(longest, performance.now() - start);
      return steps >= 200;
    }),
    true
  );
  let turns = 0;
  while (pump()) turns++;
  assert.ok(steps >= 200);
  assert.ok(turns > 1, `the work took ${turns} turns`);
  assert.ok(longest < 20, `the longest turn took ${longest.toFixed(1)} ms`);
  assert.equal(pump(), 0);
});

test('a job that waits lets the next one start the following turn; awaited turns share one with the jobs', async t => {
  // The order is what is tested: a stopped clock keeps a loaded machine from using up the turn in between.
  const now = performance.now();
  t.mock.method(performance, 'now', () => now);
  const order = [];
  let waits = 2;
  idleWork(() => (order.push('waiting'), waits-- <= 0));
  idleWork(() => (order.push('other'), true));
  pump();
  assert.deepEqual(order, ['waiting']);
  pump();
  assert.deepEqual(order, ['waiting', 'other', 'waiting']);
  pump();
  assert.deepEqual(order, ['waiting', 'other', 'waiting', 'waiting']);
  assert.equal(pump(), 0);
  let jobs = 0;
  idleWork(() => ++jobs >= 3);
  order.length = 0;
  const turns = [idleTurn().then(() => order.push('turn 1')), idleTurn().then(() => order.push('turn 2'))];
  pump();
  for (let i = 0; i < 6; i++) await null;
  // One callback: the awaiting callers went on one after the other, then the job had a step.
  assert.deepEqual(order, ['turn 1', 'turn 2']);
  assert.equal(jobs, 1);
  while (pump()) await null;
  await Promise.all(turns);
  assert.equal(jobs, 3);
});

test('nothing runs while a pointer is down, just after input, or while a holder says so', async () => {
  let ran = 0;
  fire('pointerdown');
  idleWork(() => (ran++, true));
  pump();
  await sleep(450);
  assert.equal(ran, 0, 'held while the button is down');
  fire('pointerup');
  await sleep(250);
  assert.equal(ran, 0, 'still held right after the release');
  await sleep(700);
  pump();
  assert.equal(ran, 1, 'runs once the hands are off');
  let hold = true;
  holdIdleWork(() => hold);
  idleWork(() => (ran++, true));
  pump();
  await sleep(250);
  assert.equal(ran, 1, 'held by the holder');
  hold = false;
  await sleep(450);
  pump();
  assert.equal(ran, 2);
});

const hash = data =>
  createHash('sha256')
    .update(new Uint8Array(data.buffer, data.byteOffset, data.byteLength))
    .digest('hex');
test('textures painted in background turns are the bytes painted in one go', async () => {
  const dist = new URL('../dist/', import.meta.url).href;
  // In one go: a process without a page, where nothing is queued and first use paints everything.
  const whole = JSON.parse(
    execFileSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `import {createHash} from 'node:crypto';
        const hash = data => createHash('sha256').update(new Uint8Array(data.buffer, data.byteOffset, data.byteLength)).digest('hex');
        const dist = ${JSON.stringify(dist)};
        const noise = (await import(dist + 'sky-noise.js')).noiseTextures(),
          ground = (await import(dist + 'ground-texture.js')).groundTextures(),
          foliage = (await import(dist + 'foliage-texture.js')).foliageAtlas(),
          puffs = (await import(dist + 'fx-noise.js')).fxPuffTextures();
        console.log(JSON.stringify([noise.gradient, noise.cell, ground.turf, ground.earth, ground.regolith, ground.chips, foliage.color, foliage.normal, ...puffs].map(t => hash(t.image.data))));`
      ],
      {cwd: fileURLToPath(new URL('..', import.meta.url)), encoding: 'utf8'}
    )
  );
  const sky = await import('../dist/sky-noise.js'),
    groundTexture = await import('../dist/ground-texture.js'),
    foliageTexture = await import('../dist/foliage-texture.js'),
    fx = await import('../dist/fx-noise.js');
  sky.warmNoise();
  groundTexture.warmGroundTextures();
  foliageTexture.warmFoliageAtlas();
  fx.warmPuffsInBackground();
  // Calling again while the work is queued or under way queues nothing more.
  sky.warmNoise();
  groundTexture.warmGroundTextures();
  let turns = 0;
  // Both are asked for while they are being painted: first use finishes what the turns have not.
  for (; turns < 120 && pump(); turns++);
  const noise = sky.noiseTextures();
  for (; turns < 220 && pump(); turns++);
  const ground = groundTexture.groundTextures();
  while (pump()) turns++;
  assert.ok(turns > 100, `the painting took ${turns} turns`);
  const foliage = foliageTexture.foliageAtlas(),
    puffs = fx.fxPuffTextures();
  assert.deepEqual(
    [
      noise.gradient,
      noise.cell,
      ground.turf,
      ground.earth,
      ground.regolith,
      ground.chips,
      foliage.color,
      foliage.normal,
      ...puffs
    ].map(t => hash(t.image.data)),
    whole
  );
});
