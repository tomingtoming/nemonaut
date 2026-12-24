import test from 'node:test';
import assert from 'node:assert/strict';
import {preset} from '../dist/catalog.js';
import '../dist/sample-craft.js';
import {examples} from '../dist/examples.js';
import {feetOf, groundPlane} from '../dist/deck-contact.js';
import {standKind} from '../dist/craft-stand.js';

const partsOf = id => {
  const made = preset(id);
  return made.parts ?? made;
};
const gaps = (parts, {height, rise}) => feetOf(parts).map(f => f.y - (height + rise * f.z));
test('every sample on wheels or legs has all its feet on the turntable, and none in it', () => {
  let seen = 0;
  for (const id of Object.keys(examples)) {
    const parts = partsOf(id);
    if (standKind(parts) !== 'own') continue;
    seen++;
    const plane = groundPlane(parts);
    for (const gap of gaps(parts, plane)) {
      assert.ok(gap > -1e-3, `${id}: ${gap}`);
      assert.ok(gap < 0.02, `${id}: ${gap}`);
    }
  }
  assert.ok(seen >= 6);
});
test('a craft with one leg far too short does not lean the hall over', () => {
  const parts = partsOf('sport-jet').map(p =>
      p.type === 'gearNoseLight' ? {...p, p: [p.p[0], p.p[1] - 0.6, p.p[2]]} : p
    ),
    plane = groundPlane(parts);
  assert.equal(plane.rise, 0);
  assert.ok(gaps(parts, plane).every(gap => gap > -1e-3));
});
test('without three feet there is no such ground', () => {
  assert.equal(groundPlane([]), null);
  assert.equal(groundPlane(partsOf('first-rocket')), null);
});
