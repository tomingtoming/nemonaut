// A craft that goes over to the other hall is stood up or laid down as one thing, and nothing of it is lost; a drag on the
// part it hangs from moves all of it; there is room below while something can still be hung there; and what Delete takes.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {preset, spec} from '../dist/catalog.js';
import '../dist/sample-craft.js';
import {validateCraft} from '../dist/core.js';
import {builtFor, dragged, kept, lowest, moved, stoodFor} from '../dist/craft-turn.js';
import {jointOnParent} from '../dist/insert-between.js';
import {opensBelow} from '../dist/first-craft.js';
import {partRotation} from '../dist/part-frame.js';
import {hasSymmetryGeometry, symmetryTargets} from '../dist/symmetry.js';
import {symmetryCounterparts} from '../dist/symmetry-placement.js';
import {deleteKey, eraseWhat, erases} from '../dist/hall-keys.js';

const axis = p => new T.Vector3(0, 1, 0).applyQuaternion(partRotation(p)),
  /** Everything that must not change: who hangs on whom, in which stage, which joints hold, and all distances. */
  same = (a, b) => {
    assert.deepEqual(
      b.map(p => [p.id, p.type, p.parent, p.stage, p.symmetryGroup, JSON.stringify(p.shape)]),
      a.map(p => [p.id, p.type, p.parent, p.stage, p.symmetryGroup, JSON.stringify(p.shape)])
    );
    for (const [i, p] of a.entries()) {
      const q = b[i],
        d = (x, y) => new T.Vector3(...x.p).distanceTo(new T.Vector3(...y.p));
      assert.ok(Math.abs(d(p, a[0]) - d(q, b[0])) < 1e-9);
      assert.equal(!!jointOnParent(b, q), !!jointOnParent(a, p), p.type);
      if (hasSymmetryGeometry(a, p.id))
        assert.equal(symmetryCounterparts(b, q.id).length, symmetryCounterparts(a, p.id).length, p.type);
      assert.equal(symmetryTargets(b, q.id).length, symmetryTargets(a, p.id).length);
    }
    validateCraft({version: 1, parts: b});
  };
test('stood up and laid down again a craft is the same craft', () => {
  for (const [name, from] of [
    ['first-rocket', 'vab'],
    ['booster-launcher', 'vab'],
    ['sport-jet', 'sph'],
    ['research-ship', 'sph']
  ]) {
    const craft = preset(name),
      to = from === 'vab' ? 'sph' : 'vab';
    assert.equal(builtFor(craft), from, name);
    const turned = stoodFor(craft, to, 2);
    assert.equal(builtFor(turned), to, name);
    same(craft, turned);
    assert.ok(Math.abs(lowest(turned) - 2) < 1e-6);
    const root = turned.find(p => !p.parent);
    assert.ok(Math.hypot(root.p[0], root.p[2]) < 1e-9, 'over the middle');
    assert.ok(axis(root)[to === 'vab' ? 'y' : 'z'] > 0.99, 'nose up, or ahead');
    const back = stoodFor(turned, from, lowest(craft));
    same(craft, back);
    for (const [i, p] of craft.entries())
      assert.ok(partRotation(p).angleTo(partRotation(back[i])) < 1e-5, name + ' ' + p.type);
  }
});
test('a drag moves the whole craft, in steps, up and down but not into the floor, and never off the middle', () => {
  const craft = preset('first-rocket'),
    low = lowest(craft),
    up = dragged(new T.Vector3(0.7, 1.31, -0.4), 'vab', low, true);
  assert.equal(up.y, 1.25);
  assert.deepEqual(kept(up, 'vab').toArray(), [0, 1.25, 0]);
  same(craft, moved(craft, new T.Matrix4().makeTranslation(kept(up, 'vab'))));
  const down = dragged(new T.Vector3(0, -50, 0), 'vab', 5, false);
  assert.ok(Math.abs(5 + down.y - 0.2) < 1e-9);
  assert.ok(dragged(new T.Vector3(0, -1, 0), 'vab', -3, false).y >= 0, 'one that hangs low already stays');
  assert.deepEqual(kept(dragged(new T.Vector3(2, 0, 0.9), 'sph', 1, true), 'sph').toArray(), [0, 0, 1]);
});
test('while something can be hung below, the craft says so: not once an engine closes it', () => {
  const rocket = preset('first-rocket'),
    pod = rocket.filter(p => spec(p).control).map(p => ({...p, parent: null, attachment: {mode: 'free'}}));
  assert.ok(opensBelow(pod));
  assert.ok(!opensBelow(rocket));
});
test('Delete and Backspace take the part that is chosen; a section only while the outline is drawn', () => {
  assert.ok(erases('Delete') && erases('Backspace') && !erases('KeyX'));
  assert.equal(eraseWhat({outline: false, onSection: true, chosen: true}), 'part');
  assert.equal(eraseWhat({outline: true, onSection: true, chosen: true}), 'section');
  assert.equal(eraseWhat({outline: true, onSection: false, chosen: true}), 'part');
  assert.equal(eraseWhat({outline: false, onSection: false, chosen: false}), 'ask');
  assert.equal(deleteKey('MacIntel'), '⌫');
  assert.equal(deleteKey('Win32'), 'Delete');
});
