import test from 'node:test';
import assert from 'node:assert/strict';
import {AutosavePlan, AUTOSAVE_TIMES} from '../dist/autosave-plan.js';
import {
  GAME_KEY,
  AUTOSAVE_KEY,
  readStoredGame,
  writeStoredGame,
  writeAutosave,
  readAutosave,
  storedGameChanged,
  StaleSaveError
} from '../dist/game-storage.js';
import {readGameFile, writeGameFile, applyGameFile} from '../dist/game-file.js';
import {gameRecord} from '../dist/game-save.js';
import {Flight} from '../dist/core.js';
import {preset} from '../dist/catalog.js';
import {saveFlight, loadFlight} from '../dist/flight-save.js';
import {flightFromWorld, worldFromFlight} from '../dist/world-save.js';
import {WorldRuntime} from '../dist/world-runtime.js';
import {fleet} from '../dist/fleet.js';

function storage() {
  const values = new Map();
  return {
    values,
    fail: false,
    get length() {
      return values.size;
    },
    key: i => [...values.keys()][i] ?? null,
    getItem: key => values.get(key) ?? null,
    removeItem: key => void values.delete(key),
    setItem(key, value) {
      if (this.fail) throw Error('QuotaExceededError');
      values.set(key, value);
    }
  };
}
const draft = (name = 'Draft') => ({parts: preset('plane'), name, bay: 'sph', environment: 'runway'});
const empty = (time, name) =>
  gameRecord({world: worldFromFlight(null, {universalTime: time}), draft: draft(name)});
const meta = {name: 'Twin', pilot: null, worldHistory: []};
/** What a restored flight must have in common with the one that was saved. */
const pose = f => ({
  universalTime: f.universalTime,
  time: f.time,
  pos: f.pos.toArray(),
  vel: f.vel.toArray(),
  q: f.q.toArray(),
  omega: f.omega.toArray(),
  fuel: [...f.fuel],
  stage: f.stage,
  throttle: f.throttle,
  started: f.started,
  landed: f.landed,
  parts: f.parts.map(p => p.id),
  vessels: fleet(f).map(v => [v.vesselId, v.parts.length, v.pos.toArray(), v.vel.toArray()])
});
/** Reads the storage as a page start does and loads the flight of the resulting game. */
function reloaded(s) {
  const game = readStoredGame(s),
    continued = readAutosave(s, game) ?? game;
  return {game: continued, flight: loadFlight(flightFromWorld(continued.world))};
}

test('the plan saves every interval while something changed, soon after an event, and never twice in a row', () => {
  const plan = new AutosavePlan({interval: 30000, settle: 2000, gap: 5000});
  assert.deepEqual(AUTOSAVE_TIMES, {interval: 30000, settle: 2000, gap: 5000});
  // Nothing saved yet: the first changed state is due at once.
  assert.equal(plan.due(0, 'a', 'e1'), true);
  plan.saved(0, 'a', 'e1');
  assert.equal(plan.isSaved('a'), true);
  // The same state is never saved again, however long it lasts (a paused flight, an untouched design).
  assert.equal(plan.due(100000, 'a', 'e1'), false);
  plan.saved(100000, 'a', 'e1');
  // A changing state: not before the interval, then due.
  assert.equal(plan.due(101000, 'b', 'e1'), false);
  assert.equal(plan.due(129999, 'c', 'e1'), false);
  assert.equal(plan.due(130000, 'd', 'e1'), true);
  plan.saved(130000, 'd', 'e1');
  // An event (staging): due once it has settled, but not within the gap after the last save.
  assert.equal(plan.due(131000, 'e', 'e2'), false);
  assert.equal(plan.due(133000, 'f', 'e2'), false, 'settled, but only 3 s after the last save');
  assert.equal(plan.due(135000, 'g', 'e2'), true);
  plan.saved(135000, 'g', 'e2');
  assert.equal(plan.due(136000, 'h', 'e2'), false);
  // An event long after the last save waits for its settling time only.
  assert.equal(plan.due(150000, 'i', 'e3'), false);
  assert.equal(plan.due(151999, 'j', 'e3'), false);
  assert.equal(plan.due(152000, 'k', 'e3'), true);
  // Events that keep coming (a breakup) do not push the save away: it counts from the first.
  assert.equal(plan.due(152500, 'l', 'e4'), true);
  // A game save at a screen change counts as a save.
  plan.saved(153000, 'm', 'e4');
  assert.equal(plan.due(160000, 'n', 'e4'), false);
  // After a failure the next attempt waits the whole interval, event or not.
  plan.failed(160000);
  assert.equal(plan.due(170000, 'o', 'e5'), false);
  assert.equal(plan.due(189999, 'p', 'e5'), false);
  assert.equal(plan.due(190000, 'q', 'e5'), true);
});

