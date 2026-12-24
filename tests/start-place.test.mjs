import test from 'node:test';
import assert from 'node:assert/strict';
import {preset} from '../dist/catalog.js';
import '../dist/sample-craft.js';
import {placeFor} from '../dist/start-place.js';

test('a ship is offered the sea, an aircraft the runway, a rocket the pad', () => {
  assert.equal(placeFor(preset('boat-large')), 'water');
  assert.equal(placeFor(preset('sport-jet')), 'runway');
  assert.equal(placeFor(preset('crew-launcher')), 'land');
});
test('parts that say nothing leave the start where it is', () => {
  assert.equal(placeFor([]), null);
  assert.equal(placeFor(preset('crew-launcher').filter(p => p.type === 'chute')), null);
});
