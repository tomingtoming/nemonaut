import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {preset} from '../dist/catalog.js';
import '../dist/sample-craft.js';
import {craftChange, oneIdea} from '../dist/craft-change.js';
import {nudgeOf} from '../dist/nudge.js';

const parts = preset('sport-jet'),
  draft = (list, more = {}) => ({parts: structuredClone(list), aside: [], name: 'x', ...more}),
  edited = (type, change) => parts.map(p => (p.type === type ? {...p, ...change(p)} : p));
test('a change has its name: what was added, removed, moved, shaped, painted, staged, set', () => {
  const kind = (a, b) => craftChange(draft(a), draft(b)).kind,
    gear = parts.filter(p => p.type === 'gearMainLight'),
    without = parts.filter(p => !gear.includes(p)),
    body = parts.find(p => p.shape?.kind === 'body');
  assert.equal(kind(without, parts), 'added');
  assert.match(craftChange(draft(without), draft(parts)).text, /「軽ジェット主脚」 ×2を付けた/);
  assert.equal(kind(parts, without), 'removed');
  const back = edited('gearMainLight', p => ({p: [p.p[0], p.p[1], p.p[2] - 0.1]}));
  assert.equal(kind(parts, back), 'moved');
  const thick = parts.map(p => (p === body ? {...p, shape: {...p.shape, length: p.shape.length + 0.1}} : p));
  assert.equal(kind(parts, thick), 'shaped');
  assert.equal(
    kind(
      parts,
      edited('gearMainLight', () => ({paint: 'z'}))
    ),
    'painted'
  );
  assert.equal(
    kind(
      parts,
      edited('gearMainLight', () => ({stage: 4}))
    ),
    'staged'
  );
  assert.equal(
    kind(
      parts,
      edited('gearMainLight', () => ({steeringEnabled: false}))
    ),
    'set'
  );
  assert.equal(kind(parts, []), 'other');
  assert.equal(kind(parts, parts), 'none');
});
test('the same thing done on to the same part is one idea, anything else is not', () => {
  const at = z => edited('gearMainLight', p => ({p: [p.p[0], p.p[1], p.p[2] + z]})),
    change = (a, b) => craftChange(draft(a), draft(b)),
    first = change(parts, at(0.05)),
    second = change(at(0.05), at(0.1)),
    nose = change(
      at(0.1),
      at(0.1).map(p => (p.type === 'gearNoseLight' ? {...p, p: [0, 1, 1]} : p))
    );
  assert.equal(oneIdea(first, second), true);
  assert.equal(oneIdea(second, nose), false);
  assert.equal(oneIdea(change([], parts), change([], parts)), false);
});
test('a section put into an outline is undone apart from the pull that follows it', () => {
  const body = parts.find(p => p.shape?.kind === 'body'),
    sections = body.shape.sections ?? [],
    as = shape => parts.map(p => (p.id === body.id ? {...p, shape: {...p.shape, ...shape}} : p)),
    one = as({sections: [...sections, {at: 0.41, w: 1, h: 1}]}),
    two = as({sections: [...sections, {at: 0.41, w: 1, h: 1.2}]}),
    three = as({sections: [...sections, {at: 0.41, w: 1, h: 1.3}]}),
    change = (a, b) => craftChange(draft(a), draft(b));
  assert.match(change(parts, one).text, /の形を変えた$/);
  assert.equal(oneIdea(change(parts, one), change(one, two)), false);
  assert.equal(oneIdea(change(one, two), change(two, three)), true);
});
test('the arrows go where the player sees them go', () => {
  const v = (...a) => new T.Vector3(...a).normalize(),
    ask = (code, right, forward) => nudgeOf(code, v(...right), v(...forward));
  // From the right side, level: the nose is on the left, up is up.
  assert.deepEqual(ask('ArrowLeft', [0, 0, -1], [-1, 0, 0]), {axis: 2, sign: 1});
  assert.deepEqual(ask('ArrowUp', [0, 0, -1], [-1, 0, 0]), {axis: 1, sign: 1});
  // From above and behind: up on the screen is away from the viewer.
  assert.deepEqual(ask('ArrowUp', [-1, 0, 0], [0, -1, 1]), {axis: 2, sign: 1});
  assert.deepEqual(ask('ArrowRight', [-1, 0, 0], [0, -1, 1]), {axis: 0, sign: -1});
  assert.deepEqual(ask('PageDown', [1, 0, 0], [0, -1, 0]), {axis: 1, sign: -1});
  assert.equal(ask('KeyA', [1, 0, 0], [0, -1, 0]), null);
});
