import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {
  createEnginePlume,
  enginePlumeKind,
  goesOutIn,
  plumeExpansion,
  plumeBurnout,
  plumePower,
  releasePlume,
  setPlumeAmbient,
  updateEnginePlume
} from '../dist/engine-plume.js';
import {PARTS} from '../dist/catalog.js';
import {markWreckVisual, disposeWreckVisual} from '../dist/failure-visuals.js';
test('Plume stays anchored to the nozzle exit when length changes and gimbal rotates', () => {
  const d = PARTS.engine,
    pivot = new T.Group();
  pivot.position.fromArray(d.gimbalPivot);
  const plume = createEnginePlume(d, true);
  pivot.add(plume);
  for (const angle of [0, 0.1])
    for (const length of [0.5, 1.5]) {
      pivot.rotation.x = angle;
      plume.scale.y = length;
      pivot.updateMatrixWorld(true);
      const expected = new T.Vector3(0, -d.size[1] / 2 - d.gimbalPivot[1], 0).applyMatrix4(pivot.matrixWorld),
        actual = plume.localToWorld(new T.Vector3());
      assert.ok(actual.distanceTo(expected) < 1e-9);
      plume.geometry.computeBoundingBox();
      assert.ok(Math.abs(plume.geometry.boundingBox.max.y) < 1e-6);
      assert.ok(plume.geometry.boundingBox.min.y < 0);
    }
  assert.equal(plume.material.depthTest, true);
  assert.equal(plume.material.depthWrite, false);
  // HDR emitter: tone-mapped by the material on the direct path, by the composite on the HDR path.
  assert.equal(plume.material.toneMapped, true);
  // Its light is added, and the alpha that marks bare sky is left alone.
  assert.equal(plume.material.blendDst, T.OneFactor);
  assert.equal(plume.material.blendSrcAlpha, T.ZeroFactor);
  assert.equal(plume.material.blendDstAlpha, T.OneFactor);
  releasePlume(plume);
});

test('Delivered thrust drives plume length and brightness; fuel exhaustion or damage hides it', () => {
  const plume = createEnginePlume(PARTS.engine),
    nominal = PARTS.engine.thrust;
  setPlumeAmbient(1, 101325);
  updateEnginePlume(plume, nominal, false);
  setPlumeAmbient(2, 101325);
  updateEnginePlume(plume, nominal, false);
  const full = plume.scale.y;
  assert.equal(plume.material.uniforms.uPower.value, 1);
  updateEnginePlume(plume, nominal * 0.1, false);
  assert.equal(plume.visible, true);
  assert.ok(plume.scale.y < full);
  assert.ok(Math.abs(plume.material.uniforms.uPower.value - 0.1) < 1e-9);
  updateEnginePlume(plume, 0, false);
  setPlumeAmbient(3, 101325);
  updateEnginePlume(plume, 0, false);
  assert.equal(plume.visible, false);
  updateEnginePlume(plume, nominal, true);
  assert.equal(plume.visible, false);
  updateEnginePlume(plume, nominal, false);
  assert.equal(plume.visible, true);
  setPlumeAmbient(4, 101325);
  updateEnginePlume(plume, nominal, false);
  assert.equal(plume.scale.y, full);
  releasePlume(plume);
});

test('Plumes share one geometry, keep their own power, and a released material is used again', () => {
  const a = createEnginePlume(PARTS.engine),
    b = createEnginePlume(PARTS.engine);
  assert.equal(a.geometry, b.geometry);
  assert.notEqual(a.material, b.material);
  updateEnginePlume(a, PARTS.engine.thrust, false);
  updateEnginePlume(b, PARTS.engine.thrust * 0.5, false);
  assert.notEqual(a.material.uniforms.uPower.value, b.material.uniforms.uPower.value);
  // The clock and the ambient pressure are one uniform for all plumes.
  assert.equal(a.material.uniforms.uVacuum, b.material.uniforms.uVacuum);
  const material = a.material;
  releasePlume(a);
  releasePlume(b);
  const c = createEnginePlume({...PARTS.engine, thrustMedium: 'air'});
  assert.ok(c.material === material || c.material === b.material);
  // A reused material takes the look of its new engine: a jet's core is blue, a rocket's warm.
  assert.ok(c.material.uniforms.uCore.value.z > c.material.uniforms.uCore.value.x);
  releasePlume(c);
});

