import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import * as T from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {PARTS} from '../dist/catalog.js';
import {fineModelUrl, partModelUrl, twoLevelModels} from '../dist/hero-parts.js';
import {fitActuators, setGimbal} from '../dist/actuators.js';
import {prepareFlex} from '../dist/engine-flex.js';

async function load(file) {
  const data = await readFile(new URL('../dist/' + file, import.meta.url)),
    {scene} = await new GLTFLoader().parseAsync(
      data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength),
      ''
    );
  return scene;
}
const engines = twoLevelModels().filter(type => PARTS[type]?.gimbalPivot);

for (const type of engines)
  test(`${type}: what is tied to the base plate stays there when the engine swings`, async () => {
    for (const file of [partModelUrl(type), fineModelUrl(type)]) {
      const model = await load(file),
        nozzle = model.getObjectByName('GimbalNozzle'),
        pivot = new T.Group();
      prepareFlex(model);
      const group = new T.Group();
      model.add(group);
      // As part-visuals.ts hangs it.
      const swinging = nozzle.parent ? nozzle : model.getObjectByName('GimbalNozzle');
      pivot.position.fromArray(PARTS[type].gimbalPivot);
      group.add(pivot);
      const holder = new T.Group();
      holder.add(swinging);
      holder.position.sub(pivot.position);
      pivot.add(holder);
      fitActuators(pivot, model);
      setGimbal(pivot, 0.105, 0.08);
      model.updateMatrixWorld(true);
      let fixed = 0,
        stiff = 0;
      const rest = new T.Vector3(),
        now = new T.Vector3(),
        swung = new T.Vector3();
      pivot.traverse(mesh => {
        if (!(mesh instanceof T.SkinnedMesh)) return;
        mesh.skeleton.update();
        const at = mesh.geometry.getAttribute('position'),
          share = mesh.geometry.getAttribute('skinWeight'),
          bones = [0, 16].map(i => new T.Matrix4().fromArray(mesh.skeleton.boneMatrices, i));
        for (let i = 0; i < at.count; i += 7) {
          rest.fromBufferAttribute(at, i);
          now.set(0, 0, 0);
          const engine = share.getX(i),
            plate = share.getY(i);
          assert.ok(Math.abs(engine + plate - 1) < 0.01);
          now.addScaledVector(rest.clone().applyMatrix4(bones[0]), plate);
          now.addScaledVector(rest.clone().applyMatrix4(bones[1]), engine);
          now.applyMatrix4(mesh.matrixWorld);
          swung.copy(rest).applyMatrix4(mesh.matrixWorld);
          if (engine === 0) {
            fixed++;
            assert.ok(now.distanceTo(rest) < 1e-5, `${file}: moved ${now.distanceTo(rest)}`);
          } else if (engine === 1) {
            stiff++;
            assert.ok(now.distanceTo(swung) < 1e-5);
          }
        }
      });
      assert.ok(fixed > 1 && stiff > 100, `${file}: ${fixed} fixed, ${stiff} stiff`);
    }
  });
