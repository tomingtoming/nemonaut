import test from 'node:test';
import assert from 'node:assert/strict';
import {hintSpot} from '../dist/hint-place.js';
const row = (left, right, top, high = 34) => ({left, right, top, bottom: top + high}),
  inside = (spot, rows, taken) => {
    const r = rows[spot.row];
    for (const t of taken)
      assert.ok(
        t.right <= spot.left || t.left >= spot.left + spot.width || t.bottom <= r.top || t.top >= r.bottom
      );
  };
test('the hint keeps off the second view and an open window', () => {
  // 1600 x 900 with the window of the aerodynamic centre in the upper row and the second view in the lower ones.
  const rows = [row(312, 1420, 156), row(312, 1420, 800), row(312, 1420, 760)],
    view = {left: 1130, right: 1410, top: 645, bottom: 835},
    steps = {left: 320, right: 555, top: 800, bottom: 838},
    air = {left: 1060, right: 1390, top: 110, bottom: 330};
  const plain = hintSpot(rows, [view, steps], [], 620);
  assert.equal(plain.row, 0);
  assert.equal(plain.width, 620);
  inside(plain, rows, [view, steps]);
  const beside = hintSpot(rows, [view, steps, air], [], 620);
  assert.equal(beside.row, 0);
  assert.equal(beside.width, 620);
  inside(beside, rows, [view, steps, air]);
  // The pointer is where it would be: down, and over the steps, where it has the room.
  const low = hintSpot(rows, [view, steps, air], [{x: 700, y: 170}], 620);
  assert.notEqual(low.row, 0);
  inside(low, rows, [view, steps, air]);
});
test('without the room for one line it is made narrower, without any it has no place', () => {
  const rows = [row(0, 400, 0)];
  assert.equal(hintSpot(rows, [], [], 600).width, 400);
  assert.equal(hintSpot(rows, [{left: 100, right: 300, top: 0, bottom: 30}], [], 600), null);
});
