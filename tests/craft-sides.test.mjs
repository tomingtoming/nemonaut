// Fore and aft are not all of stability: left and right, wings too small to fly on, and what the last change did.
import test from 'node:test';
import assert from 'node:assert/strict';
import '../dist/sample-craft.js';
import {preset, spec} from '../dist/catalog.js';
import {BeforeAfter, lopsided, sidesText, verdictText, WINGLESS} from '../dist/aero-panel.js';
import {sidesOf, slowestOf, weightOf} from '../dist/craft-figures.js';

const verdict = (parts, margin) => {
    const weight = weightOf(parts);
    return {
      kind: 'aircraft',
      margin,
      behind: 1,
      slowest: slowestOf(parts, weight),
      sides: sidesOf(parts, weight)
    };
  },
  wings = parts =>
    parts
      .filter(p => p.shape?.kind === 'wing' && Math.abs(p.p[0]) > 0.05)
      .sort((a, b) => (spec(b).wing ?? 0) - (spec(a).wing ?? 0));
test('the samples balance and have wings to fly on', () => {
  for (const name of ['plane', 'plane-large', 'sport-jet', 'transport']) {
    const v = verdict(preset(name), 0.1);
    assert.equal(lopsided(v.sides), false, name);
    assert.ok(v.slowest < WINGLESS, name + ' ' + v.slowest);
    assert.deepEqual(verdictText(v), {ok: true, text: '前後は安定'});
    assert.equal(sidesText(v.sides), 'つり合う');
  }
});
test('one wing cut short is not called stable, and the side it rolls to is told', () => {
  const parts = preset('sport-jet'),
    [wing] = wings(parts),
    left = wing.p[0] > 0,
    short = parts.map(p => (p === wing ? {...p, shape: {...p.shape, span: 0.3 * p.shape.span}} : p)),
    v = verdict(short, 0.33);
  assert.ok(lopsided(v.sides), JSON.stringify(v.sides));
  assert.equal(verdictText(v).ok, false);
  assert.match(sidesText(v.sides), left ? /^左へ傾く/ : /^右へ傾く/);
});
test('without a main wing no margin reads as good', () => {
  const parts = preset('sport-jet'),
    main = new Set(
      wings(parts)
        .slice(0, 2)
        .map(p => p.id)
    );
  let left = parts;
  for (let grew = true; grew;) {
    const next = left.filter(p => !main.has(p.id) && !main.has(p.parent));
    for (const p of left) if (main.has(p.parent)) main.add(p.id);
    grew = next.length !== left.length;
    left = next;
  }
  const v = verdict(left, 2.34);
  assert.deepEqual(verdictText(v), {ok: false, text: '主翼が足りない'});
  assert.deepEqual(verdictText({...v, margin: 0.2, slowest: WINGLESS + 1}), {
    ok: false,
    text: '主翼が足りない'
  });
});
test('neutral and unstable say that they speak of fore and aft', () => {
  const v = verdict(preset('plane'), 0);
  assert.deepEqual(verdictText(v), {ok: false, text: '前後がほぼ中立'});
  assert.deepEqual(verdictText({...v, margin: -0.2}), {ok: false, text: '前後に不安定'});
});
test('before the change is before the hand came down, however many steps the pull shows', () => {
  const c = new BeforeAfter();
  c.see('8%');
  c.begin();
  for (const v of ['7%', '6%', '5%', '4%']) c.see(v);
  assert.deepEqual([c.last, c.now], ['8%', '4%']);
  // The figure may come after the hand has let go; the next press speaks of the next change.
  c.see('3%');
  assert.equal(c.last, '8%');
  c.begin();
  assert.equal(c.last, '8%', 'a press alone changes nothing');
  c.see('9%');
  assert.deepEqual([c.last, c.now], ['3%', '9%']);
});
