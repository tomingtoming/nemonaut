import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PARTS} from '../dist/catalog.js';
import {makeTranslator} from '../dist/i18n.js';
import {BUTTONS, RETIRED, searchText} from '../dist/library-plan.js';
import {cardWords, finds} from '../dist/part-search.js';
import {SHAPE_CARDS} from '../dist/shape-cards.js';

const translate = makeTranslator(
    JSON.parse(readFileSync(new URL('../src/i18n/en.json', import.meta.url), 'utf8'))
  ),
  offered = Object.keys(PARTS).filter(k => !PARTS[k].hidden && !RETIRED.has(k)),
  search = word => [
    ...offered.filter(k => finds(searchText(k, translate), word)),
    ...SHAPE_CARDS.filter(c =>
      finds(`${c.name} ${translate(c.name)} ${c.words} ${c.id} ${cardWords(c.id)}`, word)
    ).map(c => 'card:' + c.id)
  ];

test('every part is found by the English name on its card, and by its Japanese one', () => {
  for (const k of offered)
    for (const name of [translate(PARTS[k].name), PARTS[k].name])
      assert.ok(search(name).includes(k), name + ' → ' + k);
  for (const c of SHAPE_CARDS)
    for (const name of [translate(c.name), c.name])
      assert.ok(search(name).includes('card:' + c.id), name + ' → ' + c.id);
});

test('the words an English player tried and found nothing with', () => {
  for (const [word, part] of [
    ['Command pod', 'capsule'],
    ['afterburning', 'jetAfterburner'],
    ['turbojet', 'jet'],
    ['radar', 'shipMast'],
    ['solid', 'srbSmall'],
    ['liquid', 'engineSeaMedium'],
    ['vacuum', 'engineVacSmall']
  ])
    assert.ok(search(word).includes(part), word + ' → ' + JSON.stringify(search(word)));
  assert.ok(search('vertical').length > 0);
});

test('no group is chosen by the words on its button, which are another language in English', () => {
  assert.ok(BUTTONS.every(b => translate(b.name) !== b.name && translate(b.short) !== b.short));
  const toolbar = readFileSync(new URL('../src/workshop-toolbar.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(toolbar, /state\.category = [^;]*(textContent|innerText)/);
});
