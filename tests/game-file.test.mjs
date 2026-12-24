import test from 'node:test';
import assert from 'node:assert/strict';
import {AUTO_WARP_KEY} from '../dist/auto-warp.js';
import {
  GAME_KEY,
  QUICK_SAVE_KEY,
  writeStoredGame,
  readStoredGame,
  backupStoredGame,
  storedBackups,
  pruneStoredBackups
} from '../dist/game-storage.js';
import {
  GAME_FILE_FORMAT,
  GAME_FILE_VERSION,
  MAX_GAME_FILE_LENGTH,
  BACKUPS_KEPT,
  BackupFailedError,
  writeGameFile,
  readGameFile,
  applyGameFile,
  gameFileSummary
} from '../dist/game-file.js';
import {gameRecord} from '../dist/game-save.js';
import {DESIGN_LIBRARY_KEY, appendDesign, readDesignLibrary} from '../dist/design-library.js';
import {LANG_KEY} from '../dist/i18n.js';
import {AUDIO_KEY} from '../dist/game-audio.js';
import {Flight} from '../dist/core.js';
import {preset} from '../dist/catalog.js';
import {saveFlight} from '../dist/flight-save.js';
import {convertSavedPartFrame} from '../dist/part-save-frame.js';
import {flightFromWorld, worldFromFlight} from '../dist/world-save.js';

/** A browser storage with a size limit in characters (keys and values), as localStorage has. */
function storage(quota = Infinity) {
  const values = new Map();
  return {
    values,
    get length() {
      return values.size;
    },
    key: i => [...values.keys()][i] ?? null,
    getItem: key => values.get(key) ?? null,
    removeItem: key => void values.delete(key),
    setItem(key, value) {
      let used = key.length + value.length;
      for (const [k, v] of values) if (k !== key) used += k.length + v.length;
      if (used > quota) throw Error('QuotaExceededError');
      values.set(key, value);
    }
  };
}
const draft = {parts: preset('plane'), name: 'Draft plane', bay: 'sph', environment: 'runway'};
function orbiting(time) {
  const f = new Flight(preset('twin'), 'orbit', time);
  try {
    f.stageNext();
    f.stageNext();
    f.step(1 / 120);
    return saveFlight(f, {name: 'Twin'});
  } finally {
    f.dispose();
  }
}
/** A browser with a game in orbit, two saved designs, a quick save and settings. */
function played(time = 4000) {
  const s = storage(),
    record = orbiting(time);
  writeStoredGame(s, gameRecord({world: worldFromFlight(record), draft}));
  let library = appendDesign({version: 1, designs: []}, {...draft, name: 'Plane A'}, 'a', 10);
  library = appendDesign(
    library,
    {parts: preset('rocket'), name: 'Rocket B', bay: 'vab', environment: 'land'},
    'b',
    20
  );
  s.setItem(DESIGN_LIBRARY_KEY, JSON.stringify(library));
  s.setItem(QUICK_SAVE_KEY, JSON.stringify(record));
  s.setItem(LANG_KEY, 'en');
  s.setItem(AUDIO_KEY, JSON.stringify({music: 0.1, effects: 0.2, muted: true}));
  s.setItem(AUTO_WARP_KEY, '1');
  s.setItem('nemonaut-visitor', 'private-id');
  return s;
}
const fileOf = (s, build = 'test') =>
  writeGameFile(s, {build, now: new Date(Date.UTC(2026, 11, 22, 3, 4, 5))});
const empty = time =>
  gameRecord({
    world: worldFromFlight(null, {universalTime: time}),
    draft: {parts: [], name: 'Next craft', bay: 'vab', environment: 'land'}
  });

test('a written file names its format, version, build and time and leaves out everything else in storage', () => {
  const s = played(),
    file = JSON.parse(fileOf(s, 'abc1234'));
  assert.equal(file.format, GAME_FILE_FORMAT);
  assert.equal(file.version, GAME_FILE_VERSION);
  assert.equal(file.build, 'abc1234');
  assert.equal(file.exportedAt, '2026-12-22T03:04:05.000Z');
  assert.deepEqual(Object.keys(file), [
    'format',
    'version',
    'build',
    'exportedAt',
    'game',
    'designs',
    'quickSave',
    'settings'
  ]);
  assert.deepEqual(file.settings, {
    language: 'en',
    audio: {music: 0.1, effects: 0.2, muted: true},
    autoWarp: true
  });
  assert.ok(!fileOf(s).includes('private-id'));
  assert.throws(() => writeGameFile(storage(), {build: 'x'}), /書き出すゲームの保存がありません/);
});

