import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {
  installViewSpaceShadows,
  nearShadow,
  restingShadow,
  shadowBias,
  viewSpaceShadow,
  withFaceShadows
} from '../dist/flight-shadows.js';
installViewSpaceShadows('soft');
/** A craft at `at`, looked at from `distance` metres, lit by a sun whose map covers 20 m. */
function scene(at, distance) {
  const light = new T.DirectionalLight(),
    camera = new T.PerspectiveCamera(40, 1.6, 0.05, 1e7);
  light.shadow.mapSize.set(2048, 2048);
  Object.assign(light.shadow.camera, {left: -20, right: 20, top: 20, bottom: -20, near: 0.5, far: 200});
  light.shadow.camera.updateProjectionMatrix();
  light.target.position.copy(at);
  light.position.copy(at).add(new T.Vector3(30, 60, 30));
  light.updateMatrixWorld();
  light.target.updateMatrixWorld();
  camera.position.copy(at).add(new T.Vector3(0.6, 0.3, 0.7).setLength(distance));
  camera.lookAt(at);
  camera.updateMatrixWorld();
  viewSpaceShadow(light, camera);
  return {light, camera};
}
/** What the renderer does with the light before the scene is drawn: the cameras of its squares. */
const draw = light =>
  Array.from({length: light.shadow.getViewportCount()}, (_, i) => {
    light.shadow.updateMatrices(light, i);
    return {camera: light.shadow.camera, viewport: light.shadow.getViewport(i).toArray()};
  });
/** Where a world point falls in the wide map and, by the matrix' bottom row, in the near one. */
function lookUp(light, camera, world) {
  const e = light.shadow.matrix.elements,
    wide = world.clone().applyMatrix4(camera.matrixWorldInverse),
    row = [e[3], e[7], e[11]];
  const plain = light.shadow.matrix.clone();
  plain.elements[3] = plain.elements[7] = plain.elements[11] = 0;
  wide.applyMatrix4(plain);
  return {wide, near: new T.Vector2(wide.x * row[0] + row[1], wide.y * row[0] + row[2]), scale: row[0]};
}
test('Close up the light gets a second, finer map; from afar one is enough', () => {
  const at = new T.Vector3(1.2e7, -3e5, 4e5),
    {light, camera} = scene(at, 2);
  nearShadow(light, camera, 2, at);
  const [near, wide] = draw(light);
  assert.deepEqual(near.viewport, [0, 0, 1, 1]);
  assert.deepEqual(wide.viewport, [1, 0, 1, 1]);
  assert.equal(light.shadow.getFrameExtents().x, 2);
  assert.equal(wide.camera.right, 20);
  assert.ok(near.camera !== wide.camera && near.camera.right - near.camera.left < 4);
  // Both hold the same depths.
  assert.deepEqual([near.camera.near, near.camera.far], [wide.camera.near, wide.camera.far]);
  nearShadow(light, camera, 60, at);
  assert.equal(light.shadow.getViewportCount(), 1);
  assert.equal(light.shadow.getFrameExtents().x, 1);
  assert.deepEqual(draw(light)[0].viewport, [0, 0, 1, 1]);
  assert.equal(lookUp(light, camera, at).scale, 0);
});
test('The matrix leads to the same place that the near map was drawn at', () => {
  const at = new T.Vector3(1.2e7, -3e5, 4e5),
    {light, camera} = scene(at, 2);
  nearShadow(light, camera, 2, at);
  const [near] = draw(light);
  for (const d of [
    [0, 0, 0],
    [0.4, 0.2, -0.3],
    [-0.5, 0.6, 0.1]
  ]) {
    const world = at.clone().add(new T.Vector3(...d)),
      found = lookUp(light, camera, world).near,
      drawn = world
        .clone()
        .applyMatrix4(near.camera.matrixWorldInverse)
        .applyMatrix4(near.camera.projectionMatrix);
    assert.ok(Math.abs(found.x - (drawn.x + 1) / 2) < 1e-6 && Math.abs(found.y - (drawn.y + 1) / 2) < 1e-6);
  }
});
test('The near map’s texels stay on the craft while the camera moves', () => {
  const at = new T.Vector3(500, 20, -300),
    {light, camera} = scene(at, 2),
    phase = () => {
      nearShadow(light, camera, camera.position.distanceTo(at), at);
      draw(light);
      const {near} = lookUp(light, camera, at);
      return [near.x, near.y].map(v => (v * 2048) % 1).map(v => Math.min(v, 1 - v));
    };
  for (let i = 0; i < 40; i++) {
    camera.position.x += 0.0131;
    camera.rotation.y += 0.0017;
    camera.updateMatrixWorld();
    for (const off of phase()) assert.ok(off < 1e-3, `${off} of a texel`);
  }
});
test('Drawing for another eye turns the matrix and puts it back', () => {
  const at = new T.Vector3(500, 20, -300),
    {light, camera} = scene(at, 2),
    eye = new T.PerspectiveCamera();
  nearShadow(light, camera, 2, at);
  draw(light);
  const before = light.shadow.matrix.clone(),
    here = lookUp(light, camera, at).wide;
  eye.position.copy(camera.position);
  eye.lookAt(0, 1e4, 0);
  eye.updateMatrixWorld();
  withFaceShadows(light, eye, () => {
    const there = lookUp(light, eye, at);
    assert.ok(there.wide.distanceTo(here) < 1e-5);
    assert.equal(there.scale, 0);
  });
  assert.ok(light.shadow.matrix.equals(before));
});
test('Our own filter needs a tenth of the slack', () => {
  const {bias, normalBias} = shadowBias(0.001, 100);
  assert.ok(-bias * 100 <= 0.0031 && normalBias === 0);
});
test('In the workshop the map is drawn again only when something moved, and follows the camera without it', () => {
  const at = new T.Vector3(0, 3, 0),
    {light, camera} = scene(at, 2),
    craft = new T.Group(),
    part = new T.Mesh(new T.BoxGeometry(), new T.MeshBasicMaterial());
  part.castShadow = true;
  craft.add(part);
  craft.updateMatrixWorld(true);
  const frame = () => {
    nearShadow(light, camera, 2, at, true);
    light.shadow.needsUpdate = false;
    restingShadow(light, camera, craft);
    const drawn = light.shadow.needsUpdate;
    if (drawn) draw(light);
    // (what the renderer leaves behind)
    light.shadow.map ??= new T.WebGLRenderTarget(1, 1);
    return drawn;
  };
  assert.equal(frame(), true);
  assert.equal(frame(), false);
  // The camera turns a little: the old map, a matrix for the new view.
  camera.rotation.y += 0.05;
  camera.updateMatrixWorld();
  const world = at.clone().add(new T.Vector3(0.2, 0.1, 0));
  const before = world.clone().project(light.shadow.camera);
  assert.equal(frame(), false);
  const {wide} = lookUp(light, camera, world);
  assert.ok(Math.abs(wide.x - (before.x + 1) / 2) < 1e-6 && Math.abs(wide.y - (before.y + 1) / 2) < 1e-6);
  part.position.x = 0.01;
  craft.updateMatrixWorld(true);
  assert.equal(frame(), true);
  assert.equal(frame(), false);
});
