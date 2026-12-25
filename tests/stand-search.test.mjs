import test from 'node:test';
import assert from 'node:assert/strict';
import {spec, preset} from '../dist/catalog.js';
import '../dist/sample-craft.js';
import {CraftBuilder, body, round} from '../dist/craft-builder.js';
import {beamsOf, standKind, stillHolds, STAND_HEIGHT} from '../dist/craft-stand.js';
import {coveredOn} from '../dist/pad-room.js';
import {craftDress, fitted} from '../dist/craft-livery.js';
import {liveryScheme} from '../dist/livery-schemes.js';
import {StandSearch} from '../dist/stand-search.js';

const partsOf = id => {
  const made = preset(id);
  return made.parts ?? made;
};
/** All that the stand of a craft depends on, as the hall asks for it. */
function wish(parts, higher = 0) {
  const dress = craftDress(parts, true, 'Test'),
    {kind: made} = liveryScheme(dress.livery.scheme),
    style = made === 'jet' || made === 'transport' ? 'aircraft' : made,
    kind = standKind(parts),
    low = Math.min(...parts.map(p => p.p[1] - spec(p).size[1] / 2));
  return {
    parts,
    worn: {dress, details: fitted(parts, dress, style)},
    kind,
    deck: low - STAND_HEIGHT[kind] - higher
  };
}
const atOnce = w => beamsOf(w.parts, w.kind, w.deck, coveredOn(w.parts, w.worn));
/** A hall with a clock of its own: `step` ms pass whenever it is looked at. */
function hall(step = 1) {
  const waiting = [];
  let time = 0;
  const it = {away: false, shown: 0, frames: 0};
  it.search = new StandSearch({
    frame: then => void waiting.push(then),
    now: () => (time += step),
    away: () => it.away,
    show: () => it.shown++
  });
  it.frame = () => {
    const then = waiting.shift();
    assert.ok(waiting.length === 0, 'one turn a frame');
    if (then) it.frames++;
    then?.();
    return !!then;
  };
  it.rest = () => {
    while (it.frame());
    return it.search.beams;
  };
  return it;
}
const ROW = [
  'booster-launcher',
  'crew-launcher',
  'research-ship',
  'research-sub',
  'space-tug',
  'sport-jet',
  'crew-ship'
];

test('whatever craft is opened after another, its stand is the one a search in one go finds', () => {
  const it = hall();
  for (const id of [...ROW, ...[...ROW].reverse()]) {
    const w = wish(partsOf(id));
    it.search.ask(w);
    assert.deepEqual(it.rest(), atOnce(w), id);
  }
});
test('a new edit drops the search for the one before it; undo and redo end with their own stands', () => {
  const it = hall(),
    whole = wish(partsOf('booster-launcher')),
    fewer = wish(whole.parts.filter(p => p.type !== 'shapedWing')),
    lone = wish(partsOf('space-tug'));
  it.search.ask(lone);
  for (const [n, w] of [whole, fewer, whole, fewer, whole].entries()) {
    it.search.ask(w);
    // Some frames only, then the next change.
    for (let i = 0; i < 3 + n; i++) it.frame();
  }
  assert.equal(it.shown, 0);
  assert.deepEqual(it.rest(), atOnce(whole));
  assert.equal(it.shown, 1);
  for (const w of [fewer, whole, {...fewer, parts: [...fewer.parts]}, lone, whole]) {
    it.search.ask(w);
    assert.deepEqual(it.rest(), atOnce(w));
  }
});
test('the search takes a few milliseconds a frame, and goes on over many', () => {
  const it = hall();
  it.search.ask(wish(partsOf('space-tug')));
  it.search.ask(wish(partsOf('booster-launcher')));
  it.rest();
  assert.ok(it.frames > 20, String(it.frames));
});
test('the old stand stays while a part is put on far from it, and goes when one is put where it stands', () => {
  const build = more => {
      const c = new CraftBuilder('vab'),
        tank = c.root(body(4, round(1.5), round(1.5), {use: 'tank'}), [0, 10, 0]);
      c.join(tank, 'engine');
      more?.(c, tank);
      return c.done();
    },
    plain = wish(build()),
    it = hall();
  const old = it.search.ask(plain);
  assert.ok(old.length > 10);
  // (The same places: what is added does not move the rest.)
  const [arm] = old.filter(b => b.look === 'pad'),
    add = at =>
      wish([...plain.parts, {...partsOf('space-tug')[0], id: 'new', parent: plain.parts[0].id, p: at}]),
    far = {...add([0, 30, 0]), deck: plain.deck},
    near = {...add([...arm.at]), deck: plain.deck};
  assert.deepEqual(it.search.ask(far), old);
  assert.deepEqual(it.rest(), atOnce(far));
  it.search.ask(plain);
  it.rest();
  assert.deepEqual(it.search.ask(near), []);
  // What the pads pressed on is gone.
  assert.ok(
    !stillHolds(
      old,
      plain.parts,
      plain.parts.filter(p => p.shape?.kind !== 'body')
    )
  );
});
test('a floor that goes down or up takes the old stand along, and its posts still reach the craft', () => {
  for (const id of ['space-tug', 'research-ship']) {
    const it = hall(),
      low = wish(partsOf(id)),
      old = it.search.ask(low);
    for (const by of [2, -0.2]) {
      const w = {...low, deck: low.deck - by},
        moved = it.search.ask(w);
      assert.equal(moved.length, old.length);
      for (const [i, b] of moved.entries()) {
        if (b.look === 'pad') assert.deepEqual(b, old[i]);
        if (b.look === 'paint') {
          assert.ok(Math.abs(b.at[1] - b.size[1] / 2 - w.deck) < 1e-9);
          assert.ok(Math.abs(b.at[1] + b.size[1] / 2 - old[i].at[1] - old[i].size[1] / 2) < 1e-9);
        }
      }
      assert.deepEqual(it.rest(), atOnce(w));
      it.search.ask(low);
      it.rest();
    }
  }
});
test('it rests while nobody is in the hall or the craft is still being laid out', () => {
  const it = hall(),
    w = wish(partsOf('crew-launcher'));
  it.search.ask(wish(partsOf('space-tug')));
  it.search.ask(w, false);
  assert.equal(it.frame(), false);
  it.search.ask(w);
  it.frame();
  it.away = true;
  it.frame();
  assert.equal(it.frame(), false);
  it.away = false;
  it.search.ask(w);
  assert.deepEqual(it.rest(), atOnce(w));
});
