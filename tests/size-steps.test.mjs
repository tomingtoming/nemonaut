// Sizes under the hand: what a pull catches at, what it is told as, how finely a slider and the keys go.
import test from 'node:test';
import assert from 'node:assert/strict';
import {caughtSize, keyStep, slideBy, timesWords} from '../dist/size-steps.js';
import {turnOf, turnedWords} from '../dist/smart-snap.js';
import {onSymmetryAxis} from '../dist/symmetry-placement.js';
import {versionWords} from '../dist/design-diff.js';
import {preset} from '../dist/catalog.js';
import '../dist/sample-craft.js';

test('a pull catches at the size it had and at twice that, and says how many times', () => {
  assert.equal(caughtSize(2.05, 2, 0.1), 2);
  assert.equal(caughtSize(3.93, 2, 0.1), 4);
  assert.equal(caughtSize(2.5, 2, 0.1), 2.5);
  assert.equal(timesWords(2.5, 2), ' ×1.25');
  assert.equal(timesWords(2, 2), ' もとの大きさ');
});
test('a slider goes finely near where it was taken and still reaches its ends; the keys go a step', () => {
  assert.ok(slideBy(0.02, false) < 0.01);
  assert.equal(slideBy(0.5, false), 0.5);
  assert.ok(Math.abs(slideBy(-0.1, true)) < 0.01);
  assert.ok(Math.abs(keyStep('ArrowRight', false, 3.6, 0.01) - 3.61) < 1e-9);
  assert.ok(Math.abs(keyStep('ArrowDown', true, 3.6, 0.01) - 3.5) < 1e-9);
  assert.equal(keyStep('KeyA', false, 3.6, 0.01), null);
});
test('the turning keys are told in degrees, added up', () => {
  const wing = preset('sport-jet').find(p => p.shape?.kind === 'wing');
  assert.deepEqual(turnOf(wing, 'KeyQ', true), {axis: 2, degrees: 5});
  assert.deepEqual(turnOf(wing, 'KeyS', false), {axis: 0, degrees: -15});
  assert.equal(turnedWords([0, 0, 10]), '横に 10°');
  assert.equal(turnedWords([-15, 360, 5]), '前後に −15° · 横に 5°');
  assert.equal(turnedWords([0, 0, 0]), '');
});
test('what stands on an end in the middle of the craft is one, however it is tilted', () => {
  const at = (x, y, z) => ({x, y, z});
  assert.ok(onSymmetryAxis(at(0, -4, 0), '4', 'vab'));
  assert.ok(!onSymmetryAxis(at(0.9, -4, 0), '4', 'vab'));
  assert.ok(onSymmetryAxis(at(0, 1.2, -4), 'mirror', 'sph'));
  assert.ok(!onSymmetryAxis(at(1, 1.2, -4), 'mirror', 'sph'));
});
test('a version is told by what it has more and fewer than the one before', () => {
  const jet = preset('sport-jet'),
    gear = jet.filter(p => p.type === 'gearMainLight'),
    without = jet.filter(p => !gear.includes(p));
  assert.equal(versionWords(without, jet), '＋軽ジェット主脚 ×2');
  assert.equal(versionWords(jet, without), '−軽ジェット主脚 ×2');
  assert.equal(versionWords(jet, structuredClone(jet)), '部品と形は同じ');
  const moved = jet.map(p => (gear.includes(p) ? {...p, p: [p.p[0], p.p[1], p.p[2] - 0.2]} : p));
  assert.equal(versionWords(jet, moved), '位置や向きがちがう：2部品');
});
