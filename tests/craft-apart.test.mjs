// A craft taken apart either way at any joint, with the part placed first on either side, and put together again.
import test from 'node:test';
import assert from 'node:assert/strict';
import {examples} from '../dist/examples.js';
import {part, preset, spec} from '../dist/catalog.js';
import '../dist/sample-craft.js';
import {validateCraft, descendants} from '../dist/core.js';
import {CraftBuilder, body, round} from '../dist/craft-builder.js';
import {halfFrom, homeNamed, homeOf, hungFrom, putBack, rootOf, takeOff} from '../dist/craft-apart.js';

const without = ({attachment, ...p}) => p,
  near = (a, b, text) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < 1e-6, `${text}: ${a} / ${b}`)),
  roots = parts => parts.filter(p => !p.parent),
  /** Capsule, tank, engine, ring, tank, engine; the capsule was placed first. */
  twoStages = () => {
    const c = new CraftBuilder('vab'),
      pod = c.root('capsuleEarly', [0, 9, 0]),
      upper = c.join(pod, body(1.5, round(1.25), round(1.25), {use: 'tank'})),
      light = c.join(upper, 'engine'),
      ring = c.join(light, 'decoupler'),
      lower = c.join(ring, body(3, round(1.25), round(1.25), {use: 'tank'})),
      first = c.join(lower, 'engine');
    return {parts: c.done(), pod, upper, light, ring, lower, first};
  };

test('every half of every sample comes off and goes back on as it was', () => {
  let halves = 0;
  for (const key of Object.keys(examples)) {
    const parts = preset(key);
    for (const p of parts)
      for (const to of [1, -1]) {
        const half = halfFrom(parts, p.id, to);
        if (!half) continue;
        halves++;
        const {stays, piece} = takeOff(parts, half.ids, half.joint, p.id);
        assert.equal(stays.length + piece.parts.length, parts.length);
        for (const side of [stays, piece.parts])
          assert.equal(
            roots(side).length,
            roots(parts).length > 1 ? roots(side).length : 1,
            key + ' one root'
          );
        const back = putBack(stays, piece);
        assert.ok(back, `${key} ${p.type} ${to}`);
        assert.deepEqual(back.parts.map(without), parts.map(without), `${key} ${p.type} ${to}`);
        validateCraft({version: 1, parts: back.parts});
      }
  }
  assert.ok(halves > 100, String(halves));
});

test('the capsule that was placed first goes with the upper half, and what stays gets a root of its own', () => {
  const {parts, pod, ring, lower, light} = twoStages(),
    id = x => (typeof x === 'string' ? x : x.id),
    up = halfFrom(parts, id(ring), 1),
    down = halfFrom(parts, id(ring), -1);
  assert.equal(rootOf(parts, id(lower)), id(pod));
  // A ring goes with the lower stage, whichever side is taken.
  assert.ok(up.ids.has(id(pod)) && up.ids.has(id(light)) && !up.ids.has(id(ring)));
  assert.ok(down.ids.has(id(ring)) && down.ids.has(id(lower)) && !down.ids.has(id(light)));
  assert.equal(up.ids.size + down.ids.size, parts.length);
  const {stays, piece} = takeOff(parts, up.ids, up.joint, id(ring));
  assert.deepEqual(
    roots(stays).map(p => p.id),
    [id(ring)]
  );
  for (const p of stays) assert.deepEqual(p.p, parts.find(q => q.id === p.id).p, 'nothing that stays moves');
  assert.equal(piece.parts.length, up.ids.size);
  assert.deepEqual([...halfFrom(parts, id(pod), 1).ids], [id(pod)]);
  assert.equal(halfFrom(parts, id(pod), -1), null, 'that would be the whole craft');
});

test('a new engine and tank put on meanwhile: the lower stage goes back under them', () => {
  const {parts, ring, light} = twoStages(),
    down = halfFrom(parts, ring.id, -1),
    {stays, piece} = takeOff(parts, down.ids, down.joint, ring.id),
    end = stays.find(p => p.id === light.id),
    more = {...part('engine', [0, 0, 0]), id: 'more', parent: light.id, stage: 0};
  more.attachment = {mode: 'node', parentNode: 1, ownNode: 0};
  more.p = [end.p[0], end.p[1] - spec(end).size[1] / 2 - spec(more).size[1] / 2, end.p[2]];
  const back = putBack([...stays, more], piece);
  assert.ok(back);
  assert.equal(back.parts.find(p => p.id === ring.id).parent, 'more');
  // The part it stood on is gone altogether: the lowest free end takes it.
  const gone = putBack(
    stays.filter(p => p.id !== light.id),
    piece
  );
  assert.ok(gone);
  validateCraft({version: 1, parts: gone.parts});
  // Nothing that could take it: null, and it is taken in the hand.
  assert.equal(putBack([], piece), null);
});

test('a part of the skin goes back to its place on a part that has moved', () => {
  const parts = preset('sport-jet'),
    gear = parts.find(p => spec(p).leg && p.parent),
    ids = descendants(parts, gear.id),
    {stays, piece} = takeOff(parts, ids, null, gear.id),
    moved = stays.map(p => ({...p, p: [p.p[0], p.p[1] + 1, p.p[2]]})),
    back = putBack(moved, piece);
  assert.ok(piece.home.place);
  near(back.parts.find(p => p.id === gear.id).p, [gear.p[0], gear.p[1] + 1, gear.p[2]], 'with its hull');
  const named = homeNamed(homeOf(parts, gear.id), new Map([[gear.id, 'new']]));
  assert.equal(named.own, 'new');
  assert.equal(named.on, gear.parent);
});

test('a craft hangs from any part of its stack, but not from what stands on its skin', () => {
  const {parts, first} = twoStages(),
    turned = hungFrom(parts, first.id);
  assert.deepEqual(
    roots(turned).map(p => p.id),
    [first.id]
  );
  assert.deepEqual(
    turned.map(p => p.p),
    parts.map(p => p.p)
  );
  validateCraft({version: 1, parts: turned});
  const jet = preset('sport-jet');
  assert.equal(hungFrom(jet, jet.find(p => p.shape?.kind === 'wing' && p.parent).id), null);
});
