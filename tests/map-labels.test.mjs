import test from 'node:test';
import assert from 'node:assert/strict';
import {placeLabels} from '../dist/map-labels.js';
import {spreadHandles} from '../dist/maneuver-gizmo.js';
import {altitudeText, clockText, untilText} from '../dist/map-rows.js';
const bounds = {left: 0, top: 0, right: 800, bottom: 600},
  label = (key, x, y, dx = 0, dy = -1) => ({key, x, y, w: 100, h: 32, dx, dy}),
  clear = (a, b) => a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top;
test('labels of markers at one point keep clear of each other, of the markers and of the panels', () => {
  const panel = {left: 300, top: 150, right: 460, bottom: 290},
    labels = [
      label('ap', 400, 300),
      label('node', 401, 300),
      label('craft', 404, 302),
      label('site', 410, 310, 0, 1)
    ],
    placed = placeLabels(labels, [panel], bounds);
  assert.deepEqual(
    placed.map(p => p.key),
    ['ap', 'node', 'craft', 'site']
  );
  for (const [i, a] of placed.entries()) {
    assert.ok(clear(a, panel), a.key + ' under the panel');
    for (const b of placed.slice(i + 1)) assert.ok(clear(a, b), a.key + ' over ' + b.key);
    for (const l of labels)
      if (l.key !== a.key) assert.ok(l.x < a.left || l.x > a.right || l.y < a.top || l.y > a.bottom);
    assert.ok(a.left >= 0 && a.top >= 0 && a.right <= 800 && a.bottom <= 600);
  }
});
test('a lone label sits where it asked, near its marker; one without room is left out', () => {
  const [only] = placeLabels([label('ap', 400, 300)], [], bounds);
  assert.equal(only.leader, false);
  assert.ok(only.bottom < 300 && only.bottom > 280);
  assert.deepEqual(placeLabels([label('ap', 400, 300)], [bounds], bounds), []);
});
test('a label keeps its place while the first choice is taken and returns when it is free', () => {
  const memory = new Map(),
    at = () => placeLabels([label('ap', 400, 300), label('craft', 402, 300)], [], bounds, memory)[1],
    first = at();
  assert.deepEqual(at(), first);
  const alone = placeLabels([label('craft', 402, 300)], [], bounds, memory)[0];
  assert.ok(alone.bottom < 300);
});
test('handles whose axes nearly coincide on screen are drawn apart, with the true drag direction', () => {
  const axis = (id, angle) =>
      [-1, 1].map(sign => ({
        id,
        sign,
        color: '',
        label: '',
        name: '',
        dx: Math.cos(angle) * sign,
        dy: Math.sin(angle) * sign
      })),
    handles = [...axis('a', 0.1), ...axis('b', 0.15), ...axis('c', 3.2)],
    drawn = spreadHandles(handles);
  for (const [i, p] of drawn.entries()) {
    assert.equal(p.handle, handles[i]);
    for (const q of drawn.slice(i + 1)) assert.ok(Math.hypot(p.x - q.x, p.y - q.y) * 68 > 31);
  }
  const apart = [...axis('a', 0), ...axis('b', 1), ...axis('c', 2)];
  for (const {handle, x, y} of spreadHandles(apart))
    assert.ok(Math.hypot(x - handle.dx, y - handle.dy) < 1e-9);
});
test('the map reads metres below 10 km, one decimal above, and times as minutes', () => {
  assert.equal(altitudeText(9400), '9400 m');
  assert.equal(altitudeText(126897), '126.9 km');
  assert.equal(altitudeText(-512345), '-512.3 km');
  assert.equal(altitudeText(Infinity), '—');
  assert.equal(untilText(3.25), '3.3秒');
  assert.equal(untilText(58.6), '59秒');
  assert.equal(untilText(59.7), '1分 0秒');
  assert.equal(untilText(973), '16分 13秒');
  assert.equal(untilText(null), '—');
  assert.equal(clockText(3725.9), '1:02:05');
});
