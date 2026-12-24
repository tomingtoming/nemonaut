import test from 'node:test';
import assert from 'node:assert/strict';
import '../dist/catalog.js';
import {SHAPE_CARDS} from '../dist/shape-cards.js';
import {partName} from '../dist/shape-names.js';

test('a shaped part is called on the craft what its card calls it', () => {
  // (A card may say more in brackets.)
  for (const card of SHAPE_CARDS) assert.equal(partName(card), card.name.replace(/（.*）$/, ''), card.id);
});
