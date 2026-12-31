import test from 'node:test';
import assert from 'node:assert/strict';
import {PARTS} from '../dist/catalog.js';
import {
  ALL,
  BUTTONS,
  RETIRED,
  buttonsFor,
  formerNames,
  onShelves,
  placeOf,
  placeOfCard,
  shapesOnly,
  under
} from '../dist/library-plan.js';
import {HIDDEN_PARTS} from '../dist/kompeito.js';
import {hasSign} from '../dist/shelf-signs.js';
import {SHAPE_CARDS, shapeCard} from '../dist/shape-cards.js';

const offered = Object.entries(PARTS).filter(([, d]) => !d.hidden);
test('every part that leaves the library has a card that stands in for it', () => {
  for (const [type, card] of RETIRED) {
    assert.ok(PARTS[type], type);
    assert.ok(shapeCard(card), card);
    assert.ok(formerNames(card).includes(PARTS[type].name), type + ' is found by its old name');
  }
});
test('no wing, tank, cone or control surface is left beside the shapes', () => {
  const left = offered.filter(([type]) => !RETIRED.has(type));
  for (const [type, d] of left) {
    // The round tank comes with its struts and lines, which no shape has. A ship's rudder stays: a cast fitting of its own, not a surface to be drawn.
    assert.ok(!d.wing || ['rudderSpade', 'sternPlane'].includes(type), type + ' is a wing');
    assert.ok((d.cat !== '燃料' || type === 'tankSphere') && d.cat !== '空力', type + ' is in ' + d.cat);
  }
});
const stock = offered.filter(([type]) => !RETIRED.has(type)),
  earned = [...HIDDEN_PARTS].filter(type => PARTS[type]).map(type => [type, PARTS[type]]),
  cards = SHAPE_CARDS.map(c => c.id);
test('every part and every card of any shape stands under exactly one button and one heading', () => {
  const shelves = BUTTONS.flatMap(b => b.shelves),
    types = shelves.flatMap(s => s.types),
    shapes = shelves.flatMap(s => s.cards ?? []);
  assert.deepEqual(types.toSorted(), [...stock, ...earned].map(([type]) => type).toSorted());
  assert.deepEqual(shapes.toSorted(), cards.toSorted());
  const names = shelves.map(s => s.name);
  assert.equal(new Set(names).size, names.length, 'a heading is there once');
  assert.ok(!names.some(name => /そのほか/.test(name)));
  assert.equal(BUTTONS.length, 13);
  for (const b of [{id: 'all'}, ...BUTTONS]) assert.ok(hasSign(b.id), b.id + ' has a sign');
});
test('a part is seen under its button and its filter, and nowhere else; an old one where its card is', () => {
  for (const [type] of [...offered, ...earned]) {
    const place = placeOf(type);
    assert.ok(under(place, ALL, null));
    assert.deepEqual(
      BUTTONS.filter(b => under(place, b.name, null)).map(b => b.name),
      [place.button]
    );
    const {shelves} = BUTTONS.find(b => b.name === place.button);
    assert.equal(shelves.filter(s => under(place, place.button, s.name)).length, 1, type);
  }
  for (const [type, card] of RETIRED) assert.deepEqual(placeOf(type), placeOfCard(card));
});
test('nothing hints at the hidden parts before they are earned: no button, heading or filter of theirs', () => {
  const before = onShelves(stock, cards),
    after = onShelves([...stock, ...earned], cards),
    headings = rows => rows.map(r => r.heading);
  for (const {entries} of before) for (const [type] of entries) assert.ok(!HIDDEN_PARTS.has(type), type);
  assert.deepEqual(
    headings(after).filter(h => !headings(before).includes(h)),
    ['推力フレーム', '光で進む', '分かれて回る船']
  );
  assert.deepEqual(
    [...new Set(before.map(r => r.button))].toSorted(),
    BUTTONS.map(b => b.name).toSorted(),
    'no button is empty without them'
  );
});
test('the library offers shapes; one word in the address shows the old parts for a visit', () => {
  assert.equal(shapesOnly(''), true);
  assert.equal(shapesOnly('?library=shapes'), true);
  assert.equal(shapesOnly('?library=all'), false);
});

test('the hall of the rockets begins with what a rocket needs, that of the aircraft with wings, jets and wheels', () => {
  const at = (aircraft, id) => buttonsFor(aircraft).findIndex(b => b.id === id);
  for (const aircraft of [false, true]) {
    assert.equal(buttonsFor(aircraft).length, BUTTONS.length);
    assert.equal(at(aircraft, 'crew'), 0);
  }
  for (const id of ['wing', 'jet', 'wheel']) {
    assert.ok(at(true, id) < at(true, 'rocket') && at(true, id) < 5, id);
    assert.ok(at(false, id) > at(false, 'rocket'), id);
  }
  const rows = onShelves(stock, cards, true).map(r => r.button);
  assert.ok(rows.indexOf('翼') < rows.indexOf('ロケット'));
});
