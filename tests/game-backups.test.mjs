// The backups an import (or setting an unreadable save aside) leaves in the browser: listing them,
// putting one back, writing one out and deleting one (game-file.ts).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  GAME_KEY,
  AUTOSAVE_KEY,
  QUICK_SAVE_KEY,
  writeStoredGame,
  readStoredGame,
  backupStoredGame,
  storedBackups
} from '../dist/game-storage.js';
import {
  BACKUPS_KEPT,
  BackupFailedError,
  writeGameFile,
  readGameFile,
  applyGameFile,
  gameFileSummary,
  listBackups,
  readBackup,
  restoreBackup,
  deleteBackup,
  backupFiles
} from '../dist/game-file.js';
import {gameRecord} from '../dist/game-save.js';
import {DESIGN_LIBRARY_KEY, appendDesign, readDesignLibrary} from '../dist/design-library.js';
import {LANG_KEY} from '../dist/i18n.js';
import {Flight} from '../dist/core.js';
import {preset} from '../dist/catalog.js';
import {saveFlight} from '../dist/flight-save.js';
import {worldFromFlight} from '../dist/world-save.js';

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
/** A browser with a game in orbit at `time`, `designs` saved designs, a quick save and a language. */
function played(time, designs = 2) {
  const s = storage(),
    record = orbiting(time);
  writeStoredGame(s, gameRecord({world: worldFromFlight(record), draft}));
  let library = readDesignLibrary({version: 1, designs: []});
  for (let i = 0; i < designs; i++)
    library = appendDesign(library, {...draft, name: 'Design ' + i}, 'd' + i, i);
  s.setItem(DESIGN_LIBRARY_KEY, JSON.stringify(library));
  s.setItem(QUICK_SAVE_KEY, JSON.stringify(record));
  s.setItem(LANG_KEY, 'en');
  return s;
}
const fileOf = s => writeGameFile(s, {build: 'test', now: new Date(Date.UTC(2026, 11, 22, 3, 4, 5))});
/** A game with no vessels at `time` and `designs` saved designs, as a checked file. */
function other(time, designs) {
  const s = storage();
  writeStoredGame(
    s,
    gameRecord({
      world: worldFromFlight(null, {universalTime: time}),
      draft: {parts: [], name: 'Next craft', bay: 'vab', environment: 'land'}
    })
  );
  if (designs !== undefined) {
    let library = readDesignLibrary({version: 1, designs: []});
    for (let i = 0; i < designs; i++)
      library = appendDesign(library, {...draft, name: 'Other ' + i}, 'o' + i, i);
    s.setItem(DESIGN_LIBRARY_KEY, JSON.stringify(library));
  }
  return readGameFile(fileOf(s));
}
const snapshot = s => new Map(s.values);
const summary = (s, b) => {
  const {game, designs} = readBackup(s, b);
  return game ? gameFileSummary({game, designs, quickSave: null}) : {designs: designs.designs.length};
};

test('backups are listed newest first, the game and designs of one import as one entry', () => {
  const s = played(4000, 2),
    vessels = readStoredGame(s).world.vessels.length;
  assert.deepEqual(listBackups(s), []);
  // An import that replaces the game and the designs, then one that replaces the game only.
  applyGameFile(s, other(100, 1), {stamp: 1000});
  applyGameFile(s, other(200), {stamp: 2000});
  // An unreadable save set aside (the centre's 「元データを退避して新しく始める」), and designs alone.
  s.setItem(GAME_KEY + '-backup-1500', '{broken');
  s.setItem(DESIGN_LIBRARY_KEY + '-backup-500', JSON.stringify(readDesignLibrary({version: 1, designs: []})));
  s.setItem(GAME_KEY + '-backup-notes', 'not a backup of ours');
  const list = listBackups(s);
  assert.deepEqual(list, [
    {id: '2000', stamp: 2000, gameKey: GAME_KEY + '-backup-2000', designsKey: null},
    {id: '1500', stamp: 1500, gameKey: GAME_KEY + '-backup-1500', designsKey: null},
    {
      id: '1000',
      stamp: 1000,
      gameKey: GAME_KEY + '-backup-1000',
      designsKey: DESIGN_LIBRARY_KEY + '-backup-1000'
    },
    {id: '500', stamp: 500, gameKey: null, designsKey: DESIGN_LIBRARY_KEY + '-backup-500'}
  ]);
  assert.deepEqual(summary(s, list[0]), {universalTime: 100, vessels: 0, designs: null, quickSave: false});
  assert.throws(() => readBackup(s, list[1]), /バックアップを読めません|バックアップのゲームを読めません/);
  const first = summary(s, list[2]);
  assert.equal(first.vessels, vessels);
  assert.equal(first.designs, 2);
  assert.ok(first.universalTime >= 4000);
  assert.deepEqual(summary(s, list[3]), {designs: 0});
  // Two backups in the same millisecond stay two entries.
  backupStoredGame(s, 2000);
  assert.deepEqual(
    listBackups(s)
      .slice(0, 2)
      .map(b => b.id),
    ['2000-1', '2000']
  );
});

