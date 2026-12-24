import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {Box3, Vector3} from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {PARTS} from '../dist/catalog.js';
import {screwRotor} from '../dist/screw-spin.js';

async function model(id, part) {
  const data = await readFile(new URL(`../dist/assets/parts/${part.model || id}.glb`, import.meta.url));
  return (
    await new GLTFLoader().parseAsync(
      data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength),
      ''
    )
  ).scene;
}
function hasGeometry(object) {
  return object && !new Box3().setFromObject(object).isEmpty();
}

// Enumerate capabilities, so new parts automatically join the asset contract.
for (const [id, part] of Object.entries(PARTS)) {
  if (part.gimbal) {
    test(`${id}: gimbal has a visible articulated nozzle`, async () => {
      const scene = await model(id, part);
      const nozzle = scene.getObjectByName('GimbalNozzle');
      assert.ok(hasGeometry(nozzle), `${id}: missing or empty GimbalNozzle`);
    });
  }
  if (part.thrustMedium === 'water' && part.thrust) {
    test(`${id}: actual screw export yields a rotor with the catalog radius`, async () => {
      const scene = await model(id, part);
      // A screw modelled with its blades as a node of their own: about the shaft, inside the box (a shroud
      // may be wider).
      const own = scene.getObjectByName('ScrewBlades');
      if (own) {
        const box = new Box3().setFromObject(own);
        const centre = box.getCenter(new Vector3()).sub(own.position);
        assert.ok(Math.hypot(own.position.x, own.position.z) < 1e-6, 'the rotor stands on the spin axis');
        assert.ok(Math.hypot(centre.x, centre.z) < 0.08, 'the blades lie round the shaft');
        const width = Math.max(box.max.x - box.min.x, box.max.z - box.min.z);
        assert.ok(width > part.size[0] * 0.75 && width <= part.size[0] + 0.002, `${id}: blades ${width}`);
        return;
      }
      let shaftMesh;
      scene.traverse(node => {
        if (node.isMesh && node.material.name.startsWith('Machined titanium')) shaftMesh = node;
      });
      const center = new Box3().setFromObject(shaftMesh).getCenter(new Vector3());
      const rotor = screwRotor(scene, part.screwBlades, part.screwPivot);
      const stationary = new Vector3(center.x, center.y, center.z);
      const local = rotor.worldToLocal(stationary.clone());
      rotor.rotation.y = Math.PI / 2;
      assert.ok(rotor.localToWorld(local).distanceTo(stationary) < 1e-6, 'shaft stays on the spin axis');
      rotor.rotation.y = 0;
      assert.ok(hasGeometry(rotor), `${id}: rotor extraction failed`);
      const size = new Box3().setFromObject(rotor).getSize(new Vector3());
      assert.ok(Math.abs(Math.max(size.x, size.z) - Math.max(part.size[0], part.size[2])) < 0.002);
    });
  }
  if (part.wheel) {
    test(`${id}: wheel rolling plane matches its catalog radius`, async () => {
      const scene = await model(id, part);
      // A leg or an arm has its wheels as nodes of their own: each rolls about its own axle.
      const wheels = scene.children.filter(o => /Wheel\d$/.test(o.name));
      for (const wheel of wheels.length ? wheels : [scene]) {
        const size = new Box3().setFromObject(wheel).getSize(new Vector3());
        // (A tyre may be drawn larger than the box that touches the ground.)
        assert.ok(Math.abs(size.y - (part.leg?.tyre ? 2 * part.leg.tyre : part.size[1])) < 0.002);
        assert.ok(Math.abs(size.z - size.y) < 0.002, 'wheel rolls around local X');
      }
    });
  }
}
