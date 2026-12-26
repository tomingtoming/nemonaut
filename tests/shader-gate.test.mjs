// The gate before a picture whose shaders are not there yet, and the programs that outlive their materials.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {
  LitAs,
  awaitShaders,
  drawWhenReady,
  keepPrograms,
  pictureDrawn,
  shadersPending,
  warmJob
} from '../dist/shader-gate.js';

const camera = new T.PerspectiveCamera(50, 1, 0.1, 100),
  renderer = {info: {programs: []}};
camera.position.z = 10;
function box(at, material = new T.MeshBasicMaterial()) {
  const mesh = new T.Mesh(new T.BoxGeometry(), material);
  mesh.position.copy(at);
  return mesh;
}
test('a new picture waits for its shaders: those of what is drawn, begun together', async () => {
  const scene = new T.Scene(),
    seen = box(new T.Vector3()),
    beside = box(new T.Vector3(500, 0, 0)),
    hidden = box(new T.Vector3()),
    pooled = box(new T.Vector3());
  hidden.visible = false;
  pooled.layers.set(5);
  scene.add(seen, beside, hidden, pooled);
  let drawn = 0;
  const asked = [],
    waits = [],
    ready = () => waits.forEach(go => go()),
    pipeline = {
      passesAhead: () => Promise.resolve(),
      compileAsync: root => {
        root.traverse(o => o instanceof T.Mesh && asked.push(o));
        return new Promise(resolve => waits.push(resolve));
      },
      render: () => drawn++
    };
  drawWhenReady(pipeline, renderer, scene, camera, 0);
  assert.equal(drawn, 1);
  awaitShaders();
  let arrived = false;
  void pictureDrawn().then(() => (arrived = true));
  drawWhenReady(pipeline, renderer, scene, camera, 16);
  // (What lies beside the picture too: the craft mirrors it.)
  assert.deepEqual(asked, [seen, beside]);
  assert.ok(shadersPending() && drawn === 1);
  ready();
  await new Promise(resolve => setTimeout(resolve));
  assert.ok(!shadersPending() && !arrived);
  drawWhenReady(pipeline, renderer, scene, camera, 32);
  await new Promise(resolve => setTimeout(resolve));
  assert.ok(drawn === 2 && arrived);
});
test('every program gets one user more, once', () => {
  const programs = [
    {id: 901, usedTimes: 1},
    {id: 902, usedTimes: 3}
  ];
  for (let i = 0; i < 3; i++) keepPrograms({info: {programs}});
  programs.push({id: 903, usedTimes: 1});
  keepPrograms({info: {programs}});
  assert.deepEqual(
    programs.map(p => p.usedTimes),
    [2, 4, 2]
  );
});
test('programs made ahead: one material a turn, in the light they will stand in, once the world is there', () => {
  const shared = new T.MeshBasicMaterial(),
    root = new T.Group(),
    lamp = new T.PointLight(),
    lit = new LitAs([lamp], new T.FogExp2('#fff', 1), null),
    made = [];
  root.add(box(new T.Vector3(), shared), box(new T.Vector3(), shared), box(new T.Vector3()));
  let there = false;
  const job = warmJob(
    {
      compileAsync: (one, _camera, scene) => {
        const lights = [];
        scene.traverseVisible(o => lights.push(o));
        assert.deepEqual(lights, [lamp]);
        one.traverse(o => made.push(o.material));
        return Promise.resolve();
      }
    },
    renderer,
    camera,
    () => (there ? {objects: [root], scene: lit} : null)
  );
  assert.equal(job(), 'wait');
  there = true;
  let turns = 0;
  for (let next = job(); next !== 'done'; next = job()) {
    assert.equal(typeof next.begin, 'function');
    next.begin();
    turns++;
    assert.equal(made.length, turns);
  }
  assert.equal(new Set(made).size, 2);
  assert.equal(turns, 2);
});
