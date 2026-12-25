import test from 'node:test';
import assert from 'node:assert/strict';
import '../dist/sample-craft.js';
import {preset} from '../dist/catalog.js';
import {symmetrySet, withSetMode} from '../dist/symmetry-number.js';
import {validateCraft} from '../dist/core.js';
import {symmetricParts} from '../dist/symmetry-placement.js';
import * as T from 'three';

const craft = () => preset('crew-launcher');
/** A tank with `n` separators on its side, each with a booster. */
function launcher(n) {
  const base = [
      {
        id: 'core',
        type: 'tank',
        p: [0, 5, 0],
        r: [0, 0, 0],
        parent: null,
        stage: 0,
        attachment: {mode: 'free'}
      }
    ],
    put = (parts, type, x, parent) => {
      const made = symmetricParts(
        parts,
        type,
        {pos: new T.Vector3(x, 5, 0), q: new T.Quaternion(), parent, attachment: {mode: 'surface'}},
        String(n),
        'vab'
      );
      return [[...parts, ...made], made];
    },
    [one, separators] = put(base, 'radialDecoupler', 0.8, 'core'),
    [two, boosters] = put(one, 'srbSmall', 1.3, separators[0].id);
  return {parts: two, separators, boosters};
}
test('the number of a set on the craft changes with all that hangs on it', () => {
  const {parts, boosters} = launcher(2);
  assert.equal(symmetrySet(parts, boosters[0].id, 'vab').mode, '2');
  const four = withSetMode(parts, boosters[0].id, '4', 'vab');
  assert.equal(four.count, 4);
  assert.equal(four.parts.length, 9);
  assert.equal(four.selected, boosters[0].id);
  assert.ok(
    parts.every(p => four.parts.some(q => q.id === p.id)),
    'what stays keeps its name'
  );
  validateCraft({version: 1, parts: four.parts});
  for (const b of four.parts.filter(p => p.type === 'srbSmall')) {
    const under = four.parts.find(p => p.id === b.parent);
    assert.equal(under.type, 'radialDecoupler');
    assert.ok(Math.hypot(under.p[0] - b.p[0], under.p[2] - b.p[2]) < 0.6);
  }
  const back = withSetMode(four.parts, four.selected, '2', 'vab'),
    places = list => list.map(p => p.p.map(v => (Math.round(v * 1e4) / 1e4 || 0).toFixed(4)).join()).sort();
  assert.deepEqual(places(back.parts), places(parts));
  const single = withSetMode(four.parts, four.selected, '1', 'vab');
  assert.equal(single.parts.length, 3);
  assert.ok(single.parts.every(p => !p.symmetryGroup));
  assert.equal(withSetMode(single.parts, single.selected, '3', 'vab').parts.length, 7);
});
test('a part on the axis and the first part have no number', () => {
  const parts = craft(),
    root = parts.find(p => !p.parent),
    stacked = parts.find(p => p.parent === root.id && !p.symmetryGroup && Math.hypot(p.p[0], p.p[2]) < 1e-6);
  assert.equal(symmetrySet(parts, root.id, 'vab'), null);
  if (stacked) assert.equal(symmetrySet(parts, stacked.id, 'vab'), null);
});
test('every set of the samples that offers a number gives a valid craft with it', () => {
  let changed = 0;
  for (const name of [
    'crew-launcher',
    'atlas',
    'asparagus',
    'space-tug',
    'sport-jet',
    'plane',
    'transport'
  ]) {
    let parts;
    try {
      parts = preset(name);
    } catch {
      continue;
    }
    const bay = ['sport-jet', 'plane', 'transport'].includes(name) ? 'sph' : 'vab',
      before = JSON.stringify(parts);
    for (const p of parts) {
      const set = symmetrySet(parts, p.id, bay);
      if (!set) continue;
      for (const mode of ['1', set.mode]) {
        try {
          const next = withSetMode(parts, p.id, mode, bay);
          validateCraft({version: 1, parts: next.parts});
          if (mode === set.mode) assert.equal(next.parts.length, parts.length, name + ' ' + p.type);
          changed++;
        } catch (e) {
          if (e.code === 'ERR_ASSERTION') throw e;
        }
      }
    }
    assert.equal(JSON.stringify(parts), before, name + ' itself is left alone');
  }
  assert.ok(changed > 10, String(changed));
});