test('restoring a backup brings back its game and designs and sets the replaced game aside', () => {
  const s = played(4000, 2),
    firstGame = s.getItem(GAME_KEY),
    firstDesigns = s.getItem(DESIGN_LIBRARY_KEY),
    quick = s.getItem(QUICK_SAVE_KEY);
  applyGameFile(s, other(100, 1), {stamp: 1000});
  const secondGame = s.getItem(GAME_KEY),
    secondDesigns = s.getItem(DESIGN_LIBRARY_KEY);
  s.setItem(AUTOSAVE_KEY, 'an autosave of the second game');
  const [backup] = listBackups(s);
  const {backups} = restoreBackup(s, backup, {stamp: 3000});
  assert.equal(s.getItem(GAME_KEY), firstGame);
  assert.equal(s.getItem(DESIGN_LIBRARY_KEY), firstDesigns);
  const game = readStoredGame(s);
  assert.ok(game.world.vessels.length > 0);
  assert.ok(game.world.universalTime >= 4000);
  assert.equal(game.workshop.name, 'Draft plane');
  // The autosave belonged to the replaced game; the quick save and settings are not part of a backup.
  assert.equal(s.getItem(AUTOSAVE_KEY), null);
  assert.equal(s.getItem(QUICK_SAVE_KEY), quick);
  assert.equal(s.getItem(LANG_KEY), 'en');
  // The replaced game is the one backup now: the restored one is the game and needs no copy.
  assert.deepEqual(backups, [GAME_KEY + '-backup-3000', DESIGN_LIBRARY_KEY + '-backup-3000']);
  assert.deepEqual(listBackups(s), [{id: '3000', stamp: 3000, gameKey: backups[0], designsKey: backups[1]}]);
  assert.equal(s.getItem(backups[0]), secondGame);
  assert.equal(s.getItem(backups[1]), secondDesigns);
  // And back again.
  restoreBackup(s, listBackups(s)[0], {stamp: 4000});
  assert.equal(s.getItem(GAME_KEY), secondGame);
  assert.equal(s.getItem(DESIGN_LIBRARY_KEY), secondDesigns);
  assert.deepEqual(
    listBackups(s).map(b => b.id),
    ['4000']
  );
});

test('a backup of the game alone leaves the designs, one of the designs alone leaves the game', () => {
  const s = played(4000, 2),
    firstGame = s.getItem(GAME_KEY),
    designs = s.getItem(DESIGN_LIBRARY_KEY);
  applyGameFile(s, other(100), {stamp: 1000});
  restoreBackup(s, listBackups(s)[0], {stamp: 2000});
  assert.equal(s.getItem(GAME_KEY), firstGame);
  assert.equal(s.getItem(DESIGN_LIBRARY_KEY), designs);
  assert.deepEqual(storedBackups(s, DESIGN_LIBRARY_KEY), []);
  // Designs alone.
  const empty = JSON.stringify(readDesignLibrary({version: 1, designs: []}));
  s.setItem(DESIGN_LIBRARY_KEY + '-backup-2500', empty);
  const alone = listBackups(s).find(b => b.id === '2500');
  restoreBackup(s, alone, {stamp: 3000});
  assert.equal(s.getItem(GAME_KEY), firstGame);
  assert.equal(s.getItem(DESIGN_LIBRARY_KEY), empty);
  assert.equal(s.getItem(DESIGN_LIBRARY_KEY + '-backup-3000'), designs);
  assert.equal(s.getItem(DESIGN_LIBRARY_KEY + '-backup-2500'), null);
});