test('an autosave taken in the middle of a burn puts the craft back where it was', () => {
  const s = storage(),
    f = new Flight(preset('twin'), 'land', 500);
  writeStoredGame(s, empty(500));
  const main = s.getItem(GAME_KEY);
  try {
    // Lift-off, a stage dropped under thrust, still burning and turning.
    f.throttle = 1;
    f.stageNext();
    for (let i = 0; i < 600; i++) f.step(1 / 120);
    f.stageNext();
    for (let i = 0; i < 240; i++) f.step(1 / 120, {pitch: 0.3});
    assert.ok(f.started && f.throttle === 1 && fleet(f).length > 1);
    assert.ok(f.vel.length() > 10);
    const before = pose(f);
    writeAutosave(s, {flight: saveFlight(f, meta), workshop: draft('Edited')});
    // The game save is untouched, and the stored autosave is not seen as another tab's.
    assert.equal(s.getItem(GAME_KEY), main);
    assert.equal(storedGameChanged(s), false);
    const {game, flight} = reloaded(s);
    try {
      assert.deepEqual(pose(flight), before);
      assert.equal(game.workshop.name, 'Edited');
      assert.equal(game.world.universalTime, f.universalTime);
      // And it flies on from there as the original does.
      for (let i = 0; i < 120; i++) {
        f.step(1 / 120);
        flight.step(1 / 120);
      }
      assert.ok(
        flight.pos.distanceTo(f.pos) < 1e-3,
        'restored flight diverged: ' + flight.pos.distanceTo(f.pos)
      );
      assert.deepEqual([...flight.fuel], [...f.fuel]);
    } finally {
      flight.dispose();
    }
  } finally {
    f.dispose();
  }
});

test('an autosave taken during atmospheric entry and one taken under fast time restore the same state', () => {
  for (const [environment, kind, advance] of [
    [
      'entry',
      'reentry',
      f => {
        for (let i = 0; i < 600; i++) f.step(1 / 120);
      }
    ],
    [
      'orbit',
      'orbiter',
      f => {
        const world = new WorldRuntime(f);
        world.coast(5000, {maxSteps: 64});
      }
    ]
  ]) {
    const s = storage(),
      f = new Flight(preset(kind), environment, 100);
    writeStoredGame(s, empty(100));
    try {
      advance(f);
      const before = pose(f),
        heat = structuredClone(saveFlight(f).thermal ?? null);
      writeAutosave(s, {flight: saveFlight(f, meta), workshop: draft()});
      const {flight} = reloaded(s);
      try {
        assert.deepEqual(pose(flight), before, environment);
        assert.deepEqual(saveFlight(flight).thermal ?? null, heat, environment + ' heat');
      } finally {
        flight.dispose();
      }
    } finally {
      f.dispose();
    }
  }
});

test('a game save replaces the autosave; an autosave of an older game save is not used', () => {
  const s = storage(),
    f = new Flight(preset('twin'), 'orbit', 700);
  try {
    writeStoredGame(s, empty(700));
    f.step(1 / 120);
    writeAutosave(s, {flight: saveFlight(f, meta), workshop: draft()});
    const autosave = s.getItem(AUTOSAVE_KEY);
    assert.ok(autosave);
    // Every game save removes it.
    writeStoredGame(s, empty(800));
    assert.equal(s.getItem(AUTOSAVE_KEY), null);
    assert.equal(readAutosave(s, readStoredGame(s)), null);
    // An autosave left behind by a build that does not know about it (it wrote the game save and left
    // the key alone) belongs to an earlier game save: refused, and the game save stands.
    s.setItem(AUTOSAVE_KEY, autosave);
    const game = readStoredGame(s);
    assert.throws(() => readAutosave(s, game), /対応していません/);
    assert.equal(game.world.universalTime, 800);
    // In the workshop the autosave carries the draft only, on the world of the game save.
    writeAutosave(s, {flight: null, workshop: draft('Second thoughts')});
    const continued = readAutosave(s, readStoredGame(s));
    assert.equal(continued.workshop.name, 'Second thoughts');
    assert.deepEqual(continued.world, readStoredGame(s).world);
  } finally {
    f.dispose();
  }
});

test('an autosave that cannot be read is refused whole and never becomes the game', () => {
  const s = storage(),
    f = new Flight(preset('twin'), 'orbit', 900);
  try {
    writeStoredGame(s, empty(900));
    f.step(1 / 120);
    const record = saveFlight(f, meta);
    const broken = [
      r => (r.flight.pos = [NaN, 0, 0]),
      r => (r.flight.parts[0].type = 'no-such-part'),
      r => (r.flight.universalTime = 100),
      r => (r.workshop.bay = 'garage'),
      r => (r.version = 2),
      r => (r.kind = 'nemonaut-game')
    ];
    for (const mutate of broken) {
      writeAutosave(s, {flight: structuredClone(record), workshop: draft()});
      const stored = JSON.parse(s.getItem(AUTOSAVE_KEY));
      mutate(stored);
      s.setItem(AUTOSAVE_KEY, JSON.stringify(stored));
      const game = readStoredGame(s);
      assert.throws(() => readAutosave(s, game), String(mutate));
      assert.equal(game.world.universalTime, 900);
    }
    s.setItem(AUTOSAVE_KEY, '{broken');
    assert.throws(() => readAutosave(s, readStoredGame(s)));
    // Time does not run backwards: a flight record from before the game save's clock is not its continuation.
    const early = new Flight(preset('twin'), 'orbit', 10);
    try {
      writeAutosave(s, {flight: saveFlight(early, meta), workshop: draft()});
      assert.throws(() => readAutosave(s, readStoredGame(s)), /古い時刻/);
    } finally {
      early.dispose();
    }
  } finally {
    f.dispose();
  }
});

