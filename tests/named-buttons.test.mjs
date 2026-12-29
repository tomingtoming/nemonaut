// A text that sends the player to 「…」 must name something that is on a screen by exactly these words, in
// Japanese and in English: a button renamed in one place leaves the hints that name it behind.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {extract} from '../tools/i18n-extract.mjs';
const en = JSON.parse(await readFile(new URL('../src/i18n/en.json', import.meta.url), 'utf8')),
  texts = [...(await extract()).keys()],
  labels = new Set(texts.map(t => t.trim()));
/** Buttons whose words go on with a number: 「ここまで早送り（60秒前で止まる）」. */
const opens = name => labels.has(name + '（');
const named = texts.flatMap(text => [...text.matchAll(/「([^「」]+)」/g)].map(([, name]) => ({text, name})));
test('every name in 「」 is the text of something the game shows', () => {
  assert.ok(named.length > 80);
  const lost = named.filter(({name}) => /[ぁ-ヿ㐀-鿿]/.test(name) && !labels.has(name) && !opens(name));
  assert.deepEqual(lost, []);
});
test('the English text names it by the words it has in English', () => {
  const lost = named
    .filter(({name, text}) => en[name] && !en[text]?.includes(en[name]))
    .map(({name, text}) => name + ' = ' + en[name] + ' | ' + en[text]);
  assert.deepEqual(lost, []);
});
