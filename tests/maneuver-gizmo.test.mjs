import test from 'node:test';
import assert from 'node:assert/strict';
import {
  draggedComponent,
  maneuverHandles,
  placeHandles,
  pulledHandle,
  spreadHandles
} from '../dist/maneuver-gizmo.js';
import {maneuverPreview} from '../dist/maneuver.js';
import {lunarTrial} from '../dist/celestial.js';
test('Gizmo maps projected positive and negative drags to component signs and limits total impulse', () => {
  const {pos, vel} = lunarTrial(10),
    p = maneuverPreview(pos, vel, 'now', 100, 10),
    handles = maneuverHandles(p, 0.4, 0.5);
  assert.equal(handles.length, 6);
  for (const h of handles) {
    assert.ok(Math.abs(draggedComponent(20, h.dx * 30, h.dy * 30, h, [0, 0]) - (20 + 30 * h.sign)) < 1e-8);
    assert.ok(
      Math.abs(draggedComponent(20, h.dx * 30, h.dy * 30, h, [0, 0], true) - (20 + 3 * h.sign)) < 1e-8
    );
  }
  assert.equal(draggedComponent(9999, 100, 0, {dx: 1, dy: 0, sign: 1}, [6000, 0]), 8000);
  assert.deepEqual(maneuverHandles(null, 0, 0), []);
});
test('Handles that would lie under a panel or outside the map are drawn aside, clear of each other', () => {
  const {pos, vel} = lunarTrial(10),
    spread = spreadHandles(maneuverHandles(maneuverPreview(pos, vel, 'now', 100, 10), 0.4, 0.5)),
    bounds = {left: 4, top: 4, right: 1596, bottom: 896},
    bar = {left: 520, top: 68, right: 1080, bottom: 120},
    room = {reach: 68, radius: 15, bounds, covered: [bar]};
  // In the open every handle keeps its place.
  for (const [i, p] of placeHandles(spread, 800, 500, room).entries()) {
    assert.ok(Math.abs(p.x - (800 + spread[i].x * 68)) < 1e-9);
    assert.ok(Math.abs(p.y - (500 + spread[i].y * 68)) < 1e-9);
  }
  for (const [x, y] of [
    [800, 140],
    [560, 150],
    [30, 30],
    [1100, 100]
  ]) {
    const placed = placeHandles(spread, x, y, room);
    assert.equal(placed.length, 6);
    for (const [i, p] of placed.entries()) {
      assert.ok(p.x >= 19 && p.y >= 19, 'on the map');
      assert.ok(
        p.x + 15 <= bar.left || p.x - 15 >= bar.right || p.y + 15 <= bar.top || p.y - 15 >= bar.bottom
      );
      for (const q of placed.slice(i + 1)) assert.ok(Math.hypot(p.x - q.x, p.y - q.y) > 31, 'apart');
    }
  }
});
test('A handle being dragged goes with the pointer along its line, also past its node', () => {
  const node = {x: 100, y: 100},
    from = {x: 160, y: 100};
  assert.deepEqual(pulledHandle(node, from, {x: 0, y: 0}), from);
  assert.deepEqual(pulledHandle(node, from, {x: 45, y: 30}), {x: 205, y: 100});
  assert.deepEqual(pulledHandle(node, from, {x: -90, y: 0}), {x: 70, y: 100});
});
