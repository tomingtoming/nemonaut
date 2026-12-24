import test from 'node:test';
import assert from 'node:assert/strict';
import {PARTS} from '../dist/catalog.js';
import {cardWords, finds, inGroup, wordsOf} from '../dist/part-search.js';
import {SHAPE_CARDS} from '../dist/shape-cards.js';

const search = word => [
  ...Object.entries(PARTS)
    .filter(([k, d]) => !d.hidden && finds(`${d.name} ${d.code} ${k} ${wordsOf(k)}`, word))
    .map(([k]) => k),
  ...SHAPE_CARDS.filter(c => finds(`${c.name} ${c.words} ${c.id} ${cardWords(c.id)}`, word)).map(
    c => 'card:' + c.id
  )
];
test('a part is found by the everyday word for it', () => {
  for (const [word, part] of [
    ['傘', 'parachute'],
    ['ライト', 'floodlight'],
    ['らいと', 'floodlight'],
    ['舵', 'rudder'],
    ['舵', 'card:fin'],
    ['スクリュー', 'propeller'],
    ['タイヤ', 'maingear'],
    ['電池', 'battery'],
    ['切り離し', 'decoupler'],
    ['chute', 'parachute'],
    ['ＪＥＴ', 'jet'],
    ['しっぽ', 'card:tail'],
    ['大型 タンク', 'tankLarge']
  ])
    assert.ok(search(word).includes(part), word + ' → ' + part);
  assert.deepEqual(search('ぬりかべ'), []);
});
test('the screw of a ship is among the ships too', () => {
  assert.ok(inGroup('propeller', PARTS.propeller.cat, '船舶'));
  assert.ok(inGroup('propeller', PARTS.propeller.cat, '推進'));
  assert.ok(!inGroup('jet', PARTS.jet.cat, '船舶'));
});
