// The thread of glowing grains from the Sun to Oboro: where it lies, that nobody jumps over it, that grains stay with the
// parts they stick to, and that they count only once they are home.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as T from 'three';
import '../dist/examples.js';
import {OBORO, PRIMARY, SUN} from '../dist/bodies.js';
import {part, preset} from '../dist/catalog.js';
import {bodyOrbitState, bodyState} from '../dist/celestial.js';
import {centerOfMass} from '../dist/center-of-mass.js';
import {keplerDrift} from '../dist/coast-orbit.js';
import {Flight} from '../dist/core.js';
import {historyActionLabel} from '../dist/departure-mode.js';
import {dockVessels} from '../dist/docking.js';
import {loadFlight, saveFlight} from '../dist/flight-save.js';
import {CLEAN, flownCode, neverFlown, paintFlown, readFlown} from '../dist/flown.js';
import {stickGrains, watchFlown} from '../dist/flown-watch.js';
import {
  carriesLight,
  endNews,
  HIDDEN_PARTS,
  hasKompeito,
  keepKompeito,
  kompeitoNews,
  seenOnShelf,
  unseenOnShelf
} from '../dist/kompeito.js';
import {bandFrame, passOf, halfWidth, LINE, placeInBand} from '../dist/kompeito-band.js';
import {grainsHome, hasGrains, passBand} from '../dist/kompeito-watch.js';
import {applyGameFile, readGameFile, writeGameFile} from '../dist/game-file.js';
import {gameRecord} from '../dist/game-save.js';
import {writeStoredGame} from '../dist/game-storage.js';
import {overCloud, SEEN_FROM} from '../dist/kompeito-view.js';
import {readSave, saveText} from '../dist/paint-save.js';
import {askEarned, partName} from '../dist/shape-names.js';
import {appendHistory, validateHistory} from '../dist/world-history.js';
import {worldFromFlight} from '../dist/world-save.js';
import {recoveryResult} from '../dist/recovery-result.js';