test('export then import into an empty browser brings back the world, designs, quick save and settings', () => {
  const source = played(),
    text = fileOf(source),
    target = storage(),
    content = readGameFile(text);
  assert.deepEqual(gameFileSummary(content), {
    universalTime: content.game.world.universalTime,
    vessels: 2,
    designs: 2,
    quickSave: true
  });
  assert.equal(content.build, 'test');
  assert.deepEqual(applyGameFile(target, content, {stamp: 5}), {backups: []});
  for (const key of [GAME_KEY, DESIGN_LIBRARY_KEY, LANG_KEY, AUDIO_KEY, AUTO_WARP_KEY])
    assert.equal(target.getItem(key), source.getItem(key), key);
  // A file written before the setting was carried leaves it as it is.
  const older = JSON.parse(text);
  delete older.settings.autoWarp;
  assert.equal(readGameFile(JSON.stringify(older)).autoWarp, null);
  assert.deepEqual(JSON.parse(target.getItem(QUICK_SAVE_KEY)), JSON.parse(source.getItem(QUICK_SAVE_KEY)));
  assert.equal(target.getItem('nemonaut-visitor'), null);
  // The imported world flies: the same vessel with the same fuel as the one that was exported.
  const before = flightFromWorld(readStoredGame(source).world),
    after = flightFromWorld(readStoredGame(target).world);
  assert.deepEqual(after, before);
  assert.deepEqual(
    readDesignLibrary(JSON.parse(target.getItem(DESIGN_LIBRARY_KEY))).designs.map(d => d.name),
    ['Plane A', 'Rocket B']
  );
  // A second export of the imported browser is the same file.
  assert.equal(fileOf(target), text);
});

test('importing keeps the replaced game and designs as backups and reports them', () => {
  const s = played(4000),
    oldGame = s.getItem(GAME_KEY),
    oldDesigns = s.getItem(DESIGN_LIBRARY_KEY),
    other = storage();
  writeStoredGame(other, empty(77));
  other.setItem(DESIGN_LIBRARY_KEY, JSON.stringify(readDesignLibrary({version: 1, designs: []})));
  const {backups} = applyGameFile(s, readGameFile(fileOf(other)), {stamp: 123});
  assert.deepEqual(backups, [GAME_KEY + '-backup-123', DESIGN_LIBRARY_KEY + '-backup-123']);
  assert.equal(s.getItem(backups[0]), oldGame);
  assert.equal(s.getItem(backups[1]), oldDesigns);
  assert.equal(readStoredGame(s).world.universalTime, 77);
  // The file had no quick save and no settings: those stay.
  assert.ok(s.getItem(QUICK_SAVE_KEY));
  assert.equal(s.getItem(LANG_KEY), 'en');
  // Importing what is already stored changes nothing and copies nothing.
  assert.deepEqual(applyGameFile(s, readGameFile(fileOf(s)), {stamp: 124}), {backups: []});
});

test('files that cannot be accepted are refused with a reason before anything is stored', () => {
  const good = JSON.parse(fileOf(played())),
    cases = [
      ['not JSON', '{broken', /JSONではありません/],
      ['an array', '[]', /ゲームファイルではありません/],
      ['another format', JSON.stringify({...good, format: 'something-else'}), /ゲームファイルではありません/],
      ['a craft file', JSON.stringify({version: 1, parts: preset('rocket')}), /ゲームファイルではありません/],
      ['a newer version', JSON.stringify({...good, version: GAME_FILE_VERSION + 1}), /新しい版/],
      ['a bad version', JSON.stringify({...good, version: '1'}), /版が不正/],
      ['no game', JSON.stringify({...good, game: null}), /ゲームの保存がありません/],
      [
        'a game from the future',
        JSON.stringify({...good, game: {...good.game, version: 3}}),
        /ゲームを読めません/
      ],
      [
        'a world with a negative time',
        JSON.stringify({...good, game: {...good.game, world: {...good.game.world, universalTime: -1}}}),
        /ゲームを読めません/
      ],
      [
        'a vessel with an unknown part',
        JSON.stringify({
          ...good,
          game: {
            ...good.game,
            world: {
              ...good.game.world,
              vessels: good.game.world.vessels.map(v => ({
                ...v,
                parts: v.parts.map(p => ({...p, type: 'no-such-part'}))
              }))
            }
          }
        }),
        /ゲームを読めません/
      ],
      [
        'broken designs',
        JSON.stringify({...good, designs: {version: 2, designs: 'x'}}),
        /設計一覧を読めません/
      ],
      [
        'a design with a duplicate id',
        JSON.stringify({
          ...good,
          designs: {...good.designs, designs: [good.designs.designs[0], good.designs.designs[0]]}
        }),
        /設計一覧を読めません/
      ],
      [
        'a broken quick save',
        JSON.stringify({...good, quickSave: {kind: 'nemonaut-flight', parts: []}}),
        /飛行保存を読めません/
      ],
      ['too large', ' '.repeat(MAX_GAME_FILE_LENGTH + 1), /大きすぎます/]
    ];
  for (const [name, text, reason] of cases) assert.throws(() => readGameFile(text), reason, name);
  assert.throws(() => readGameFile(undefined), /大きすぎます/);
});

