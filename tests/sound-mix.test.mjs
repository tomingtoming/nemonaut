// What is heard: by what carries it, how thick the air is and how far off it is; and in what order the files come.
import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, readdirSync, statSync} from 'node:fs';
import '../dist/sample-craft.js';
import {preset} from '../dist/catalog.js';
import {Flight} from '../dist/core.js';
import {FILES, loadingOrder, loopOf, SoundLoader, urlOf} from '../dist/sound-files.js';
import {chorus, FlightEar, HallEar, soundingOf} from '../dist/sound-ear.js';
import {
  airShare,
  burstHits,
  crashHits,
  hallHits,
  hullShare,
  MOST,
  separationHits,
  steadyMix,
  tearHits,
  touchdownHits
} from '../dist/sound-mix.js';

const SEA = 1.225,
  burning = {kind: 'liquid', thrust: 300e3, rated: 300e3, own: true, distance: 0},
  quiet = {
    density: SEA,
    speed: 0,
    engines: [],
    jets: 0,
    rolling: 0,
    soft: false,
    entry: 0,
    chute: 0,
    sailing: null,
    under: false,
    pad: false,
    eye: 30,
    warp: 1
  },
  level = (h, name) => steadyMix({...quiet, ...h}).find(s => s.name === name)?.level ?? 0;

test('each kind of engine has its own sound, louder with thrust; a sound fades as the air thins and the hull takes over', () => {
  for (const [kind, name] of [
    ['liquid', 'engine-liquid'],
    ['solid', 'engine-solid'],
    ['jet', 'jet'],
    ['propeller', 'propeller']
  ])
    assert.ok(level({engines: [{...burning, kind}]}, name) > 0.4, name);
  assert.ok(
    level({engines: [{...burning, thrust: 60e3}]}, 'engine-liquid') <
      0.7 * level({engines: [burning]}, 'engine-liquid')
  );
  let outside = Infinity,
    hull = -1;
  for (const density of [1.225, 0.4, 0.09, 0.018, 0.001, 0]) {
    const [o, h] = ['engine-liquid', 'engine-hull'].map(n => level({density, engines: [burning]}, n));
    assert.ok(o < outside && h > hull, density + ': ' + o + ' ' + h);
    // Nowhere on the way is it silent, nor suddenly louder.
    assert.ok(Math.hypot(o, h) > 0.4 && Math.hypot(o, h) < 0.65, density + ': ' + Math.hypot(o, h));
    [outside, hull] = [o, h];
  }
  assert.equal(outside, 0);
  assert.ok(Math.abs(airShare(0.3) ** 2 + hullShare(0.3) ** 2 - 1) < 1e-9);
});
test('without air nothing of another craft is heard; with it, by its distance', () => {
  const other = {...burning, own: false, distance: 60};
  assert.deepEqual(steadyMix({...quiet, density: 0, engines: [other]}), []);
  const near = level({engines: [other]}, 'engine-liquid'),
    far = level({engines: [{...other, distance: 600}]}, 'engine-liquid');
  assert.ok(near > 0.2 && far > 0 && far < 0.3 * near);
  for (const hits of [crashHits, (...a) => tearHits(...a.slice(1))]) {
    assert.deepEqual(hits(40, 0, false, 20), []);
    const [mine] = hits(40, 0, true, 0),
      [inAir] = hits(40, SEA, true, 0);
    assert.ok(mine.cut < 700 && mine.level < inAir.level && inAir.cut > 15000);
  }
  assert.deepEqual(burstHits(500, 50, 0, false), []);
  assert.deepEqual(
    burstHits(500, 0, 0, true).map(h => h.name),
    ['burst-vacuum']
  );
});
test('a burst is great or small by its fuel, late and duller from afar', () => {
  const [small] = burstHits(100, 30, SEA, false),
    [large] = burstHits(8000, 30, SEA, false),
    [far] = burstHits(8000, 700, SEA, false);
  assert.deepEqual([small.name, large.name], ['burst-small', 'burst-large']);
  assert.ok(far.delay > 1.8 && far.delay < 2.2 && far.level < large.level && far.cut < 0.3 * large.cut);
});
test('separation takes turns in the air and is a knock in space; landing on wheels or feet; building by mass', () => {
  assert.deepEqual(
    [0, 1, 2].map(n =>
      separationHits(n, SEA)
        .map(h => h.name)
        .join()
    ),
    ['separation-a', 'separation-b', 'separation-a']
  );
  assert.deepEqual(
    separationHits(0, 0).map(h => h.name),
    ['separation-vacuum']
  );
  assert.equal(touchdownHits(-1.5, true, 70, SEA)[0].name, 'tyre-touch');
  assert.deepEqual(
    touchdownHits(-1.5, false, 1, SEA).map(h => h.name),
    ['touchdown']
  );
  assert.ok(touchdownHits(-6, false, 0, SEA)[0].level > touchdownHits(-0.5, false, 0, SEA)[0].level);
  assert.deepEqual(
    [10, 300, 5000].map(kg => hallHits('place', kg)[0].name),
    ['place-a', 'place-b', 'place-c']
  );
});
test('never more than six steady sounds, the loudest; none in fast time', () => {
  const all = {
    ...quiet,
    density: 0.4,
    speed: 300,
    engines: ['liquid', 'solid', 'jet', 'propeller'].map(kind => ({...burning, kind})),
    jets: 4,
    rolling: 1,
    entry: 1,
    pad: true
  };
  const mix = steadyMix(all);
  assert.equal(mix.length, MOST);
  assert.ok(!mix.some(s => s.name === 'pad'));
  assert.ok(mix.every((s, i) => !i || s.level <= mix[i - 1].level));
  assert.ok(steadyMix({...all, warp: 4}).length > 0);
  assert.deepEqual(steadyMix({...all, warp: 10}), []);
  assert.deepEqual(steadyMix(quiet), []);
});
test('what breaks together is one blow', () => {
  const one = {name: 'crash-a', level: 0.5},
    [sum, ...rest] = chorus([one, one, one, one]);
  assert.equal(rest.length, 0);
  assert.ok(sum.level > 0.5 && sum.level <= 0.75);
});

