import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {Box3, Vector3} from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {PARTS} from '../dist/catalog.js';
import {fineModelUrl, partModelUrl, twoLevelModels} from '../dist/hero-parts.js';

test('Blender exports preserve assembly dimensions, origins and finite mesh data', async () => {
  const files = Object.entries(PARTS).flatMap(([id, part]) =>
    // Both levels of detail of a hero part claim its dimensions.
    [...new Set([partModelUrl(part.model || id), fineModelUrl(part.model || id)])].map(file => [
      id,
      part,
      file
    ])
  );
  for (const [id, part, file] of files) {
    // Hidden test articles borrow another part's model and do not claim its dimensions.
    if (part.hidden) continue;
    const data = await readFile(new URL('../dist/' + file, import.meta.url));
    const gltf = await new GLTFLoader().parseAsync(
      data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength),
      ''
    );
    // What a leg or an arm rolls on is its size; the rest of it reaches up to the body.
    const bounds = new Box3(),
      wheels = gltf.scene.children.filter(o => /Wheel\d$/.test(o.name));
    // A saddle is bent to the skin it stands on; a shaft, a stock reaches into the hull.
    for (const o of wheels.length ? wheels : gltf.scene.children.filter(o => !/^(Saddle|Reach)/.test(o.name)))
      bounds.expandByObject(o);
    const size = bounds.getSize(new Vector3()),
      center = bounds.getCenter(new Vector3());
    // A tyre declared larger than its box (`leg.tyre`): by that much, and only upward, fore and aft.
    const tyre = part.leg?.tyre,
      more = tyre === undefined ? 0 : tyre - part.size[1] / 2,
      // A part drawn smaller than its box says so; larger only the one canopy named here.
      own = part.drawn?.size ?? part.size,
      claimed = [own[0], own[1] + 2 * more, own[2] + 2 * more];
    if (part.drawn && id !== 'cockpitFighter')
      assert.ok(
        own.every((v, axis) => v <= part.size[axis] + 1e-9),
        `${id}: drawn out of its box`
      );
    if (part.drawn) center.sub(new Vector3(...part.drawn.center));
    if (tyre !== undefined) {
      assert.ok(
        wheels.length > 0 && more > 0.01,
        `${id}: a declared tyre is a wheel's, and larger than the box`
      );
      for (const wheel of wheels) {
        const own = new Box3().setFromObject(wheel);
        assert.ok(
          Math.abs(own.max.y - own.min.y - 2 * tyre) < 0.002,
          `${id}: ${wheel.name} is as large as declared`
        );
        assert.ok(Math.abs(own.max.z - own.min.z - 2 * tyre) < 0.002, `${id}: ${wheel.name} is round`);
        assert.ok(
          Math.abs(own.min.y + part.size[1] / 2) < 0.002,
          `${id}: ${wheel.name} stands on the contact point`
        );
      }
    }
    for (let axis = 0; axis < 3; axis++)
      assert.ok(Math.abs(size.getComponent(axis) - claimed[axis]) < 0.002, `${id}: dimension ${axis}`);
    assert.ok(Math.abs(center.y - more) < 0.002 && Math.abs(center.z) < 0.002, `${id}: centered Y/Z`);
    assert.ok(Math.abs(center.x) < 0.002, `${id}: centered X`);
    let triangles = 0;
    gltf.scene.traverse(o => {
      if (!o.isMesh) return;
      assert.ok(o.geometry.getAttribute('normal'), `${id}: normals`);
      for (const name of ['position', 'normal'])
        for (const value of o.geometry.getAttribute(name).array)
          assert.ok(Number.isFinite(value), `${id}: finite ${name}`);
      triangles += (o.geometry.index?.count ?? o.geometry.getAttribute('position').count) / 3;
    });
    assert.ok(triangles > 0, `${id}: nonempty export`);
  }
});

test('of the jet’s nose only the canopy stands out of the box, by less than a hand’s breadth', async () => {
  const [, , deep] = PARTS.cockpitFighter.size;
  for (const file of [partModelUrl('cockpitFighter'), fineModelUrl('cockpitFighter')]) {
    const data = await readFile(new URL('../dist/' + file, import.meta.url)),
      {scene} = await new GLTFLoader().parseAsync(
        data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength),
        ''
      );
    scene.updateMatrixWorld(true);
    let out = 0;
    scene.traverse(o => {
      if (!o.isMesh) return;
      const at = o.geometry.getAttribute('position'),
        v = new Vector3();
      for (let i = 0; i < at.count; i++) {
        v.fromBufferAttribute(at, i).applyMatrix4(o.matrixWorld);
        if (v.z < deep / 2 + 0.003) continue;
        out++;
        assert.ok(
          v.z < deep / 2 + 0.1 && Math.abs(v.x) < 0.4 && v.y > -1.55 && v.y < 0.15,
          v.toArray().join()
        );
      }
    });
    assert.ok(out > 10);
  }
});
test('the lower level of a hero part keeps its moving nodes and is much lighter', async () => {
  const load = async file => {
    const data = await readFile(new URL('../dist/' + file, import.meta.url)),
      {scene} = await new GLTFLoader().parseAsync(
        data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength),
        ''
      ),
      names = new Set();
    let triangles = 0;
    scene.traverse(o => {
      if (o.name) names.add(o.name);
      if (o.isMesh) triangles += o.geometry.index.count / 3;
    });
    return {names, triangles};
  };
  for (const model of twoLevelModels()) {
    const high = await load(fineModelUrl(model)),
      low = await load(partModelUrl(model));
    assert.ok(low.triangles < 0.45 * high.triangles, `${model}: ${low.triangles} of ${high.triangles}`);
    for (const name of ['GimbalNozzle', 'EngineMount', 'Fan', 'PylonFairing'])
      assert.equal(low.names.has(name), high.names.has(name), `${model}: ${name}`);
  }
});
