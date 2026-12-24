import {ClearGlass} from '../dist/clear-glass.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {Mesh} from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {PARTS} from '../dist/catalog.js';
import {PartMaterial, tunePartModel} from '../dist/part-materials.js';
import {screwRotor} from '../dist/screw-spin.js';

async function tuned(file) {
  const data = await readFile(new URL(`../dist/assets/parts/${file}.glb`, import.meta.url));
  const {scene} = await new GLTFLoader().parseAsync(
    data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength),
    ''
  );
  tunePartModel(scene, true);
  return scene;
}
function meshes(model) {
  const found = [];
  model.traverse(o => o instanceof Mesh && found.push(o));
  return found;
}

test('every part model draws with shared part materials and baked detail coordinates', async () => {
  const materials = new Map();
  for (const file of new Set(Object.entries(PARTS).map(([id, part]) => part.model || id))) {
    for (const mesh of meshes(await tuned(file))) {
      // Glass one looks through has a material of its own, by name and nothing else.
      const glass = mesh.material instanceof ClearGlass;
      assert.equal(glass, /canopy|clear glass/i.test(mesh.material.name), `${file}: ${mesh.material.name}`);
      assert.ok(glass || mesh.material instanceof PartMaterial, `${file}: ${mesh.material.name}`);
      // One instance per name, whatever model it came from.
      const known = materials.get(mesh.material.name);
      if (known) assert.equal(mesh.material, known, `${file}: ${mesh.material.name}`);
      materials.set(mesh.material.name, mesh.material);
      for (const name of ['partPos', 'partNrm', 'partGrid', 'partCell'])
        assert.equal(
          mesh.geometry.getAttribute(name)?.count,
          mesh.geometry.getAttribute('position').count,
          `${file}: ${name}`
        );
      const {r, g, b} = mesh.material.color;
      assert.ok(Math.max(r, g, b) <= 0.8 + 1e-6, `${file}: ${mesh.material.name} is brighter than paint`);
    }
  }
  // A craft of hundreds of parts must not grow the material count: far fewer materials than models.
  assert.ok(materials.size < 50, `${materials.size} materials`);
});

test('a cloned part material keeps the detail shader and its settings', async () => {
  const [mesh] = meshes(await tuned('tank'));
  const copy = mesh.material.clone();
  assert.ok(copy instanceof PartMaterial);
  assert.notEqual(copy.detail, mesh.material.detail);
  assert.deepEqual(copy.detail.toArray(), mesh.material.detail.toArray());
  assert.equal(copy.customProgramCacheKey(), mesh.material.customProgramCacheKey());
  assert.equal(copy.name, mesh.material.name);
});

test('material names survive tuning for the code that finds meshes by them', async () => {
  for (const [id, part] of Object.entries(PARTS)) {
    if (!part.screwBlades || !part.screwPivot) continue;
    const rotor = screwRotor(await tuned(part.model || id), part.screwBlades, part.screwPivot);
    assert.ok(rotor, id);
  }
});

test('detail coordinates are in the model space, not each node’s own', async () => {
  // The wheels of a six-wheel leg are nodes of their own, one row behind the other: their baked positions must
  // spread over the whole leg.
  const zs = meshes(await tuned('gearBogie')).map(mesh => mesh.geometry.getAttribute('partPos').getZ(0));
  assert.ok(Math.max(...zs) - Math.min(...zs) > 1.5);
});