test('a refused or failed import leaves every stored key as it was', () => {
  const s = played(),
    before = new Map(s.values),
    good = JSON.parse(fileOf(played(9000)));
  // Refused at the check: storage is not even passed in.
  assert.throws(() => readGameFile(JSON.stringify({...good, designs: {version: 30}})));
  assert.deepEqual(s.values, before);
  // The storage fills up while the file is being written: the game written first is put back, and the
  // backups made for this import are removed again.
  const content = readGameFile(JSON.stringify(good)),
    setItem = s.setItem.bind(s);
  s.setItem = (key, value) => {
    if (key === DESIGN_LIBRARY_KEY) throw Error('QuotaExceededError');
    setItem(key, value);
  };
  assert.throws(() => applyGameFile(s, content, {stamp: 9}), /Quota/);
  assert.deepEqual(s.values, before);
});

test('names and unknown keys from a file stay data: no prototype is touched, markup is not interpreted here', () => {
  const good = JSON.parse(fileOf(played())),
    evil = '<img src=x onerror=alert(1)>';
  good.game.workshop.name = evil;
  good.designs.designs[0].name = evil;
  const text = JSON.stringify(good).replace(
      '"format":',
      '"__proto__":{"polluted":true},"constructor":{"prototype":{"polluted":true}},"format":'
    ),
    content = readGameFile(text);
  assert.equal({}.polluted, undefined);
  assert.equal(Object.getPrototypeOf(content), Object.prototype);
  assert.equal(content.polluted, undefined);
  assert.equal(content.game.workshop.name, evil);
  assert.equal(content.designs.designs[0].name, evil);
  const s = storage();
  applyGameFile(s, content);
  assert.equal({}.polluted, undefined);
  assert.ok(!s.getItem(GAME_KEY).includes('polluted'));
  // "__proto__" inside the game is dropped as well, and names longer than the game allows are refused.
  const nested = JSON.stringify(good).replace('"workshop":{', '"workshop":{"__proto__":{"bay":"x"},');
  assert.equal(readGameFile(nested).game.workshop.bay, good.game.workshop.bay);
  good.game.workshop.name = 'n'.repeat(81);
  assert.throws(() => readGameFile(JSON.stringify(good)), /ゲームを読めません/);
});

test('a save in the first format (game and library version 1) imports, wrapped in a file or bare', () => {
  const record = orbiting(3000),
    current = gameRecord({world: worldFromFlight(record), draft}),
    // Version 1 stored the workshop parts in the authored frame and had no partFrame field.
    oldGame = {
      kind: 'omnivehicle-game',
      version: 1,
      world: current.world,
      workshop: {...draft, parts: convertSavedPartFrame(structuredClone(draft.parts), 'decode')}
    },
    oldLibrary = {
      version: 1,
      designs: [
        {
          id: 'old',
          name: 'Old plane',
          bay: 'sph',
          environment: 'runway',
          savedAt: 0,
          parts: oldGame.workshop.parts
        }
      ]
    };
  const wrapped = readGameFile(
    JSON.stringify({
      format: GAME_FILE_FORMAT,
      version: 1,
      build: '3e625f1',
      exportedAt: 'not a date',
      game: oldGame,
      designs: oldLibrary
    })
  );
  assert.equal(wrapped.exportedAt, '');
  assert.equal(wrapped.game.version, 2);
  assert.equal(wrapped.game.kind, 'nemonaut-game');
  assert.deepEqual(wrapped.game.workshop.parts, current.workshop.parts);
  assert.deepEqual(wrapped.designs.designs[0].parts, current.workshop.parts);
  assert.equal(wrapped.designs.version, 2);
  assert.equal(wrapped.quickSave, null);
  assert.equal(wrapped.language, null);
  // The bare text of the stored game is a file too: it replaces the game only.
  const s = played(),
    designs = s.getItem(DESIGN_LIBRARY_KEY),
    bare = readGameFile(JSON.stringify(oldGame));
  assert.equal(bare.designs, null);
  const {backups} = applyGameFile(s, bare, {stamp: 1});
  assert.equal(backups.length, 1);
  assert.equal(s.getItem(DESIGN_LIBRARY_KEY), designs);
  assert.deepEqual(readStoredGame(s).workshop.parts, current.workshop.parts);
  assert.equal(readStoredGame(s).world.universalTime, record.universalTime);
});

