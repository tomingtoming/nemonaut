// Every card of the parts library has its picture as a file (tools/part-pictures.mjs), taken from the part as it is now.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {partPicture, shapePicture} from '../dist/card-pictures.js';
import {PARTS} from '../dist/catalog.js';
import {HIDDEN_PARTS} from '../dist/kompeito.js';
import {SHAPE_CARDS} from '../dist/shape-cards.js';
import {pictureKeys} from '../tools/part-picture-keys.mjs';

const dir = new URL('../src/assets/cards/', import.meta.url),
  files = readdirSync(dir),
  RUN = 'run: node tools/build.mjs --quiet && node tools/part-pictures.mjs';
test('the picture of each card is there, small, and none is left over', () => {
  const wanted = [
    ...Object.keys(PARTS)
      .filter(type => !PARTS[type].hidden || HIDDEN_PARTS.has(type))
      .map(partPicture),
    ...SHAPE_CARDS.map(c => shapePicture(c.id))
  ].map(path => path.replace('./assets/cards/', ''));
  assert.deepEqual([...files].sort(), wanted.sort(), RUN);
  let whole = 0;
  for (const name of files) {
    const image = readFileSync(new URL(name, dir));
    assert.equal(image.toString('latin1', 0, 4) + image.toString('latin1', 8, 12), 'RIFFWEBP', name);
    assert.ok(image.length > 500 && image.length < 12000, `${name} ${image.length}`);
    whole += image.length;
  }
  assert.ok(whole < 600 * 1024, `${whole} bytes in all`);
});
test('they were taken from the parts as they are now', () => {
  const then = JSON.parse(readFileSync(new URL('../tools/part-pictures.json', import.meta.url), 'utf8')),
    now = pictureKeys();
  assert.deepEqual(
    Object.keys(now).filter(name => now[name] !== then[name]),
    [],
    RUN
  );
});
