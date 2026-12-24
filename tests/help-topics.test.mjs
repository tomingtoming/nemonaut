import test from 'node:test';
import assert from 'node:assert/strict';
import {HELP_TOPICS} from '../dist/help-topics.js';
import {clickSelectsAll} from '../dist/number-fields.js';
import {mountFlightPause} from '../dist/flight-pause.js';

test('help covers the autopilots, SAS, the navball marks, warp and the map; touch rows name no key', () => {
  assert.deepEqual(
    HELP_TOPICS.map(t => t.id),
    [
      'ascent',
      'burn',
      'landing',
      'aircraft',
      'marine',
      'sas',
      'marks',
      'target',
      'moon',
      'icemoon',
      'warp',
      'map'
    ]
  );
  for (const topic of HELP_TOPICS)
    for (const touch of [false, true]) {
      const rows = topic.rows(touch);
      assert.ok(rows.length >= 4 && rows.every(([name, text]) => name && text), topic.id);
      if (touch)
        assert.doesNotMatch(
          rows.flat().join('\n'),
          /(^|[\s/·])([A-Z]|Space|Shift|Ctrl)(?=[\s/·]|$)/m,
          topic.id
        );
    }
});
test('only the click that enters a number field selects its value', () => {
  assert.equal(clickSelectsAll({entered: true, dx: 1, dy: 0}), true);
  assert.equal(clickSelectsAll({entered: true, dx: 30, dy: 0}), false, 'dragged over some digits');
  assert.equal(
    clickSelectsAll({entered: false, dx: 0, dy: 0}),
    false,
    'the cursor goes where it was clicked'
  );
});
test('help holds the flight without pausing it: the warp and the pause button stay as they are', () => {
  const nodes = new Map(),
    node = () => ({value: '50', setAttribute() {}, closest: () => ({after() {}}), blur() {}}),
    root = {
      createElement: node,
      querySelector: id => nodes.get(id) ?? nodes.set(id, node()).get(id)
    },
    keys = new Set(['KeyW']);
  let resets = 0;
  const pause = mountFlightPause(root, {keys, clock: {reset: () => resets++}});
  pause.hold(true);
  assert.deepEqual([pause.held, pause.paused, keys.size, resets], [true, false, 0, 1]);
  assert.equal(root.querySelector('#warp').value, '50');
  pause.hold(false);
  assert.deepEqual([pause.held, pause.paused, resets], [false, false, 2]);
  pause.set(true);
  pause.hold(true);
  pause.hold(false);
  assert.equal(pause.paused, true, 'a flight the player had paused stays paused');
});
