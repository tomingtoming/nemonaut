// The foam a hull leaves (ship-wake.ts): which parts make a hull, and how much foam there is.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {hullsAt, wakePower} from '../dist/ship-wake.js';
import {preset, spec} from '../dist/catalog.js';
import '../dist/sample-craft.js';

const ahead = new T.Vector3(0, 0, 1),
  side = new T.Vector3(1, 0, 0),
  up = new T.Vector3(0, 1, 0),
  level = new T.Quaternion(),
  boat = (id, x, y = 0) => ({id, type: 'pontoon', p: [x, y, 0], r: [0, 0, 0]});
test('A boat at rest leaves nothing, and the faster it goes the more foam it makes', () => {
  assert.equal(wakePower(0), 0);
  assert.equal(wakePower(0.9), 0);
  assert.ok(wakePower(8) > 0.5 && wakePower(19) > wakePower(8));
  assert.ok(wakePower(40) <= 1);
});
test('Hulls beside each other leave a track each; what stays dry or under water leaves none', () => {
  const [w, h] = spec({type: 'pontoon'}).size,
    at = (parts, height) => hullsAt(parts, level, height, ahead, side, up);
  assert.equal(at([boat('a', 0)], 0).length, 1);
  assert.ok(Math.abs(at([boat('a', 0)], 0)[0].right - w / 2) < 1e-6);
  assert.equal(at([boat('a', 0)], h).length, 0, 'in the air');
  assert.equal(at([boat('a', 0)], -h).length, 0, 'under water');
  assert.equal(at([boat('a', -2 * w), boat('b', 2 * w)], 0).length, 2);
  assert.equal(at([boat('a', -0.4 * w), boat('b', 0.4 * w)], 0).length, 1);
});
test('The research ship is one hull as wide as it looks', () => {
  const parts = preset('research-ship'),
    [hull, ...others] = hullsAt(parts, level, -3.2, ahead, side, up);
  assert.ok(hull.right - hull.left > 3 && hull.right - hull.left < 7);
  assert.ok(hull.fore - hull.aft > 12);
  assert.equal(others.length, 0);
});
