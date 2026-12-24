import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, readFileSync, readdirSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import '../dist/examples.js';
import {readGameFile} from '../dist/game-file.js';
import {readLivery} from '../dist/livery-plan.js';
import {readSaves, writeSaves} from '../tools/save-compat.mjs';

const dist = fileURLToPath(new URL('../dist', import.meta.url));
/** What the build before (r7, 49ce8ede) takes for a paint: a short word, or a livery as it wrote it. */
const BEFORE =
  /^(?:[a-z0-9-]{1,24}|!?L1\|[a-z]{1,16}\|[0-9a-f]{18}\|[0-3]n?u?e?\|\d{1,3}\.\d{1,3}\.\d{1,3}\|[^|]{0,36}\|[^|]{0,16}(?:\|[\d.~-]+)?)$/u;
const paints = (value, found = []) => {
  if (Array.isArray(value)) for (const v of value) paints(v, found);
  else if (value && typeof value === 'object') {
    if (typeof value.type === 'string' && value.paint !== undefined) found.push(value.paint);
    for (const v of Object.values(value)) paints(v, found);
  }
  return found;
};
test('Every save this build writes holds only paint the build before reads, and opens again as it was', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'nemonaut-saves-'));
  try {
    const names = await writeSaves(dist, folder);
    for (const name of ['painted', 'material', 'worn', 'own-paint', 'marked', 'flown'])
      assert.ok(names.includes(name));
    let seen = 0,
      more = 0;
    for (const file of readdirSync(folder)) {
      if (file.endsWith('.types.json')) continue;
      const text = readFileSync(join(folder, file), 'utf8'),
        value = JSON.parse(text),
        // (The autosave is a store: its texts are inside.)
        whole = file.endsWith('.autosave.json') ? value.map(([, v]) => JSON.parse(v)) : value;
      for (const paint of paints(whole)) {
        seen++;
        assert.match(paint, BEFORE, file);
      }
      more += text.split('paintMore').length - 1;
    }
    assert.ok(seen > 1000 && more > 50, `${seen} paints, ${more} rests`);
    for (const [craft, kind, wrong] of await readSaves(dist, folder))
      assert.equal(wrong, '', `${craft} ${kind}`);
  } finally {
    rmSync(folder, {recursive: true});
  }
});
test('A game file of the build before opens with its paint', () => {
  const game = readGameFile(readFileSync(new URL('./fixtures/game-file-r7.json', import.meta.url), 'utf8')),
    parts = game.quickSave.parts;
  assert.ok(parts.length > 3 && parts.every(p => readLivery(p.paint)?.livery.scheme === 'meridian'));
  assert.equal(readLivery(parts[0].paint).livery.wear, 0.5);
  assert.equal(game.game.world.vessels.length, 1);
});
