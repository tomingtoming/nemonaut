// The foot of a stage round its engines: which engines stand on a skirt's plate, and that blanket, boots and ring main
// are laid out inside the skirt, whatever its section.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import * as T from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import '../dist/examples.js';
import {part, preset, spec} from '../dist/catalog.js';
import {facePlace, feedsStraight} from '../dist/intake-faces.js';
import {edgeOf, enginesOn, layEngineBay, plateOf} from '../dist/engine-bays.js';

const data = await readFile(new URL('../dist/assets/parts/engine-bay.glb', import.meta.url)),
  {scene} = await new GLTFLoader().parseAsync(
    data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength),
    ''
  ),
  names = ['Blanket', 'Boot', 'Feed', 'FeedLine'];

test('the model has every piece the layout asks for', () => {
  for (const name of names) assert.ok(scene.getObjectByName(name), name);
});
for (const [kind, count, clustered] of [
  ['crew-launcher', 5, true],
  ['moon-expedition', 1, false],
  ['moon-lander', 1, false],
  ['first-rocket', 1, false]
])
  test(`${kind}: ${count} engine(s) on the plate, a boot for each, all of it inside the skirt`, () => {
    const parts = preset(kind),
      skirts = parts.filter(p => p.shape?.kind === 'shell' && p.shape.form === 'skirt'),
      skirt = skirts[skirts.length - 1],
      engines = enginesOn(skirt, skirt.shape, parts),
      {section, y} = plateOf(skirt.shape);
    assert.equal(engines.length, count);
    assert.ok(Math.abs(y) < spec(skirt).size[1] / 2);
    const bay = layEngineBay(scene, section, engines);
    bay.updateMatrixWorld(true);
    const seen = name => bay.children.filter(o => o.name.startsWith(name));
    assert.equal(seen('Boot').length, count);
    assert.equal(bay.children.filter(o => o.name === 'Feed').length, clustered ? 1 : 0);
    assert.equal(seen('FeedLine').length, clustered ? count - 1 : 0);
    const v = new T.Vector3();
    bay.traverse(m => {
      if (!(m instanceof T.Mesh)) return;
      const at = m.geometry.getAttribute('position');
      for (let i = 0; i < at.count; i++) {
        v.fromBufferAttribute(at, i).applyMatrix4(m.matrixWorld);
        const r = Math.hypot(v.x, v.z);
        if (r > 0.01)
          assert.ok(r < edgeOf(section, v.x / r, v.z / r) + 0.002, `${m.parent.name} ${v.toArray()}`);
      }
    });
  });
test('the edge of a section: a circle, and a square with round corners', () => {
  assert.ok(Math.abs(edgeOf({w: 2, h: 2, n: 2}, Math.SQRT1_2, Math.SQRT1_2) - 1) < 1e-9);
  assert.ok(edgeOf({w: 2, h: 2, n: 4}, Math.SQRT1_2, Math.SQRT1_2) > 1.15);
  assert.equal(edgeOf({w: 2, h: 3, n: 3}, 0, 1), 1.5);
});
test('a compressor stands in every duct, inside its walls and behind its lip', () => {
  const ducts = preset('sport-jet').filter(p => p.shape?.intake);
  assert.equal(ducts.length, 2);
  for (const {shape} of ducts) {
    const {middle, radius, section} = facePlace(shape);
    assert.ok(radius > 0.12 && 2 * radius < Math.min(section.w, section.h));
    assert.ok(section.w < shape.front.w && middle.y < shape.length / 2 - 0.4 && middle.y > 0);
  }
});
test('a compressor shows where the engine stands behind the duct, not where the duct leads round a bend', () => {
  const jet = preset('sport-jet');
  for (const p of jet.filter(p => p.shape?.intake)) assert.equal(feedsStraight(p, jet), false);
  const duct = {...jet.find(p => p.shape?.intake), id: 'duct', parent: null},
    engine = {
      ...part('jetAfterburner'),
      parent: 'duct',
      attachment: {mode: 'node', parentNode: 1, ownNode: 0}
    };
  assert.equal(feedsStraight(duct, [duct, engine]), true);
});
