import test from 'node:test';
import assert from 'node:assert/strict';
import {GRIP_APART, layGrips} from '../dist/grip-layout.js';

const room = {left: 0, top: 100, right: 270, bottom: 440},
  apart = spots =>
    Math.min(...spots.flatMap((a, i) => spots.slice(i + 1).map(b => Math.hypot(a.x - b.x, a.y - b.y))));
test('grips for a finger never touch each other and stay in the free picture', () => {
  const crowds = [
    // All on one point, in a corner, in a row, and an end of a small body with its arrow.
    Array.from({length: 8}, () => ({x: 130, y: 300})),
    Array.from({length: 7}, (_, i) => ({x: 262 + i, y: 104})),
    Array.from({length: 7}, (_, i) => ({x: 60 + i * 6, y: 420})),
    [
      {x: 200, y: 250, toward: {x: 0, y: -30}},
      {x: 200, y: 250},
      {x: 208, y: 252},
      {x: 200, y: 243},
      {x: 206, y: 246}
    ]
  ];
  for (const points of crowds) {
    const spots = layGrips(points, room);
    assert.ok(apart(spots) > GRIP_APART - 4, 'apart ' + apart(spots));
    for (const p of spots)
      assert.ok(p.x >= room.left && p.x <= room.right && p.y >= room.top && p.y <= room.bottom);
    assert.deepEqual(layGrips(points, room), spots, 'the same view gives the same places');
  }
  assert.deepEqual(layGrips([], room), []);
});