test('a backup that cannot be read is refused and storage stays as it was', () => {
  const s = played(4000, 2);
  applyGameFile(s, other(100, 1), {stamp: 1000});
  const good = s.getItem(GAME_KEY + '-backup-1000'),
    broken = JSON.parse(good);
  broken.world.universalTime = -5;
  const cases = {
    1100: ['{broken', null],
    1200: [JSON.stringify(broken), null],
    1300: ['[]', null],
    1400: ['"<img src=x onerror=alert(1)>"', null],
    // A readable game with an unreadable design library is refused whole.
    1500: [good, JSON.stringify({version: 9, designs: []})],
    1600: [null, 'null']
  };
  for (const [stamp, [game, designs]] of Object.entries(cases)) {
    if (game !== null) s.setItem(GAME_KEY + '-backup-' + stamp, game);
    if (designs !== null) s.setItem(DESIGN_LIBRARY_KEY + '-backup-' + stamp, designs);
  }
  const before = snapshot(s);
  for (const stamp of Object.keys(cases)) {
    const backup = listBackups(s).find(b => b.id === stamp);
    assert.throws(() => readBackup(s, backup), /バックアップ/, stamp);
    assert.throws(() => restoreBackup(s, backup, {stamp: 9000}), /バックアップ/, stamp);
    assert.deepEqual(s.values, before, stamp);
  }
  // One that was deleted meanwhile (another tab).
  const gone = listBackups(s).find(b => b.id === '1000');
  deleteBackup(s, gone);
  const after = snapshot(s);
  assert.throws(() => restoreBackup(s, gone), /見つかりません/);
  assert.deepEqual(s.values, after);
});

test('restoring never loses another backup, whichever of the kept ones is restored', () => {
  for (const pick of [0, 1, 2]) {
    const s = played(4000, 2);
    // Three imports: three backups of the game and of the designs.
    for (let i = 0; i < BACKUPS_KEPT; i++) applyGameFile(s, other(100 + i, i + 3), {stamp: 1000 + i});
    const list = listBackups(s);
    assert.equal(list.length, BACKUPS_KEPT);
    const chosen = list[pick],
      wanted = s.getItem(chosen.gameKey),
      wantedDesigns = s.getItem(chosen.designsKey),
      others = list.filter(b => b !== chosen).map(b => [b.id, s.getItem(b.gameKey), s.getItem(b.designsKey)]),
      current = s.getItem(GAME_KEY);
    restoreBackup(s, chosen, {stamp: 5000});
    assert.equal(s.getItem(GAME_KEY), wanted, 'pick ' + pick);
    assert.equal(s.getItem(DESIGN_LIBRARY_KEY), wantedDesigns);
    const now = listBackups(s);
    assert.equal(now.length, BACKUPS_KEPT);
    assert.equal(now[0].id, '5000');
    assert.equal(s.getItem(now[0].gameKey), current);
    for (const [id, game, designs] of others) {
      const kept = now.find(b => b.id === id);
      assert.ok(kept, 'backup ' + id + ' is still there after restoring pick ' + pick);
      assert.equal(s.getItem(kept.gameKey), game);
      assert.equal(s.getItem(kept.designsKey), designs);
    }
  }
});

test('in a full storage the backup being restored is never given up for room', () => {
  // Four games of the same size: the current one and three backups.
  const base = storage();
  applyGameFile(base, other(150));
  for (let i = 0; i < BACKUPS_KEPT; i++) applyGameFile(base, other(100 + i), {stamp: 1000 + i});
  const used = s => [...s.values].reduce((n, [k, v]) => n + k.length + v.length, 0),
    oldest = listBackups(base).at(-1),
    wanted = base.getItem(oldest.gameKey),
    current = base.getItem(GAME_KEY);
  assert.equal(oldest.id, '1000');
  assert.equal(listBackups(base).length, BACKUPS_KEPT);
  // Room for the new backup only by giving one up: a newer one goes, not the oldest, which is being restored.
  const roomy = storage(used(base) + 10);
  for (const [k, v] of base.values) roomy.setItem(k, v);
  restoreBackup(roomy, oldest, {stamp: 5000});
  assert.equal(roomy.getItem(GAME_KEY), wanted);
  assert.equal(roomy.getItem(GAME_KEY + '-backup-5000'), current);
  assert.deepEqual(
    listBackups(roomy).map(b => b.id),
    ['5000', '1002']
  );
  // No other backup to give up: refused before anything is replaced, the backup being restored still
  // there. Without keeping the current game it then works.
  const tight = storage(used(base) + 10);
  for (const [k, v] of base.values)
    if (k !== GAME_KEY + '-backup-1001' && k !== GAME_KEY + '-backup-1002') tight.setItem(k, v);
  tight.setItem('filler', 'x'.repeat(used(base) - used(tight) - 6));
  const before = snapshot(tight);
  assert.throws(() => restoreBackup(tight, oldest, {stamp: 6000}), BackupFailedError);
  assert.deepEqual(tight.values, before);
  assert.deepEqual(restoreBackup(tight, oldest, {stamp: 6001, keepBackup: false}), {backups: []});
  assert.equal(tight.getItem(GAME_KEY), wanted);
  assert.deepEqual(listBackups(tight), []);
});

