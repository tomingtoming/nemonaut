import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {
  fitShadow,
  resizeShadowMap,
  shadowBias,
  shadowRadius,
  applyShadowFit,
  partsRadius,
  installViewSpaceShadows,
  viewSpaceShadow
} from '../dist/flight-shadows.js';

const SUN = new T.Vector3(12, 24, 12).normalize();
const input = over => ({
  focus: new T.Vector3(3, 600002, 5),
  vesselRadius: 4,
  cameraDistance: 19,
  sunDirection: SUN,
  up: new T.Vector3(0, 1, 0),
  altitude: 2,
  groundCentre: new T.Vector3(0, 0, 0),
  groundOrientation: new T.Quaternion(),
  mapSize: 4096,
  ...over
});

test('the covered square follows the camera distance in steps and always holds the vessel', () => {
  assert.equal(shadowRadius(4, 19), 2 ** (Math.ceil(Math.log2(14.25) * 4) / 4));
  // Close-ups stop at 6 m, wide views at 40 m, and a big vessel wins over both.
  assert.equal(shadowRadius(1, 0.5), shadowRadius(1, 8));
  assert.equal(shadowRadius(1, 500), shadowRadius(1, 54));
  assert.ok(shadowRadius(60, 10) >= 60 * 1.15);
  // Zooming a little does not change the texel size.
  assert.equal(shadowRadius(4, 19), shadowRadius(4, 19.5));
  for (let d = 2; d < 200; d *= 1.07) assert.ok(shadowRadius(4, d) <= shadowRadius(4, d * 1.07));
});

test('the centre sits on a texel grid fixed to the ground and stays within a texel of the focus', () => {
  const fit = fitShadow(input()),
    texel = (2 * fit.radius) / 4096;
  assert.ok(fit.centre.distanceTo(input().focus) <= texel);
  // A focus moved by less than half a texel across the light keeps the same centre.
  const right = new T.Vector3(0, 1, 0).cross(SUN).normalize(),
    nudged = fitShadow(input({focus: fit.centre.clone().addScaledVector(right, texel * 0.4)}));
  assert.ok(nudged.centre.distanceTo(fit.centre) < 1e-6);
  // Moving along the light does not move the grid position across it.
  const along = fitShadow(input({focus: fit.centre.clone().addScaledVector(SUN, 3.3)}));
  assert.ok(along.centre.clone().sub(fit.centre).cross(SUN).length() < 1e-6);
});

test('the grid turns and travels with the ground', () => {
  // The same place on a ground that has turned and moved: the centre is the same ground point.
  const q = new T.Quaternion().setFromAxisAngle(new T.Vector3(1, 0, 0), 0.7),
    centre = new T.Vector3(1e7, -2e6, 3e5),
    still = fitShadow(input()),
    focus = input().focus.clone().applyQuaternion(q).add(centre),
    moved = fitShadow(
      input({focus, groundCentre: centre, groundOrientation: q, sunDirection: SUN.clone().applyQuaternion(q)})
    );
  const back = moved.centre.clone().sub(centre).applyQuaternion(q.clone().invert());
  assert.ok(back.distanceTo(still.centre) < 1e-3);
});

test('the depth range reaches scenery toward the sun and the ground the vessel shades', () => {
  const noon = fitShadow(input()),
    low = fitShadow(input({sunDirection: new T.Vector3(1, 0.1, 0).normalize()})),
    high = fitShadow(input({altitude: 500})),
    night = fitShadow(input({sunDirection: new T.Vector3(0, -1, 0)}));
  assert.ok(noon.back >= 150);
  assert.ok(noon.forward >= noon.radius * 2);
  assert.ok(low.forward > noon.forward, 'a low sun throws the shadow further');
  assert.ok(high.forward > 500 && high.forward <= 4000);
  assert.equal(night.forward, 2 * night.radius);
  // Biases follow the texel size and are never below the floor that hides acne on thin fins.
  for (const fit of [noon, low, high]) {
    assert.ok(fit.bias < 0 && -fit.bias * (fit.back + fit.forward) >= 0.03 - 1e-12);
    assert.ok(fit.normalBias >= 0.02);
  }
  const wide = fitShadow(input({cameraDistance: 60, mapSize: 1024}));
  assert.ok(wide.normalBias > noon.normalBias);
});

