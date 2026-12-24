import test from 'node:test';
import assert from 'node:assert/strict';
import {preset, spec} from '../dist/catalog.js';
import '../dist/sample-craft.js';
import {craftDress, fitted} from '../dist/craft-livery.js';
import {structureSeen} from '../dist/livery-structure.js';
import {STRUCTURES} from '../dist/shape.js';

const partsOf = id => {
  const made = preset(id);
  return made.parts ?? made;
};
/** What a tank shows once its craft is laid out as the hall does. */
function seen(parts, id) {
  const dress = craftDress(parts, true, 'Skylark'),
    p = parts.find(q => q.id === id),
    list = fitted(parts, dress, 'rocket').get(id) ?? [];
  return structureSeen(p, parts, dress.of(p).livery, 'rocket', list);
}
const tanksOf = parts =>
  parts.filter(p => p.shape?.kind === 'body' && p.shape.use === 'tank' && !p.shape.sections);
const built = (parts, id, structure) =>
  parts.map(p => (p.id === id ? {...p, shape: {...p.shape, structure}} : p));

test('a chosen wall is seen as chosen, or the row says why not', () => {
  const parts = partsOf('crew-launcher');
  let shown = 0;
  for (const {id} of tanksOf(parts))
    for (const way of STRUCTURES) {
      const now = seen(built(parts, id, way), id);
      if ('way' in now) {
        assert.equal(now.way, way);
        shown++;
      } else assert.ok(['room', 'foil', 'slim'].includes(now.why), now.why);
    }
  assert.ok(shown >= STRUCTURES.length, 'at least one tank shows them all');
});
test('nothing is promised for a slender tank, one with sections, or another kind of craft', () => {
  const parts = partsOf('crew-launcher'),
    [tank] = tanksOf(parts),
    livery = craftDress(parts, true, '').livery,
    ask = (shape, style = 'rocket') =>
      structureSeen({...tank, paint: undefined, shape: {...tank.shape, ...shape}}, parts, livery, style, []);
  assert.deepEqual(ask({}, 'aircraft'), {why: 'craft'});
  const thin = {w: 0.6, h: 0.6, n: 2};
  assert.deepEqual(ask({front: thin, rear: thin}), {why: 'slim'});
  assert.deepEqual(ask({sections: [{at: 0.5, w: 1, h: 1, n: 2}]}), {why: 'sections'});
  assert.ok(spec(tank).fuel > 0);
});