test('a failed autosave write leaves the game save and the previous autosave in place', () => {
  const s = storage();
  writeStoredGame(s, empty(100));
  writeAutosave(s, {flight: null, workshop: draft('one')});
  const before = new Map(s.values);
  s.fail = true;
  assert.throws(() => writeAutosave(s, {flight: null, workshop: draft('two')}), /Quota/);
  assert.deepEqual(s.values, before);
  s.fail = false;
  assert.equal(storedGameChanged(s), false);
  writeAutosave(s, {flight: null, workshop: draft('three')});
  assert.equal(readAutosave(s, readStoredGame(s)).workshop.name, 'three');
});

test('two tabs: an autosave never replaces what another tab saved, and the other tab learns of it', () => {
  const shared = storage(),
    tab = () => ({
      getItem: k => shared.getItem(k),
      setItem: (k, v) => shared.setItem(k, v),
      removeItem: k => shared.removeItem(k)
    }),
    a = tab(),
    b = tab();
  writeStoredGame(a, empty(100));
  readStoredGame(b);
  // A autosaves: B, which read before, is now behind and may write neither kind of save.
  writeAutosave(a, {flight: null, workshop: draft('from A')});
  assert.equal(storedGameChanged(a), false);
  assert.equal(storedGameChanged(b), true);
  const autosave = shared.getItem(AUTOSAVE_KEY),
    game = shared.getItem(GAME_KEY);
  assert.throws(() => writeAutosave(b, {flight: null, workshop: draft('from B')}), StaleSaveError);
  assert.throws(() => writeStoredGame(b, empty(50)), StaleSaveError);
  assert.equal(shared.getItem(AUTOSAVE_KEY), autosave);
  assert.equal(shared.getItem(GAME_KEY), game);
  // A goes on autosaving undisturbed by B's refused attempts.
  writeAutosave(a, {flight: null, workshop: draft('from A again')});
  // B reloads (reads both), continues from A's autosave and saves: now A is behind.
  const continued = readAutosave(b, readStoredGame(b));
  assert.equal(continued.workshop.name, 'from A again');
  writeStoredGame(b, continued);
  assert.equal(shared.getItem(AUTOSAVE_KEY), null);
  assert.throws(() => writeAutosave(a, {flight: null, workshop: draft('late')}), StaleSaveError);
  assert.equal(shared.getItem(AUTOSAVE_KEY), null);
});

test('an import removes the autosave of the replaced game, and puts it back when the import fails', () => {
  const s = storage(),
    other = storage();
  writeStoredGame(s, empty(100));
  writeAutosave(s, {flight: null, workshop: draft('unsaved edit')});
  writeStoredGame(other, empty(4000, 'Imported'));
  const content = readGameFile(writeGameFile(other, {build: 'test'})),
    before = new Map(s.values),
    setItem = s.setItem.bind(s);
  s.setItem = (key, value) => {
    if (key === GAME_KEY) throw Error('QuotaExceededError');
    setItem(key, value);
  };
  assert.throws(() => applyGameFile(s, content, {stamp: 1}), /Quota/);
  assert.deepEqual(s.values, before);
  s.setItem = setItem;
  applyGameFile(s, content, {stamp: 2});
  assert.equal(s.getItem(AUTOSAVE_KEY), null);
  const game = readStoredGame(s);
  assert.equal(readAutosave(s, game), null);
  assert.equal(game.workshop.name, 'Imported');
});

test('a storage of the public build (no autosave key) reads as before', () => {
  const s = storage();
  writeStoredGame(s, empty(321));
  const game = readStoredGame(s);
  assert.equal(readAutosave(s, game), null);
  assert.equal(game.world.universalTime, 321);
  // With no game save at all, an autosave still carries the flight.
  const fresh = storage(),
    f = new Flight(preset('twin'), 'orbit', 50);
  try {
    assert.equal(readStoredGame(fresh), null);
    writeAutosave(fresh, {flight: saveFlight(f, meta), workshop: draft()});
    assert.equal(readAutosave(fresh, readStoredGame(fresh)).world.vessels.length, 1);
  } finally {
    f.dispose();
  }
});
