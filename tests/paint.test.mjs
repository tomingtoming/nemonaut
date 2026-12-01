import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {Mesh} from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {validateCraft} from '../dist/core.js';
import {preset} from '../dist/catalog.js';
import {saveCraft, loadCraft} from '../dist/craft-save.js';
import {DEFAULT_PAINT, PAINT_SCHEMES, isPaintId, paintParts, paintScheme} from '../dist/paint.js';
import {PartMaterial, paintModel, tunePartModel} from '../dist/part-materials.js';

async function model(file) {
  const data = await readFile(new URL(`../dist/assets/parts/${file}.glb`, import.meta.url));
  const {scene} = await new GLTFLoader().parseAsync(
    data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength),
    ''
  );
  tunePartModel(scene, true);
  return scene;
}
const materials = root => {
  const found = [];
  root.traverse(o => o instanceof Mesh && found.push(o.material));
  return found;
};

test('schemes are a fixed, plausible palette with the classic scheme first', () => {
  assert.equal(PAINT_SCHEMES[0].id, DEFAULT_PAINT);
  assert.deepEqual(PAINT_SCHEMES[0].coats, {});
  assert.ok(PAINT_SCHEMES.length >= 14 && PAINT_SCHEMES.length <= 20);
  assert.equal(new Set(PAINT_SCHEMES.map(s => s.id)).size, PAINT_SCHEMES.length);
  for (const scheme of PAINT_SCHEMES) {
    assert.ok(isPaintId(scheme.id), scheme.id);
    for (const coat of Object.values(scheme.coats))
      assert.ok(Math.max(...coat.color) <= 0.8, `${scheme.id} is brighter than paint`);
  }
});

test('unknown and absent paint ids are the default scheme', () => {
  assert.equal(paintScheme(undefined).id, DEFAULT_PAINT);
  assert.equal(paintScheme('from-a-newer-build').id, DEFAULT_PAINT);
});

test('painting copies the parts, stores the id and drops it for the default scheme', () => {
  const parts = preset('rocket'),
    ids = new Set([parts[1].id]),
    painted = paintParts(parts, ids, 'submarine');
  assert.equal(parts[1].paint, undefined);
  assert.equal(painted[1].paint, 'submarine');
  assert.equal(painted[0], parts[0]);
  assert.equal('paint' in paintParts(painted, ids, DEFAULT_PAINT)[1], false);
  assert.equal('paint' in paintParts(parts, ids, 'no-such-scheme')[1], false);
});

test('a craft keeps its paint through validation and the design save, and bad ids are rejected', () => {
  const plain = preset('rocket'),
    parts = paintParts(plain, new Set(plain.map(p => p.id)), 'insulation');
  assert.ok(validateCraft({version: 1, parts}).every(p => p.paint === 'insulation'));
  assert.ok(
    loadCraft(JSON.parse(JSON.stringify(saveCraft(parts, 'painted')))).every(p => p.paint === 'insulation')
  );
  // An id of a scheme this build does not know is kept (it draws as the default scheme).
  assert.equal(
    validateCraft({version: 1, parts: [{...parts[0], paint: 'future-scheme'}]})[0].paint,
    'future-scheme'
  );
  for (const paint of [3, '', 'Bad Id', 'x'.repeat(40), null])
    assert.throws(() => validateCraft({version: 1, parts: [{...parts[0], paint}]}));
});

test('the default scheme leaves a model on the shared materials; a scheme swaps in shared variants', async () => {
  const base = await model('tank'),
    plain = base.clone(true),
    a = base.clone(true),
    b = base.clone(true);
  paintModel(plain, undefined);
  paintModel(a, 'submarine');
  paintModel(b, 'submarine');
  assert.deepEqual(materials(plain), materials(base));
  const before = materials(base),
    after = materials(a);
  assert.deepEqual(after, materials(b), 'one variant per material and scheme');
  let repainted = 0;
  after.forEach((material, i) => {
    assert.ok(material instanceof PartMaterial);
    assert.equal(material.name, before[i].name);
    assert.equal(material.customProgramCacheKey(), before[i].customProgramCacheKey());
    if (before[i].role) {
      assert.notEqual(material, before[i]);
      repainted++;
    } else assert.equal(material, before[i], `${material.name} has no paint role`);
  });
  assert.ok(repainted > 0);
  // The shared originals are untouched.
  assert.ok(Math.max(...before.find(m => m.role === 'body').color.toArray()) > 0.5);
});
