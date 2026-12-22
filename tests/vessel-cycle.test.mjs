import test from 'node:test';
import assert from 'node:assert/strict';
import {vesselRing, nextInRing, vesselKey, switchQuestion} from '../dist/vessel-cycle.js';

const ships = [
  {id: 'far', controllable: true, distance: 900},
  {id: 'me', controllable: true, distance: 0},
  {id: 'debris', controllable: false, distance: 5},
  {id: 'near', controllable: true, distance: 20}
];
test('] walks the controllable vessels nearest first and [ walks back; wreckage is skipped', () => {
  const ring = vesselRing(null, 'me', ships);
  assert.deepEqual(ring, ['me', 'near', 'far']);
  assert.equal(nextInRing(ring, 'me', 1), 'near');
  assert.equal(nextInRing(ring, 'me', -1), 'far');
  assert.equal(nextInRing(ring, 'far', 1), 'me');
  assert.equal(nextInRing(['me'], 'me', 1), null, 'alone: nothing to switch to');
});
test('repeated presses visit every vessel although the distances change with each switch', () => {
  let ring = vesselRing(null, 'me', ships),
    at = 'me';
  const seen = [];
  for (let i = 0; i < 3; i++) {
    at = nextInRing(ring, at, 1);
    seen.push(at);
    // Seen from `near`, `me` is the nearest again: the kept ring still goes on to `far`.
    ring = vesselRing(
      ring,
      at,
      ships.map(s => ({...s, distance: s.id === at ? 0 : s.id === 'me' ? 1 : 500}))
    );
  }
  assert.deepEqual(seen, ['near', 'far', 'me']);
  assert.deepEqual(
    vesselRing(ring, 'me', ships.slice(1)),
    ['me', 'near'],
    'a vessel that is gone rebuilds the ring'
  );
});
test('[ and ] belong to the map while it is open and switch vessels in the flight view', () => {
  assert.deepEqual(vesselKey(']', false), {to: 'switch', step: 1});
  assert.deepEqual(vesselKey('[', false), {to: 'switch', step: -1});
  assert.deepEqual(vesselKey(']', true), {to: 'map'});
  assert.equal(vesselKey('p', false), null);
});
test('the switch asks only when an autopilot flies the vessel, and mentions warp only then', () => {
  assert.equal(switchQuestion(null, 1000, 'B'), null);
  const slow = switchQuestion({name: '自動投入'}, 1, 'B');
  assert.match(slow.title, /自動操縦が中止されます/);
  assert.match(slow.lines.join('\n'), /自動投入/);
  assert.doesNotMatch(slow.lines.join('\n'), /時間倍率/);
  assert.match(switchQuestion({name: '自動投入'}, 50, 'B').lines.join('\n'), /50倍 から 1倍/);
});