test('applying a fit aims the light along the real sun direction', () => {
  const sun = new T.DirectionalLight(),
    fit = fitShadow(input());
  applyShadowFit(sun, SUN, fit);
  assert.ok(sun.position.clone().sub(sun.target.position).normalize().distanceTo(SUN) < 1e-9);
  assert.equal(sun.shadow.camera.right, fit.radius);
  assert.equal(sun.shadow.camera.left, -fit.radius);
  assert.equal(sun.shadow.camera.far, fit.back + fit.forward);
  assert.equal(sun.shadow.bias, fit.bias);
});

test('the vessel radius covers every part with its size', () => {
  const sizes = {tank: [2, 4, 2], fin: [0.1, 1, 2]};
  const radius = partsRadius(
    [
      {p: [0, 0, 0], type: 'tank'},
      {p: [0, -6, 0], type: 'fin'},
      {p: [0, 3, 0], type: 'unknown'}
    ],
    type => sizes[type]
  );
  assert.ok(Math.abs(radius - (6 + Math.hypot(0.1, 1, 2) / 2)) < 1e-12);
  assert.equal(
    partsRadius([], () => undefined),
    0
  );
});

test('a light that opts in is looked up from view space; the shader chunk keeps the stock path for others', () => {
  installViewSpaceShadows();
  installViewSpaceShadows();
  const chunk = T.ShaderChunk.shadowmap_vertex;
  assert.equal(chunk.split('shadowRadius < 0.0').length, 2, 'patched exactly once');
  assert.match(chunk, /mvPosition\.xyz/);
  assert.match(chunk, /: shadowWorldPosition \)/);
  const light = new T.DirectionalLight(),
    camera = new T.PerspectiveCamera();
  // Far from the origin, as on the Moon.
  camera.position.set(1.2e7, 3e5, -4e6);
  camera.lookAt(1.2e7, 3e5, -4e6 - 10);
  camera.updateMatrixWorld();
  light.position.copy(camera.position).add(new T.Vector3(30, 60, 30));
  light.target.position.copy(camera.position).add(new T.Vector3(0, 0, -10));
  light.updateMatrixWorld();
  light.target.updateMatrixWorld();
  const world = light.shadow.matrix.clone();
  light.shadow.updateMatrices(light);
  world.copy(light.shadow.matrix);
  viewSpaceShadow(light, camera);
  assert.ok(light.shadow.radius < 0);
  light.shadow.updateMatrices(light);
  // A point 10 m in front of the camera lands on the same map position either way (in doubles).
  const viewPoint = new T.Vector3(1, -2, -10),
    worldPoint = viewPoint.clone().applyMatrix4(camera.matrixWorld),
    a = viewPoint.clone().applyMatrix4(light.shadow.matrix),
    b = worldPoint.clone().applyMatrix4(world);
  assert.ok(a.distanceTo(b) < 1e-6);
  // And the view-space matrix has no huge translation left to lose in 32-bit floats.
  assert.ok(Math.abs(light.shadow.matrix.elements[12]) < 10);
  assert.ok(Math.abs(world.elements[12]) > 1000);
});

test('a cached shadow is invalidated once when the adaptive map changes size, and its bias follows', () => {
  const light = new T.DirectionalLight(),
    {shadow} = light,
    map = new T.WebGLRenderTarget(1024, 1024);
  let disposed = 0;
  map.addEventListener('dispose', () => disposed++);
  shadow.mapSize.set(1024, 1024);
  shadow.map = map;
  shadow.autoUpdate = false;
  resizeShadowMap(light, 1024);
  assert.equal(shadow.map, map);
  assert.equal(disposed, 0);
  resizeShadowMap(light, 512);
  assert.equal(disposed, 1);
  assert.equal(shadow.map, null);
  assert.equal(shadow.needsUpdate, true);
  assert.deepEqual(shadow.mapSize.toArray(), [512, 512]);
  const {right, left, near, far} = shadow.camera;
  assert.equal(shadow.bias, shadowBias((right - left) / 512, far - near).bias);
  resizeShadowMap(light, 1024);
  assert.equal(shadow.bias, shadowBias((right - left) / 1024, far - near).bias);
});
