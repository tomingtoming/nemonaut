// Two sides that have come to differ are found and made alike again.
import test from 'node:test';
import assert from 'node:assert/strict';
import {preset} from '../dist/catalog.js';
import '../dist/sample-craft.js';
import {reshape} from '../dist/reshape.js';
import {editSymmetryPose} from '../dist/symmetry-geometry.js';
import {likeThis, unlikeTwins} from '../dist/symmetry-twins.js';

const craft = preset('sport-jet'),
  wing = craft.find(p => p.shape?.kind === 'wing' && p.symmetryGroup),
  twinOf = parts =>
    parts.find(p => p.id !== wing.id && p.symmetryGroup === wing.symmetryGroup && p.type === wing.type),
  at = (parts, id = wing.id) => parts.find(p => p.id === id);
test('a pair as it was placed does not differ', () => {
  assert.deepEqual(unlikeTwins(craft, wing.id), []);
  assert.throws(() => likeThis(craft, wing.id));
});
test('one wing cut short with the link off: either side can be put on the other', () => {
  const span = wing.shape.span,
    short = reshape(craft, wing.id, {...wing.shape, span: span / 2}, {linked: false}),
    twin = twinOf(short);
  assert.deepEqual(
    unlikeTwins(short, wing.id).map(p => p.id),
    [twin.id]
  );
  const both = likeThis(short, wing.id);
  assert.equal(at(both, twin.id).shape.span, span / 2);
  assert.deepEqual(unlikeTwins(both, wing.id), []);
  const back = likeThis(short, twin.id);
  assert.equal(at(back).shape.span, span);
  assert.equal(back.length, craft.length);
});
test('a wing moved by itself: the other goes to the same place on its side', () => {
  const p = at(craft),
    off = editSymmetryPose(craft, wing.id, {position: [p.p[0], p.p[1], p.p[2] - 0.4], rotation: p.r}, false),
    both = likeThis(off, wing.id),
    [a, b] = [at(both), twinOf(both)];
  assert.equal(unlikeTwins(off, wing.id).length, 1);
  assert.ok(Math.abs(a.p[2] - b.p[2]) < 1e-6 && Math.abs(a.p[0] + b.p[0]) < 1e-6);
  assert.ok(Math.abs(a.p[2] - (p.p[2] - 0.4)) < 1e-6);
});