const DAY = 21600;
/** A point of the middle line at a height (m), against the middle of the planet. */
const onLine = (height, time) => {
  const [x, y] = LINE.find(([x, y]) => Math.hypot(x, y) - OBORO.radius >= height);
  return new T.Vector3(x, y, 0).applyMatrix4(bandFrame(time));
};
test('The thread goes with the planet: from the clouds of its night round its edge and on toward the Sun', () => {
  for (const day of [0, 77, 200, 900]) {
    const time = day * DAY,
      sun = bodyState(SUN, time).position.sub(bodyState(OBORO, time).position).normalize();
    assert.ok(onLine(251e3, time).normalize().dot(sun) < -0.7, 'its end lies over the night');
    assert.ok(onLine(5e7, time).normalize().dot(sun) > 0.75, 'far out it leads sunward');
    const {off, half} = placeInBand(onLine(6e6, time), bandFrame(time));
    assert.ok(off < 1 && half > 300e3 && half < 400e3);
  }
  assert.ok(halfWidth(250e3) < 60e3);
  // An orbit low over the clouds stays under it.
  const [x, y] = LINE[0];
  assert.ok(Math.hypot(x, y) - OBORO.radius - halfWidth(250e3) > 180e3);
});
/** A path through the middle of the thread at a height, `after` seconds past it. */
const through = (height, time, speed, after) => {
  const r = onLine(height, time),
    across = new T.Vector3().setFromMatrixColumn(bandFrame(time), 2);
  return keplerDrift(r, across.multiplyScalar(speed), OBORO.mu, after);
};
test('However fast time runs nobody jumps over it, and beside it nothing is found', () => {
  const time = 300 * DAY;
  for (const [height, speed] of [
    [600e3, 2400],
    [4e6, 1100],
    [3e7, 900]
  ])
    for (const [frames, long] of [
      [400, 5],
      [20, 170],
      [2, 1700],
      [1, 3400]
    ]) {
      let near = Infinity;
      for (let i = 1; i <= frames; i++) {
        const after = i * long - (frames * long) / 2 + 31,
          {position, velocity} = through(height, time, speed, after);
        near = Math.min(near, passOf(position, velocity, time + after, long).near);
      }
      assert.ok(near < 0.5, `${height} m, ${frames} frames of ${long} s: ${near}`);
    }
  // The same path a while later, and one the other way round the planet.
  const late = through(4e6, time, 1100, 5000);
  assert.ok(passOf(late.position, late.velocity, time + 5000, 1000).near > 7);
  const r = onLine(4e6, time).negate();
  assert.ok(passOf(r, new T.Vector3(1, 2, 3).setLength(500), time, 600).near > 7);
});
/** A craft about Oboro in the middle of the thread, `after` seconds past it. */
const visitor = (after = 40, height = 4e6) => {
  const f = new Flight(preset('crew-ship'), 'orbit'),
    time = 300 * DAY,
    {position, velocity} = through(height, time, 1100, after),
    at = bodyState(OBORO, time + after);
  f.universalTime = time + after;
  f.pos.copy(position.add(at.position)).sub(centerOfMass(f).sub(f.pos));
  f.vel.copy(velocity.add(at.velocity));
  f.orbit = bodyOrbitState(centerOfMass(f), f.vel, f.universalTime);
  return f;
};
test('Grains stick once, and stay through wear, a save, and the parting of craft', () => {
  const f = visitor();
  assert.equal(passBand(f), 'stuck', 'it says so');
  assert.equal(passBand(f), null, 'once');
  assert.ok(f.parts.every(p => readFlown(p.paint)?.grains >= 1));
  // More of what it goes through does not take them away.
  f.universalTime += 1;
  watchFlown(f);
  assert.ok(hasGrains(f.parts));
  const kept = loadFlight(readSave(saveText(saveFlight(f))));
  assert.ok(kept.parts.every((p, i) => readFlown(p.paint).grains === readFlown(f.parts[i].paint).grains));
  // The service module goes: both keep theirs.
  kept.throttle = 0;
  for (let i = 0; i < 6 && !kept.detached.length; i++) kept.stageNext();
  assert.ok(kept.detached.length);
  for (const v of [kept, ...kept.detached]) assert.ok(v.parts.length && hasGrains(v.parts));
  // A design is as it was built.
  assert.ok(!hasGrains(neverFlown(f.parts)));
  for (const v of kept.detached) v.dispose();
  kept.detached = [];
  kept.dispose();
  f.dispose();
});
test('A craft that carries grains keeps them, and on its own parts, when another docks', () => {
  const vessel = y => {
      const core = part('probe'),
        port = part('dockingPort', [0, 0.321, 0], [0, 0, 0], core.id),
        f = new Flight([core, port], 'orbit');
      f.pos.set(0, 80000 + y, 0);
      f.vel.set(0, 0, 0);
      return f;
    },
    [a, b] = [vessel(0), vessel(0.884)],
    [ai, bi] = [a, b].map(v => v.parts[1].id),
    core = b.parts[0].id;
  a.q.identity();
  b.q.setFromAxisAngle(new T.Vector3(1, 0, 0), Math.PI);
  stickGrains(b.parts[0], 5);
  a.detached = [b];
  const merged = dockVessels(a, b, ai, bi);
  for (const p of merged.parts) assert.equal(readFlown(p.paint)?.grains ?? 0, p.id === core ? 5 : 0);
  merged.dispose();
});
test('The code of a history with grains is read again; one without them is what it was', () => {
  const dusty = {...CLEAN, dust: 0.4, up: [0, 1, 0]};
  assert.equal(readFlown(paintFlown(undefined, {...dusty, grains: 7})).grains, 7);
  assert.equal(readFlown(flownCode({...CLEAN, grains: 3})).grains, 3);
  assert.equal(readFlown(flownCode(dusty)).grains, 0);
  assert.equal(flownCode(dusty).split('.').length, flownCode({...dusty, grains: 7}).split('.').length - 1);
});
test('Who flies past beside it is told so once, as soon as it comes near, however fast time runs; far off nothing is said', () => {
  const past = (aside, frames, long) => {
    const f = new Flight(preset('crew-ship'), 'orbit'),
      time = 300 * DAY,
      frame = bandFrame(time),
      half = halfWidth(4e6),
      r = onLine(4e6, time),
      out = r.clone().normalize(),
      way = new T.Vector3().setFromMatrixColumn(frame, 2),
      // Beside the thread: along the plane it lies in, across it.
      beside = out.clone().cross(way).normalize(),
      said = [];
    for (let i = 0; i <= frames; i++) {
      const after = i * long - (frames * long) / 2,
        {position, velocity} = keplerDrift(
          r.clone().addScaledVector(beside, aside * half),
          way.clone().multiplyScalar(1100),
          OBORO.mu,
          after
        ),
        at = bodyState(OBORO, time + after);
      f.universalTime = time + after;
      const off = centerOfMass(f).sub(f.pos);
      f.pos.copy(position.add(at.position)).sub(off);
      f.vel.copy(velocity.add(at.velocity));
      f.orbit = bodyOrbitState(centerOfMass(f), f.vel, f.universalTime);
      const news = passBand(f);
      if (news) said.push([news, after]);
    }
    const stuck = hasGrains(f.parts);
    f.dispose();
    return {said, stuck};
  };
  for (const [frames, long] of [
    [600, 10],
    [36, 167],
    [2, 3000]
  ]) {
    const {said, stuck} = past(2, frames, long);
    assert.deepEqual(
      said.map(([news]) => news),
      ['beside'],
      `${frames} frames`
    );
    assert.ok(!stuck && said[0][1] <= 0, 'on the way in: one may still steer');
    assert.deepEqual(past(9, frames, long).said, []);
    assert.deepEqual(
      past(0.2, frames, long).said.map(([news]) => news),
      frames > 2 ? ['beside', 'stuck'] : ['stuck'],
      'and then it is told what sticks'
    );
    // What counts is what one sees: in the midst of it, not at its last grains.
    assert.ok(past(0.7, frames, long).stuck && !past(0.95, frames, long).stuck);
  }
});
test('What stuck stands in the operations record in the same words, and in what the craft brought home', () => {
  const vessel = {
      vesselId: 'a',
      vesselName: 'Meridian',
      environment: 'land',
      state: {time: 0},
      parts: [{id: 'p'}, {id: 'q'}]
    },
    begun = appendHistory({history: [], universalTime: 5}, 'launch', vessel),
    history = appendHistory({history: begun, universalTime: 900}, 'glow', {...vessel, state: {time: 895}}),
    [, glow] = validateHistory(JSON.parse(JSON.stringify(history)), 1000),
    words = '何か光るものが、機体にくっついています';
  assert.equal(historyActionLabel(glow), words);
  assert.ok(readFileSync(new URL('../src/kompeito-ui.ts', import.meta.url), 'utf8').includes(`'${words}'`));
  const result = recoveryResult(
    {...vessel, pos: [0, 0, 0], state: {time: 990, maxAltitude: 1e5}, maxDepth: 0},
    995,
    history,
    {getItem: () => null}
  );
  assert.ok(result.steps.some(([label]) => label === words));
});
test('Elsewhere nothing sticks', () => {
  const f = visitor(3000);
  assert.equal(passBand(f), null);
  assert.ok(!hasGrains(f.parts));
  f.dispose();
  const home = new Flight(preset('crew-ship'), 'orbit');
  assert.equal(passBand(home), null);
  home.dispose();
});
test('They are home when what carries them rests there whole', () => {
  const f = new Flight(preset('crew-launcher'), 'land');
  for (let i = 0; i < 240; i++) f.step(1 / 60);
  assert.ok(f.landed && f.orbit.bodyId === PRIMARY.id);
  assert.equal(grainsHome(f), false, 'without grains');
  stickGrains(f.parts[0], 4);
  assert.equal(grainsHome(f), true);
  f.landed = false;
  assert.equal(grainsHome(f), false, 'not in the air');
  f.dispose();
});
test('The file of a game carries it to another browser, and none takes it away', () => {
  const store = new Map(),
    storage = {
      getItem: k => store.get(k) ?? null,
      setItem: (k, v) => store.set(k, v),
      removeItem: k => store.delete(k),
      key: i => [...store.keys()][i] ?? null,
      get length() {
        return store.size;
      }
    },
    draft = {parts: preset('plane'), name: 'Plane', bay: 'sph', environment: 'runway'};
  writeStoredGame(storage, gameRecord({world: worldFromFlight(null, {universalTime: 5}), draft}));
  assert.equal(readGameFile(writeGameFile(storage, {build: 'x'})).kompeito, false);
  keepKompeito(storage);
  const file = readGameFile(writeGameFile(storage, {build: 'x'}));
  assert.equal(file.kompeito, true);
  store.clear();
  applyGameFile(storage, file, {keepBackup: false});
  assert.ok(hasKompeito(storage), 'in a browser that had nothing');
  applyGameFile(storage, {...file, kompeito: false}, {keepBackup: false});
  assert.ok(hasKompeito(storage));
});
test('What was earned is kept for good, and until then a part of someone else’s craft has no name', () => {
  const store = new Map(),
    storage = {getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v)};
  assert.equal(hasKompeito(storage), false);
  keepKompeito(storage);
  assert.equal(hasKompeito(storage), true);
  // It is news until the hall was seen and another flight has begun, or until one of the parts is taken.
  assert.ok(kompeitoNews(storage) && unseenOnShelf(storage));
  endNews(storage, true);
  assert.ok(kompeitoNews(storage), 'a flight before the hall was seen changes nothing');
  seenOnShelf(storage);
  assert.ok(kompeitoNews(storage) && !unseenOnShelf(storage));
  keepKompeito(storage);
  assert.ok(!unseenOnShelf(storage), 'more grains are no news');
  endNews(storage, true);
  assert.ok(!kompeitoNews(storage) && hasKompeito(storage));
  seenOnShelf(storage);
  assert.ok(!kompeitoNews(storage) && hasKompeito(storage));
  const broken = {
    getItem() {
      throw Error('no');
    },
    setItem() {
      throw Error('full');
    }
  };
  assert.equal(hasKompeito(broken), false);
  assert.doesNotThrow(() => keepKompeito(broken));
  const [type] = HIDDEN_PARTS;
  assert.ok(carriesLight([{type: 'probe'}, {type}]) && !carriesLight([{type: 'probe'}]));
  askEarned(() => false);
  assert.equal(partName({type}), '見たことのない部品');
  assert.notEqual(partName({type: 'probe'}), '見たことのない部品');
  askEarned(() => true);
});
test('it is not seen through the cloud of Oboro, nor from home', () => {
  for (const height of [0, 403, 20000, 34000, 38000]) assert.equal(overCloud(height), 0, `${height} m`);
  assert.equal(overCloud(80000), 1);
  // Whenever the two come nearest to each other.
  for (let time = 0; time < 40 * 365 * DAY; time += 30 * DAY)
    assert.ok(bodyState(OBORO, time).position.distanceTo(bodyState(PRIMARY, time).position) > 5 * SEEN_FROM);
});
