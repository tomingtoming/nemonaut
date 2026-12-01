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

test('paint survives the flight save, the world save and the game record', async () => {
  const {Flight} = await import('../dist/core.js');
  const {saveFlight, loadFlight} = await import('../dist/flight-save.js');
  const {worldFromFlight, validateWorld, flightFromWorld} = await import('../dist/world-save.js');
  const {gameRecord, validateGame, editingParts} = await import('../dist/game-save.js');
  const plain = preset('launcher'),
    parts = paintParts(plain, new Set(plain.slice(0, 3).map(p => p.id)), 'gold'),
    expected = parts.map(p => p.paint ?? null),
    f = new Flight(parts, 'orbit');
  try {
    const saved = JSON.parse(JSON.stringify(saveFlight(f))),
      // The quick save stores exactly this record.
      loaded = loadFlight(saved);
    assert.deepEqual(
      loaded.parts.map(p => p.paint ?? null),
      expected
    );
    loaded.dispose();
    const world = validateWorld(JSON.parse(JSON.stringify(worldFromFlight(saved)))),
      again = loadFlight(flightFromWorld(world, world.vessels[0].vesselId));
    assert.deepEqual(
      again.parts.map(p => p.paint ?? null),
      expected
    );
    again.dispose();
    const game = validateGame(
      JSON.parse(
        JSON.stringify(gameRecord({world, draft: {parts, name: 'Painted', bay: 'vab', environment: 'land'}}))
      )
    );
    assert.deepEqual(
      editingParts(game).map(p => p.paint ?? null),
      expected
    );
  } finally {
    f.dispose();
  }
});

test('the engine cover wears the paint of the stage it stands on and follows a repaint', async () => {
  const {Object3D} = await import('three');
  const {engineShrouds, syncEngineShrouds} = await import('../dist/engine-shrouds.js');
  const source = await model('engine-shroud'),
    plain = preset('launcher'),
    spec = engineShrouds(plain)[0];
  assert.ok(spec, 'the launcher has a covered engine');
  const objects = new Map(plain.map(p => [p.id, new Object3D()])),
    coverMaterials = () => materials(objects.get(spec.engineId).userData.engineShroud);
  syncEngineShrouds(plain, objects, source);
  const unpainted = coverMaterials();
  assert.deepEqual(unpainted, materials(source));
  const painted = paintParts(plain, new Set([spec.supportId]), 'insulation');
  syncEngineShrouds(painted, objects, source);
  assert.notDeepEqual(coverMaterials(), unpainted);
  // Painting the engine itself does not change the cover.
  syncEngineShrouds(paintParts(painted, new Set([spec.engineId]), 'submarine'), objects, source);
  const after = objects.get(spec.engineId).userData.engineShroud;
  syncEngineShrouds(paintParts(painted, new Set([spec.engineId]), 'red'), objects, source);
  assert.equal(objects.get(spec.engineId).userData.engineShroud, after);
  syncEngineShrouds(plain, objects, source);
  assert.deepEqual(coverMaterials(), unpainted);
});

test('radiator panels and dish reflectors are not painted; a floodlight lens is lit', async () => {
  const tune = async (file, variant) => {
    const data = await readFile(new URL(`../dist/assets/parts/${file}.glb`, import.meta.url));
    const {scene} = await new GLTFLoader().parseAsync(
      data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength),
      ''
    );
    tunePartModel(scene, true, variant);
    return scene;
  };
  for (const file of ['radiator', 'dishLarge']) {
    const fixed = materials(await tune(file, 'unpainted'));
    assert.ok(
      fixed.every(m => m.role !== 'body'),
      file
    );
    assert.ok(
      fixed.some(m => m.role === 'trim'),
      file + ' keeps a paintable frame'
    );
  }
  const lens = materials(await tune('floodlight', 'lamp')).find(m => /Optical/.test(m.name));
  assert.ok(lens.emissiveIntensity * Math.max(...lens.emissive.toArray()) > 4);
  // The same names in an ordinary model keep their recipes.
  const window_ = materials(await tune('capsule')).find(m => /Optical/.test(m.name));
  assert.equal(window_.emissiveIntensity * Math.max(...window_.emissive.toArray()), 0);
});
