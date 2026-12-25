import test from 'node:test';
import assert from 'node:assert/strict';
import {bodiesFrom, craftStop, mapRound, nextStop, OWN} from '../dist/map-round.js';
import {BODIES} from '../dist/bodies.js';
import {tabGoesRound} from '../dist/flight-keyboard.js';
import {MapShift, ROUND_WAIT, SHIFT_WAIT} from '../dist/map-shift.js';

const craft = (id, bodyId, more = {}) => ({id, controllable: true, target: false, orbit: {bodyId}, ...more}),
  debris = (id, bodyId, more = {}) => craft(id, bodyId, {controllable: false, ...more});

test('the round goes from the body one is at outward, every body once', () => {
  assert.deepEqual(bodiesFrom('planet'), [
    'planet',
    'moon',
    'icemoon',
    'sun',
    'oboro',
    'azuki',
    'kinako',
    'goma'
  ]);
  assert.deepEqual(bodiesFrom('moon').slice(0, 4), ['moon', 'planet', 'icemoon', 'sun']);
  for (const b of BODIES)
    assert.deepEqual([...bodiesFrom(b.id)].sort(), BODIES.map(b => b.id).sort(), 'from ' + b.id);
});
test('the own craft comes first, each body is followed by the craft at it in the order of their numbers', () => {
  const vessels = [craft('a', 'moon'), craft('b', 'planet'), craft('c', 'moon'), craft('d', 'planet')];
  assert.deepEqual(mapRound('planet', vessels, null).slice(0, 7), [
    OWN,
    'planet',
    craftStop('b'),
    craftStop('d'),
    'moon',
    craftStop('a'),
    craftStop('c')
  ]);
});
test('debris is left out unless it is the target or selected already', () => {
  const wrecks = Array.from({length: 40}, (_, i) => debris('w' + i, 'planet')),
    plain = mapRound('planet', [], null);
  assert.deepEqual(mapRound('planet', wrecks, null), plain);
  assert.ok(
    mapRound('planet', [...wrecks, debris('t', 'planet', {target: true})], null).includes(craftStop('t'))
  );
  assert.equal(mapRound('planet', wrecks, craftStop('w7')).length, plain.length + 1);
  // From a selected wreck the round goes on from where it stands, and it is not met again.
  assert.equal(nextStop('planet', wrecks, craftStop('w7'), 1), 'moon');
  assert.equal(nextStop('planet', wrecks, 'moon', -1), 'planet');
});
test('Tab goes through all and comes back, Shift+Tab the other way', () => {
  const vessels = [craft('a', 'moon'), craft('b', 'planet')],
    walk = step => {
      const seen = [];
      let at = 'body';
      do seen.push((at = nextStop('planet', vessels, at, step)));
      while (seen.length < 30 && nextStop('planet', vessels, at, step) !== seen[0]);
      return seen;
    },
    round = mapRound('planet', vessels, null);
  assert.deepEqual(walk(1), round);
  assert.deepEqual(walk(-1), [...round].reverse());
});
test('Tab keeps moving the focus in a field, a list and from what the keyboard has reached', () => {
  const button = {tagName: 'BUTTON'};
  for (const target of [null, {tagName: 'BODY'}, {tagName: 'CANVAS'}])
    assert.equal(tabGoesRound(target), true);
  assert.equal(tabGoesRound(button, button), true, 'pressed by the mouse');
  assert.equal(tabGoesRound(button, {tagName: 'BUTTON'}), false, 'reached by the keyboard');
  const box = {tagName: 'INPUT', type: 'checkbox'};
  assert.equal(tabGoesRound(box, box), false);
  for (const target of [
    {tagName: 'SELECT', matches: () => false},
    {tagName: 'INPUT', type: 'number'},
    {tagName: 'INPUT', type: 'checkbox'},
    {tagName: 'INPUT', type: 'range'},
    {tagName: 'TEXTAREA'}
  ])
    assert.equal(tabGoesRound(target), false, target.tagName + target.type);
});
/** A MapShift with a clock by hand; `pressed` counts the throttle, `stopped` what nobody else hears. */
function shiftKey() {
  const at = {open: true, now: 1e5, pressed: 0, released: 0, stopped: 0, timers: []},
    shift = new MapShift(
      () => at.open,
      () => at.pressed++,
      () => at.released++,
      {
        now: () => at.now,
        after: (ms, then) => {
          const timer = {due: at.now + ms, then};
          at.timers.push(timer);
          return () => (at.timers = at.timers.filter(t => t !== timer));
        }
      }
    );
  return Object.assign(at, {
    wait(ms) {
      at.now += ms;
      const due = at.timers.filter(t => t.due <= at.now);
      at.timers = at.timers.filter(t => t.due > at.now);
      for (const t of due) t.then();
    },
    down: (code, shiftKey = true, target = {tagName: 'BODY'}) =>
      shift.down({code, key: code, shiftKey, target, stopImmediatePropagation: () => at.stopped++}),
    up: code => shift.up({code})
  });
}
test('Shift+Tab on the map is no throttle: it neither accelerates nor ends an autopilot', () => {
  const k = shiftKey();
  k.down('ShiftLeft');
  k.wait(SHIFT_WAIT - 50);
  k.down('Tab');
  k.wait(5000);
  k.down('Tab');
  k.up('ShiftLeft');
  assert.equal(k.pressed, 0);
  assert.equal(k.stopped, 1);
  // While going round, it waits longer for the next Tab.
  k.down('ShiftLeft');
  k.wait(ROUND_WAIT - 100);
  assert.equal(k.pressed, 0);
  k.down('Tab');
  k.up('ShiftLeft');
  assert.equal(k.pressed, 0);
});
test('Shift alone stays the throttle, on the map after a moment and elsewhere at once', () => {
  const k = shiftKey();
  k.down('ShiftLeft');
  k.wait(SHIFT_WAIT);
  assert.equal(k.pressed, 1);
  // A Tab that comes late lets go of it.
  k.down('Tab');
  assert.equal(k.released, 1);
  k.up('ShiftLeft');
  k.wait(10000);
  k.down('ShiftLeft');
  k.up('ShiftLeft');
  assert.equal(k.pressed, 2, 'a short press');
  k.down('Tab', false);
  k.wait(10000);
  k.open = false;
  k.stopped = 0;
  k.down('ShiftLeft');
  assert.equal(k.stopped, 0);
  k.up('ShiftLeft');
  k.open = true;
  k.down('ShiftLeft', true, {tagName: 'INPUT', type: 'text'});
  assert.equal(k.stopped, 0, 'capitals in a field');
});
