// A craft that is opened is made a step at a time on a stage of its own and then exchanged for the one that stands
// (craft-ahead.ts). It must be the craft a rebuild makes from nothing; and what was made quicker for it must give what the plain
// way gives.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {preset} from '../dist/catalog.js';
import {craftDress, detailStyle, dressing, fitted} from '../dist/craft-livery.js';
import '../dist/examples.js';
import {distanceField, letteringAspect} from '../dist/livery-atlas.js';
import {finish} from '../dist/livery-layout.js';
import {clustered} from '../dist/mesh-cluster.js';
import {settledShapes} from '../dist/shape-settle.js';
import {bodySkin} from '../dist/shape-skin.js';
import {directionAt} from '../dist/skin-body.js';
import {SkinField} from '../dist/skin-field.js';
import {Hull} from '../dist/skin-hull.js';

const again = v => JSON.parse(JSON.stringify(v)),
  round = (w, h = w) => ({w, h, n: 2});
test('what a craft wears is the same, found a step at a time or at once', () => {
  for (const id of ['sport-jet', 'booster-launcher', 'research-ship']) {
    const parts = settledShapes(again(preset(id))),
      ahead = finish(dressing(parts, 'Lark')),
      // (Other names for the parts: nothing of the first is at hand but by what they are.)
      other = again(parts).map(p => ({...p, id: 'x' + p.id, parent: p.parent && 'x' + p.parent})),
      once = craftDress(other, true, 'Lark');
    assert.deepEqual(again(ahead.livery), again(once.livery));
    assert.deepEqual(again(ahead.frame), again(once.frame));
    const style = detailStyle(ahead.livery),
      list = (all, dress) => all.map(p => fitted(all, dress, style).get(p.id) ?? null);
    assert.deepEqual(again(list(parts, ahead)), again(list(other, once)), id);
  }
});
test('shapes that were settled stay as they are when the rebuild settles them again', () => {
  for (const id of ['sport-jet', 'heavy-lifter', 'moon-expedition']) {
    const once = settledShapes(again(preset(id)));
    assert.equal(JSON.stringify(settledShapes(once)), JSON.stringify(once), id);
  }
});
test('heights of a skin over a plane are those a ray finds', () => {
  const mesh = new T.Mesh(new T.SphereGeometry(1, 24, 16), new T.MeshBasicMaterial({side: T.DoubleSide}));
  mesh.position.set(0.3, 0.4, -0.2);
  mesh.scale.set(1.2, 0.8, 1);
  mesh.updateMatrixWorld(true);
  for (const hand of [1, -1]) {
    const toField = new T.Matrix4().makeScale(hand, 1, 1),
      field = new SkinField([mesh], toField, new T.Box3().setFromArray([-2, -2, -2, 2, 2, 2])),
      ray = new T.Raycaster(),
      n = new T.Vector3();
    let met = 0;
    for (let x = -1.5; x <= 1.5; x += 0.17)
      for (let z = -1.5; z <= 1.5; z += 0.19) {
        ray.set(new T.Vector3(x * hand, -5, z), new T.Vector3(0, 1, 0));
        const [hit] = ray.intersectObject(mesh),
          y = field.over(x, z, -4, n);
        assert.equal(y === null, !hit, `${x} ${z}`);
        if (!hit) continue;
        met++;
        assert.ok(Math.abs(y - hit.point.y) < 1e-6);
        assert.ok(n.y < 0);
      }
    assert.ok(met > 50);
  }
});
test('a field of distances is what the nearest edge gives, on lines without ink too', () => {
  const w = 40,
    h = 24,
    ink = new Uint8ClampedArray(w * h);
  for (let y = 8; y < 15; y++) for (let x = 12; x < 27; x++) ink[y * w + x] = 255;
  const field = distanceField(ink, w, h),
    at = (x, y) => field[y * w + x];
  assert.ok(at(19, 11) > 128 && at(2, 2) < 128 && at(12, 11) >= 128 && at(11, 11) <= 128);
  // The same from side to side of what lies in the middle, and falling away from it.
  assert.equal(at(12, 11), at(26, 11));
  assert.equal(at(19, 7), at(19, 15));
  assert.ok(at(11, 11) > at(9, 11) && at(9, 11) > at(7, 11));
  assert.deepEqual([...distanceField(new Uint8ClampedArray(w * h), w, h)], new Array(w * h).fill(0));
});
test('a plainer mesh has one point to a cell and to a way it faces, and no triangle twice', () => {
  const g = clustered(new T.SphereGeometry(1, 40, 30), 0.25, ['position', 'normal'], true),
    seen = new Set();
  assert.ok(g.attributes.position.count < 700 && g.index.count > 300);
  for (let i = 0; i < g.index.count; i += 3) {
    const t = [0, 1, 2].map(k => g.index.getX(i + k)),
      from = t.indexOf(Math.min(...t)),
      key = [0, 1, 2].map(k => t[(from + k) % 3]).join();
    assert.equal(new Set(t).size, 3);
    assert.ok(!seen.has(key));
    seen.add(key);
  }
});
test('places round a section and beside a hull do not depend on what was asked before', () => {
  const shape = {kind: 'body', length: 4, front: round(1.2, 1), rear: round(1.6), use: 'tank'},
    skin = bodySkin(shape),
    first = directionAt(skin, 0.3, 0.7);
  directionAt(skin, -1, 1.1);
  directionAt(bodySkin({...shape, length: 5}), 0.3, 2);
  assert.equal(directionAt(skin, 0.3, 0.7), first);
  assert.equal(directionAt(skin, 0.3, -0.7), -first);
  // Of two bodies end to end the one a point is beside.
  const up = y => new T.Matrix4().makeTranslation(0, -y, 0),
    hull = new Hull([
      {shape: {...shape, front: round(1), rear: round(1)}, toBody: up(0)},
      {shape: {...shape, front: round(3), rear: round(3)}, toBody: up(4)}
    ]);
  assert.ok(Math.abs(hull.outside(new T.Vector3(1, 0, 0)) - 0.5) < 1e-9);
  assert.ok(Math.abs(hull.outside(new T.Vector3(1, 4, 0)) + 0.5) < 1e-9);
  assert.equal(letteringAspect('NK-97'), letteringAspect('NK-97'));
  assert.notEqual(letteringAspect('NK-97'), letteringAspect('NK-9'));
});