test('Exhaust look follows the engine and the plume widens as the ambient pressure falls', () => {
  assert.equal(enginePlumeKind(PARTS.engineSeaMedium), 'kerosene');
  assert.equal(enginePlumeKind(PARTS.engineVacMedium), 'hydrogen');
  assert.equal(enginePlumeKind(PARTS.jet), 'jet');
  assert.equal(plumeExpansion(101325), 0);
  assert.equal(plumeExpansion(0), 1);
  assert.ok(plumeExpansion(20000) > plumeExpansion(60000));
});

test('A wreck tint leaves plume materials alone, so they keep the uniforms all plumes share', () => {
  const part = new T.Group(),
    hull = new T.Mesh(new T.BoxGeometry(), new T.MeshStandardMaterial()),
    plume = createEnginePlume(PARTS.engine),
    material = plume.material,
    original = hull.material;
  part.add(hull, plume);
  markWreckVisual(part, {failureDynamics: {}});
  assert.notEqual(hull.material, original);
  assert.equal(plume.material, material);
  const fresh = createEnginePlume(PARTS.engine);
  assert.equal(plume.material.uniforms.uVacuum, fresh.material.uniforms.uVacuum);
  disposeWreckVisual(part);
  releasePlume(plume);
  releasePlume(fresh);
  hull.geometry.dispose();
  original.dispose();
});

test('A flame comes and goes over some pictures, sooner on a small engine, and never in one step', () => {
  assert.ok(Math.abs(goesOutIn(5e3) - 0.2) < 1e-9 && goesOutIn(1) === goesOutIn(5e3));
  assert.ok(goesOutIn(6e4) > 0.2 && goesOutIn(6e4) < goesOutIn(3e5));
  assert.ok(Math.abs(goesOutIn(1e8) - 0.4) < 1e-9);
  for (const id of ['engine', 'srbMedium']) {
    const plume = createEnginePlume(PARTS[id]),
      {thrust} = PARTS[id];
    let now = 20,
      last = 0,
      gone = 0;
    // Lit, out, and lit again before the flame has quite gone. (A solid motor sputters as it dies.)
    for (let i = 0; i < 260; i++) {
      setPlumeAmbient((now += 1 / 60), 0);
      const burns = (i >= 10 && i < 60) || (i >= 64 && i < 120);
      updateEnginePlume(plume, burns ? thrust : 0, false);
      const power = plume.visible ? plumePower(plume) : 0;
      assert.ok(Math.abs(power - last) < 0.3, `${id} leaps from ${last} to ${power} in picture ${i}`);
      if (i >= 120 && !gone && power === 0) gone = (i - 120) / 60;
      if (i === 59 || i === 119) assert.equal(power, 1);
      last = power;
    }
    assert.ok(id === 'engine' ? gone > 0.15 && gone < 0.42 : gone > 0.8 && gone <= 1.02, `${id}: ${gone} s`);
    releasePlume(plume);
  }
});

test('A solid motor sputters out over a second and then counts the time since', () => {
  const solid = createEnginePlume(PARTS.srbMedium),
    liquid = createEnginePlume(PARTS.engine),
    thrust = PARTS.srbMedium.thrust;
  assert.equal(enginePlumeKind(PARTS.srbMedium), 'solid');
  // Wider and shorter than a liquid engine's plume for the same nozzle.
  assert.ok(solid.scale.x / PARTS.srbMedium.size[0] > liquid.scale.x / PARTS.engine.size[0]);
  setPlumeAmbient(10, 101325);
  // Never lit: nothing to tail off.
  updateEnginePlume(solid, 0, false);
  assert.equal(solid.visible, false);
  assert.equal(plumeBurnout(solid), null);
  updateEnginePlume(solid, thrust, false);
  updateEnginePlume(liquid, PARTS.engine.thrust, false);
  assert.equal(plumeBurnout(solid), null);
  updateEnginePlume(solid, 0, false);
  updateEnginePlume(liquid, 0, false);
  assert.equal(plumeBurnout(liquid), null);
  assert.equal(plumeBurnout(solid), 0);
  setPlumeAmbient(10.3, 101325);
  updateEnginePlume(solid, 0, false);
  assert.ok(solid.material.uniforms.uPower.value < 0.6);
  assert.ok(Math.abs(plumeBurnout(solid) - 0.3) < 1e-9);
  setPlumeAmbient(11.2, 101325);
  updateEnginePlume(solid, 0, false);
  assert.equal(solid.visible, false);
  assert.ok(Math.abs(plumeBurnout(solid) - 1.2) < 1e-9);
  // A paused clock holds the tail where it is; a wreck shows no flame.
  setPlumeAmbient(10.3, 101325);
  updateEnginePlume(solid, 0, true);
  assert.equal(solid.visible, false);
  releasePlume(solid);
  releasePlume(liquid);
});