test('a flight is heard: its start, what comes off, its end; and what was there already is not', () => {
  const f = new Flight(preset('crew-launcher'), 'land'),
    ear = new FlightEar(),
    hear = () => ear.read(f, {failures: [], rolling: 0, eye: 30, warp: 1}),
    names = [],
    fly = s => {
      for (let i = 0; i < s * 60; i++) {
        f.step(1 / 60);
        names.push(...hear().hits.map(h => h.name));
      }
    };
  try {
    fly(0.5);
    assert.ok(hear().hearing.pad);
    f.throttle = 1;
    f.stageNext();
    fly(1);
    assert.deepEqual(names, ['ignition']);
    assert.ok(!hear().hearing.pad);
    f.throttle = 0;
    fly(0.3);
    assert.deepEqual(names, ['ignition', 'shutdown']);
    f.throttle = 1;
    fly(6);
    // (So short a stop is no new start.)
    assert.deepEqual(names, ['ignition', 'shutdown']);
    f.stageNext();
    fly(0.2);
    assert.ok(names.includes('separation-a'));
    // Taken over anew, all that burns there is no event.
    ear.forget();
    assert.deepEqual(hear().hits, []);
  } finally {
    f.dispose();
  }
});
test('building is heard by what changes on the bench, whoever changes it', () => {
  const ear = new HallEar(),
    [a, b, c] = preset('rocket'),
    at = (placing, parts) =>
      ear
        .read({placing, parts})
        .map(h => h.name.replace(/-.$/, ''))
        .join();
  assert.equal(at(null, [a]), '');
  assert.equal(at(b.type, [a]), 'pick');
  assert.equal(at(b.type, [a]), '');
  assert.equal(at(null, [a, b]), 'place');
  // Another one stays in the hand, and goes on the same list.
  const list = [a, b];
  assert.equal(at(c.type, list), 'pick');
  list.push(c);
  assert.equal(at(c.type, list), 'place');
  assert.equal(at(null, list), '');
  assert.equal(at(null, [a]), 'remove');
  // Another craft is no part that is set down.
  assert.equal(at(null, preset('plane')), '');
});

test('files: all there, small enough together; first what is needed where the player is', () => {
  const dir = new URL('../dist/assets/sounds/', import.meta.url),
    names = Object.keys(FILES);
  for (const n of names) assert.ok(existsSync(new URL('../dist/' + urlOf(n), import.meta.url)), n);
  assert.equal(readdirSync(dir).length, names.length);
  assert.ok(readdirSync(dir).reduce((n, f) => n + statSync(new URL(f, dir)).size, 0) < 1.2e6);
  // A loop has a whole number of samples at 44.1 and at 48 kHz.
  for (const n of names) assert.ok(Math.abs(loopOf(n) * 300 - Math.round(loopOf(n) * 300)) < 1e-6, n);
  const rocket = loadingOrder('flight', soundingOf(preset('rocket'))),
    jet = loadingOrder('flight', soundingOf(preset('sport-jet'))),
    hall = loadingOrder('hall', soundingOf(preset('rocket')));
  assert.deepEqual(rocket.slice(0, 2), ['ignition', 'engine-liquid']);
  assert.equal(jet[0], 'jet');
  assert.ok(jet.indexOf('wheels') < 5 && jet.indexOf('engine-liquid') > jet.indexOf('wheels'));
  assert.equal(hall[0], 'pick');
  assert.ok(hall.indexOf('engine-liquid') > hall.indexOf('place-c'));
  for (const order of [rocket, jet, hall]) assert.deepEqual([...order].sort(), [...names].sort());
});
test('loading: two at a time, decoded one after another, a new wish goes before the old, a lost file comes last', async () => {
  const asked = [],
    ready = [],
    doors = new Map();
  let decoding = 0,
    lost = true;
  const loader = new SoundLoader({
      fetch: name => {
        asked.push(name);
        if (name === 'place-b' && lost) {
          lost = false;
          return Promise.reject(Error('line'));
        }
        return new Promise(done => doors.set(name, () => done(new ArrayBuffer(1))));
      },
      decode: async () => {
        assert.equal(++decoding, 1);
        await null;
        decoding--;
        return {};
      },
      ready: name => ready.push(name)
    }),
    settle = () => new Promise(done => setTimeout(done, 5));
  loader.want(['pick', 'place-a', 'place-b', 'hall']);
  assert.deepEqual(asked, ['pick', 'place-a']);
  loader.want(['jet', 'place-b', 'pick', 'place-a', 'hall']);
  assert.deepEqual(asked, ['pick', 'place-a']);
  doors.get('pick')();
  doors.get('place-a')();
  await settle();
  // (The one that was lost made room for the next at once.)
  assert.deepEqual(asked, ['pick', 'place-a', 'jet', 'place-b', 'hall']);
  doors.get('jet')();
  doors.get('hall')();
  await settle();
  assert.equal(asked.at(-1), 'place-b');
  doors.get('place-b')();
  await settle();
  assert.deepEqual(ready.sort(), ['hall', 'jet', 'pick', 'place-a', 'place-b']);
  assert.equal(asked.length, 6);
});
