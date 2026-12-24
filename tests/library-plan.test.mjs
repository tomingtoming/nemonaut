import test from 'node:test';
import assert from 'node:assert/strict';
import {CATEGORIES, PARTS} from '../dist/catalog.js';
import {RETIRED, formerNames, onShelves, shapesOnly} from '../dist/library-plan.js';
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
  // No group is empty: a shape stands in where all stock parts have gone.
  for (const cat of CATEGORIES.slice(1))
    assert.ok(left.some(([, d]) => d.cat === cat) || SHAPE_CARDS.some(c => c.cat === cat), cat);
});
test('the shelves hold every part once, whatever is added to the catalogue', () => {
  const rows = onShelves([...offered, ['somethingNew', {cat: '推進', name: 'x'}]]),
    types = rows.flatMap(r => r.entries.map(([type]) => type));
  assert.equal(new Set(types).size, types.length);
  assert.equal(types.length, offered.length + 1 - RETIRED.size);
  assert.ok(types.includes('somethingNew'));
});
test('the library offers shapes; one word in the address shows the old parts for a visit', () => {
  assert.equal(shapesOnly(''), true);
  assert.equal(shapesOnly('?library=shapes'), true);
  assert.equal(shapesOnly('?library=all'), false);
});

test('in the hall of the aircraft the jets come before the rocket engines, and legs that fold before bare wheels', () => {
  const entries = Object.entries(PARTS).filter(([, d]) => !d.hidden),
    first = (cat, aircraft) =>
      onShelves(
        entries.filter(([, d]) => d.cat === cat),
        aircraft
      )[0].entries[0][0];
  assert.equal(first('推進', true), 'jet');
  assert.equal(first('推進', false), 'engineSeaSmall');
  assert.equal(first('走行', true), 'gearMainLight');
});