test('backups are listed oldest first and only the newest are kept', () => {
  const s = storage();
  s.setItem(GAME_KEY, 'g');
  for (const stamp of [300, 100, 200]) backupStoredGame(s, stamp);
  backupStoredGame(s, 200);
  s.setItem(GAME_KEY + '-backup-notes', 'not a backup of ours');
  s.setItem(DESIGN_LIBRARY_KEY + '-backup-50', 'd');
  assert.deepEqual(
    storedBackups(s),
    ['100', '200', '200-1', '300'].map(t => GAME_KEY + '-backup-' + t)
  );
  assert.deepEqual(
    pruneStoredBackups(s, 2),
    ['100', '200'].map(t => GAME_KEY + '-backup-' + t)
  );
  assert.deepEqual(
    storedBackups(s),
    ['200-1', '300'].map(t => GAME_KEY + '-backup-' + t)
  );
  assert.equal(s.getItem(GAME_KEY + '-backup-notes'), 'not a backup of ours');
  assert.deepEqual(storedBackups(s, DESIGN_LIBRARY_KEY), [DESIGN_LIBRARY_KEY + '-backup-50']);
  assert.deepEqual(
    pruneStoredBackups(s, 0),
    ['200-1', '300'].map(t => GAME_KEY + '-backup-' + t)
  );
});

test('repeated imports never keep more than the newest backups', () => {
  const s = played(),
    a = readGameFile(fileOf(played(1000))),
    b = readGameFile(fileOf(played(2000)));
  for (let i = 0; i < 8; i++) applyGameFile(s, i % 2 ? a : b, {stamp: 1000 + i});
  const kept = storedBackups(s);
  assert.equal(kept.length, BACKUPS_KEPT);
  assert.deepEqual(
    kept,
    [1005, 1006, 1007].map(t => GAME_KEY + '-backup-' + t)
  );
  assert.equal(storedBackups(s, DESIGN_LIBRARY_KEY).length, BACKUPS_KEPT);
});

test('a full storage gives up old backups for the new one, and without room the import is refused untouched', () => {
  const s = played(4000),
    other = storage();
  for (const [k, v] of s.values) other.setItem(k, v);
  other.setItem(GAME_KEY, JSON.stringify(empty(5000)));
  // The same designs, another game: only the game needs a backup.
  const content = readGameFile(fileOf(other)),
    size = () => [...s.values].reduce((n, [k, v]) => n + k.length + v.length, 0),
    game = s.getItem(GAME_KEY).length;
  for (const stamp of [1, 2, 3]) backupStoredGame(s, stamp);
  // Room for the three old backups and nothing more: the new backup takes the place of the oldest.
  const roomy = storage(size() + 200);
  for (const [k, v] of s.values) roomy.setItem(k, v);
  const {backups} = applyGameFile(roomy, content, {stamp: 10});
  assert.deepEqual(backups, [GAME_KEY + '-backup-10']);
  assert.deepEqual(
    storedBackups(roomy),
    [2, 3, 10].map(t => GAME_KEY + '-backup-' + t)
  );
  assert.equal(JSON.stringify(content.game), roomy.getItem(GAME_KEY));
  // No room for even one backup: refused, the game and everything else as before.
  const tight = storage(size() - 3 * game + 200);
  for (const [k, v] of s.values) if (!k.includes('-backup-')) tight.setItem(k, v);
  const before = new Map(tight.values);
  assert.throws(() => applyGameFile(tight, content, {stamp: 11}), BackupFailedError);
  assert.deepEqual(tight.values, before);
  // The player may then replace without a backup.
  assert.deepEqual(applyGameFile(tight, content, {stamp: 12, keepBackup: false}), {backups: []});
  assert.equal(tight.getItem(GAME_KEY), JSON.stringify(content.game));
  assert.deepEqual(storedBackups(tight), []);
});
