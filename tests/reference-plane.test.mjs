import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {
  readReference,
  referenceAxes,
  referenceOver,
  squareOn,
  REFERENCE_SIDES
} from '../dist/reference-plane.js';

test('the picture is seen the right way round: right, up and to the viewer make a right-handed frame', () => {
  for (const side of REFERENCE_SIDES)
    for (const lying of [true, false]) {
      const [right, up, out] = referenceAxes(side, lying);
      assert.ok(right.clone().cross(up).distanceTo(out) < 1e-9, `${side} ${lying}`);
    }
  // The nose of an aircraft (+Z) is on the left in both, as on the keys 1 and 2.
  for (const side of REFERENCE_SIDES) assert.equal(referenceAxes(side, true)[0].z, -1);
});
test('a new picture covers the craft', () => {
  const craft = new T.Box3(new T.Vector3(-3, 1, -6), new T.Vector3(3, 4, 4)),
    set = referenceOver(craft, 'side', true, 4);
  assert.deepEqual([set.wide, set.x, set.y], [10, 1, 2.5]);
  const tall = new T.Box3(new T.Vector3(-1, 0, -1), new T.Vector3(1, 12, 1));
  assert.equal(referenceOver(tall, 'plan', false, 0.25).wide, 3);
  assert.ok(referenceOver(new T.Box3(), 'plan', false, 1).wide > 0);
});
test('stored settings come back as they were, held within their limits; anything else is refused', () => {
  const set = referenceOver(new T.Box3(), 'side', false, 1.5);
  assert.deepEqual(readReference(JSON.parse(JSON.stringify(set))), set);
  assert.equal(readReference({...set, wide: 1e9}).wide, 80);
  for (const bad of [null, 3, 'x', {}, {...set, x: 'left'}, {...set, seen: null}])
    assert.equal(readReference(bad), null);
});
test('it shows square on and is gone askew', () => {
  assert.equal(squareOn(1), 1);
  assert.equal(squareOn(-1), 1);
  assert.equal(squareOn(0.7), 0);
});
