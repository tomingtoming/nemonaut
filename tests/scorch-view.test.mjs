// The burnt centre follows from the scars and the clock alone: in small steps or great ones, and back again to what it was.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {preset} from '../dist/catalog.js';
import {Flight} from '../dist/core.js';
import '../dist/examples.js';
import {siteLamps} from '../dist/launchpad-scenery.js';
import {PLANET} from '../dist/planet.js';
import {sceneryContext, sceneryMaterial} from '../dist/scenery-materials.js';
import {recallScars, reachOf} from '../dist/scorch.js';
import {scorchUniforms} from '../dist/scorch-ground.js';
import {ScorchView} from '../dist/scorch-view.js';

const gram = {time: 1000, at: [0, PLANET.radius + 5, 0], energy: 299792458 ** 2 * 0.001};
/** A row of trees every 50 m out to 5 km, a tower at the pad, a shed 2 km and one 40 km off. */
function site() {
  const root = new T.Group(),
    wood = new T.InstancedMesh(new T.BoxGeometry(), new T.MeshBasicMaterial(), 100),
    context = sceneryContext('test', new T.Vector3(), 0),
    house = (x, high) => {
      const mesh = new T.Mesh(
        new T.BoxGeometry(20, high, 20).translate(0, high / 2, 0),
        sceneryMaterial(new T.MeshStandardMaterial({name: 'Ivory cladding'}), context)
      );
      mesh.position.set(x, Math.sqrt(PLANET.radius ** 2 - x * x), 0);
      mesh.castShadow = true;
      root.add(mesh);
      return mesh;
    };
  for (let i = 0; i < 100; i++) {
    const x = 50 * (i + 1);
    wood.setMatrixAt(
      i,
      new T.Matrix4().compose(
        new T.Vector3(x, Math.sqrt(PLANET.radius ** 2 - x * x), 0),
        new T.Quaternion(),
        new T.Vector3(8, 9, 8)
      )
    );
    wood.setColorAt(i, new T.Color(0.2, 0.6, 0.2));
  }
  root.add(wood);
  return {root, wood, tower: house(0, 40), shed: house(2000, 12), far: house(40000, 12)};
}
function run(tier, times, scars = [gram]) {
  const s = site(),
    ground = [],
    view = new ScorchView(s.root, tier, async () => {}, {burn: b => ground.push(b), ahead: () => []}),
    f = new Flight(preset('rocket'), 'land', times[0]);
  recallScars(
    f,
    scars.map(x => ({...x, time: Math.min(x.time, times[0])}))
  );
  for (const t of times) {
    f.universalTime = t;
    view.update(f, false);
  }
  return {...s, view, f, ground, matrices: [...s.wood.instanceMatrix.array], own: s};
}
const steps = (to, by) => Array.from({length: Math.floor((to - 1000) / by) + 1}, (_, i) => 1000 + i * by);

test('in fast time the woods come to lie as in slow, and as in a flight that is loaded later', () => {
  const slow = run('high', [...steps(1060, 1 / 30), 1060]),
    fast = run('high', [...steps(1060, 7), 1060]);
  for (const [i, v] of slow.matrices.entries()) assert.ok(Math.abs(v - fast.matrices[i]) < 0.03, `${i}`);
});
test('trees fall away from it when the wave is there, not before; far ones stand', () => {
  const upright = (m, i) => {
      const [x, y, z] = m.slice(i * 16 + 4, i * 16 + 7);
      return y / Math.hypot(x, y, z);
    },
    // (1.3 km off: broken, not cleared.)
    tree = 25,
    before = run('high', [1000, 1003]).matrices,
    after = run('high', [1000, 1003, 1010]).matrices;
  assert.ok(50 * (tree + 1) < reachOf(gram).breaks);
  assert.ok(upright(before, tree) > 0.999);
  assert.ok(upright(after, tree) < 0.3 && after[tree * 16 + 4] > 0);
  assert.ok(upright(after, 99) > 0.999);
});
for (const tier of ['high', 'low'])
  test(`on ${tier} the pad is gone, the hangar hurt, what is far off untouched, and all of it whole again after`, () => {
    const clean = site(),
      s = run(tier, [1000, 1001, 1020, 1040]);
    assert.equal(s.tower.visible, false);
    assert.equal(s.shed.visible, true);
    assert.ok(!s.far.material.customProgramCacheKey().endsWith(':ruin'));
    if (tier === 'high') assert.ok(s.shed.material.customProgramCacheKey().endsWith(':ruin'));
    assert.equal(siteLamps.pad, 0);
    assert.equal(scorchUniforms.scorchCount.value, 1);
    // Another flight, without a scar.
    s.view.update(new Flight(preset('rocket'), 'land', 1040), false);
    assert.deepEqual(s.ground, [true, false]);
    assert.equal(scorchUniforms.scorchCount.value, 0);
    assert.equal(siteLamps.pad, 1);
    for (const name of ['tower', 'shed', 'far']) {
      assert.equal(s[name].visible, true);
      assert.equal(s[name].castShadow, true);
      assert.equal(s[name].scale.y, 1);
      assert.ok(!s[name].material.customProgramCacheKey().endsWith(':ruin'));
    }
    assert.deepEqual([...s.wood.instanceMatrix.array], [...clean.wood.instanceMatrix.array]);
    assert.deepEqual([...s.wood.instanceColor.array], [...clean.wood.instanceColor.array]);
  });
test('without a scar nothing is looked up, made or changed', () => {
  const s = site(),
    view = new ScorchView(s.root, 'high', () => assert.fail('compiled'), {
      burn: () => assert.fail('burnt'),
      ahead: () => []
    });
  view.update(new Flight(preset('rocket'), 'land', 0), false);
  view.update(null, false);
});
