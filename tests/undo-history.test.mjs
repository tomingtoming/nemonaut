// One finished change is one step, a series of key presses is one together, and nothing is joined that the player did apart.
import test from 'node:test';
import assert from 'node:assert/strict';
import {MOST_STEPS, SERIES_PAUSE, UndoHistory} from '../dist/undo-history.js';
import {preset} from '../dist/catalog.js';
import '../dist/sample-craft.js';

const craft = preset('sport-jet'),
  wing = craft.find(p => p.shape?.kind === 'wing'),
  draft = (parts, name = 'x') => JSON.stringify({parts, aside: [], name}),
  shaped = more => craft.map(p => (p === wing ? {...p, shape: {...p.shape, ...more}} : p)),
  moved = z => craft.map(p => (p === wing ? {...p, p: [p.p[0], p.p[1], z]} : p));
/** A craft that is changed as the hall does it. */
function hall(first) {
  const history = new UndoHistory();
  let now = first,
    at = 0;
  return {
    history,
    get now() {
      return now;
    },
    does(next, {series = null, after = 500} = {}) {
      at += after;
      history.mark(now, at, series);
      now = next;
    },
    undo(steps) {
      const done = history.undo(now, steps);
      if (done) now = done.raw;
      return done;
    },
    redo() {
      const done = history.redo(now);
      if (done) now = done.raw;
      return done;
    }
  };
}
test('a wing pulled longer and then swept: one undo keeps the length', () => {
  const h = hall(draft(shaped({span: 3.6}))),
    long = draft(shaped({span: 4.4})),
    swept = draft(shaped({span: 4.4, sweep: 0.7}));
  h.does(long);
  h.does(swept);
  h.undo();
  assert.equal(h.now, long);
  h.redo();
  assert.equal(h.now, swept);
});
test('boosters moved up, nudged and turned: one undo keeps the height', () => {
  const h = hall(draft(moved(0))),
    up = draft(moved(1)),
    turned = draft(moved(1).map(p => (p.id === wing.id ? {...p, r: [0.26, 0, 0]} : p)));
  h.does(up);
  h.does(turned);
  h.undo();
  assert.equal(h.now, up);
});
test('the presses of one key in a row are one step; after a pause, or on something else, another', () => {
  const h = hall(draft(moved(0)));
  for (const z of [0.05, 0.1, 0.15]) h.does(draft(moved(z)), {series: 'nudge a'});
  h.does(draft(moved(0.2)), {series: 'nudge a', after: SERIES_PAUSE + 1});
  h.does(draft(moved(0.25)), {series: 'nudge b'});
  h.undo();
  assert.equal(h.now, draft(moved(0.2)));
  h.undo();
  assert.equal(h.now, draft(moved(0.15)));
  h.undo();
  assert.equal(h.now, draft(moved(0)));
  assert.equal(h.undo(), null);
});
test('a change after a series is a step of its own, and so is a name', () => {
  const h = hall(draft(moved(0)));
  h.does(draft(moved(0.05)), {series: 'nudge a'});
  h.does(draft(moved(1)));
  h.does(draft(moved(1), 'Tsubame'));
  assert.match(h.undo().text, /^名前を/);
  assert.equal(h.now, draft(moved(1)));
  h.undo();
  assert.equal(h.now, draft(moved(0.05)));
});
test('ten back and five on again, and the list says how many parts there were', () => {
  const parts = n => draft(craft.slice(0, n)),
    h = hall(parts(1));
  for (let n = 2; n <= 12; n++) h.does(parts(n));
  const [last] = h.history.list(h.now, 3);
  assert.deepEqual([last.before, last.after], [11, 12]);
  h.undo(10);
  assert.equal(h.now, parts(2));
  for (let i = 0; i < 5; i++) h.redo();
  assert.equal(h.now, parts(7));
});
test('what was tried and taken back leaves no empty step, and the steps have an end', () => {
  const h = hall(draft(moved(0)));
  h.does(draft(moved(1)));
  h.does(draft(moved(2)), {series: 's'});
  h.does(draft(moved(1)), {series: 's'});
  h.undo();
  assert.equal(h.now, draft(moved(0)));
  for (let i = 0; i < MOST_STEPS + 5; i++) h.does(draft(moved(i + 3)));
  assert.equal(h.history.list(h.now, 999).length, MOST_STEPS);
});