test('a failed write while restoring puts everything back, the restored backup included', () => {
  const s = played(4000, 2);
  applyGameFile(s, other(100, 1), {stamp: 1000});
  const [backup] = listBackups(s),
    before = snapshot(s),
    set = s.setItem;
  // The design library cannot be written (storage fails after the game was replaced).
  s.setItem = (key, value) => {
    if (key === DESIGN_LIBRARY_KEY) throw Error('QuotaExceededError');
    set.call(s, key, value);
  };
  assert.throws(() => restoreBackup(s, backup, {stamp: 2000}), /QuotaExceededError/);
  s.setItem = set;
  assert.deepEqual(s.values, before);
});

test('deleting removes both parts of that backup and nothing else', () => {
  const s = played(4000, 2);
  applyGameFile(s, other(100, 1), {stamp: 1000});
  applyGameFile(s, other(200, 1), {stamp: 2000});
  const before = snapshot(s),
    [newest, oldest] = listBackups(s);
  deleteBackup(s, oldest);
  before.delete(GAME_KEY + '-backup-1000');
  before.delete(DESIGN_LIBRARY_KEY + '-backup-1000');
  assert.deepEqual(s.values, before);
  assert.deepEqual(listBackups(s), [newest]);
  deleteBackup(s, newest);
  assert.deepEqual(listBackups(s), []);
  assert.ok(s.getItem(GAME_KEY));
});

test('a readable backup is written out as a game file that imports; an unreadable one as its stored text', () => {
  const s = played(4000, 2),
    firstGame = s.getItem(GAME_KEY),
    firstDesigns = s.getItem(DESIGN_LIBRARY_KEY);
  applyGameFile(s, other(100, 1), {stamp: 1000});
  const before = snapshot(s),
    files = backupFiles(s, listBackups(s)[0], {build: 'test', now: new Date(Date.UTC(2026, 11, 22))});
  assert.equal(files.length, 1);
  assert.equal(files[0].kind, 'game-file');
  assert.ok(files[0].json);
  const content = readGameFile(files[0].text);
  assert.equal(JSON.stringify(content.game), firstGame);
  assert.equal(JSON.stringify(content.designs), firstDesigns);
  assert.equal(content.build, 'test');
  // A backup holds the game and designs only: the current quick save and settings are not put in its file.
  assert.equal(content.quickSave, null);
  assert.equal(content.language, null);
  // Unreadable: the text as it is stored, each part its own file.
  s.setItem(GAME_KEY + '-backup-2000', '{broken <b>');
  s.setItem(DESIGN_LIBRARY_KEY + '-backup-2000', firstDesigns);
  s.setItem(DESIGN_LIBRARY_KEY + '-backup-3000', firstDesigns);
  const stored = snapshot(s),
    [alone, mixed] = listBackups(s);
  assert.deepEqual(backupFiles(s, mixed, {build: 'test'}), [
    {kind: 'game', text: '{broken <b>', json: false},
    {kind: 'designs', text: firstDesigns, json: true}
  ]);
  // Designs alone cannot make a game file either.
  assert.deepEqual(backupFiles(s, alone, {build: 'test'}), [
    {kind: 'designs', text: firstDesigns, json: true}
  ]);
  assert.deepEqual(s.values, stored);
  assert.notDeepEqual(stored, before);
});
