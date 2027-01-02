// What the sample craft cost to draw at each tier, with the real models, seen whole and from near by: triangles with
// the shadow passes, and draw calls. tools/craft-cost.mjs measures the same in a browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import * as T from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {assets, fineModel} from '../dist/asset-loader.js';
import {PARTS, preset} from '../dist/catalog.js';
import {setGimbal} from '../dist/actuators.js';
import {drawInPools, poolCost, syncPools} from '../dist/craft-batch.js';
import {SHADOW_PASSES, TRIANGLES, updateDetail} from '../dist/detail-levels.js';
import {drawnLevels} from '../dist/drawn-levels.js';
import {enclosedParts} from '../dist/enclosed.js';
import {prepareFlex, swingFlex} from '../dist/engine-flex.js';
import {examples} from '../dist/examples.js';
import {hasTwoLevels, partModelUrl} from '../dist/hero-parts.js';
import {tunePartModel} from '../dist/part-materials.js';
import {makePartVisual} from '../dist/part-visuals.js';
import {renderQuality} from '../dist/render-quality.js';
import {assumeQuality} from '../dist/scene.js';

const SAMPLES = [
    'sport-jet',
    'regional-twin',
    'crew-launcher',
    'first-rocket',
    'heavy-lifter',
    'moon-expedition',
    'moon-lander',
    'scout-rover'
  ].filter(k => k in examples),
  CALLS = 60,
  // Four turbofans and four bogies near by: lighter models of them for the lighter tiers would do.
  MORE = {
    'moon-lander, low, near': 70000,
    'heavy-lifter, medium, near': 140000
  };
// The page's paths, read from the built site: the detailed models are fetched by the parts themselves.
T.DefaultLoadingManager.setURLModifier(url => new URL(url, 'http://site/').href);
globalThis.fetch = async request => {
  const {pathname} = new URL(request.url ?? request);
  return new Response(await readFile(new URL('../dist' + pathname, import.meta.url)));
};
globalThis.ProgressEvent ??= class extends Event {};
/** The light model of a part, as the game keeps it (asset-loader.ts). */
async function load(type) {
  if (assets.has(type)) return;
  const model = PARTS[type]?.model || type,
    data = await readFile(
      new URL(
        '../dist/' + (type === 'flight-deck' ? 'assets/parts/flight-deck.lod1.glb' : partModelUrl(model)),
        import.meta.url
      )
    ),
    {scene} = await new GLTFLoader().parseAsync(
      data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength),
      ''
    );
  tunePartModel(scene, false);
  if (hasTwoLevels(model))
    for (const node of [...scene.children]) {
      const group = new T.Group();
      group.name = node.name;
      scene.add(group);
      group.add(node);
    }
  prepareFlex(scene);
  assets.set(type, scene);
}
const detailed = p => !p.shape && hasTwoLevels(PARTS[p.type].model || p.type);
/** The craft as the workshop hangs it, and what a frame of it costs once its levels have settled. */
async function drawn(parts, tier, near) {
  assumeQuality(renderQuality(false, 1, 'main', tier));
  const scene = new T.Scene(),
    root = new T.Group(),
    camera = new T.PerspectiveCamera(40, 16 / 9, 0.05, 1e6);
  scene.add(root);
  const hidden = enclosedParts(parts);
  for (const p of parts) root.add(makePartVisual(p, parts));
  drawInPools(root);
  root.updateMatrixWorld(true);
  const ball = new T.Box3().setFromObject(root).getBoundingSphere(new T.Sphere());
  camera.position
    .copy(ball.center)
    .add(
      new T.Vector3(0.55, 0.14, 0.82).setLength(
        near ? ball.radius * 0.75 + 2 : (1.25 * ball.radius) / Math.sin(0.349)
      )
    );
  camera.lookAt(ball.center);
  camera.updateMatrixWorld();
  if (tier === 'high')
    while (parts.some(p => detailed(p) && !fineModel(p.type))) await new Promise(r => setTimeout(r, 20));
  // (One level is made a frame, and the budget finds its way in steps.)
  for (let i = 0; i < 120; i++) {
    updateDetail(camera, 900, id => hidden.has(id));
    syncPools(scene, root, camera, i * 16);
  }
  const cost = poolCost();
  scene.remove(root);
  syncPools(scene, root, camera, 1e6);
  return {...cost, sum: cost.triangles + SHADOW_PASSES[tier] * cost.shadowTriangles};
}
/** The box round the triangles of a geometry in the scene. */
function reach(geometry, matrix, box) {
  const {position} = geometry.attributes,
    {index} = geometry,
    v = new T.Vector3();
  for (let i = 0; i < index.count; i++)
    box.expandByPoint(v.fromBufferAttribute(position, index.getX(i)).applyMatrix4(matrix));
}
for (const type of ['engineSeaMedium', 'gearMainTwin', 'roverWheel'])
  test(`${type}: its stand-ins reach as far as itself, at rest and moved, and a swung engine shows its bend near by`, async () => {
    await load(type);
    assumeQuality(renderQuality(false, 1, 'main', 'medium'));
    const root = new T.Group(),
      scene = new T.Scene(),
      camera = new T.PerspectiveCamera(40, 16 / 9, 0.05, 1e6),
      size = Math.max(...PARTS[type].size);
    scene.add(root);
    const o = makePartVisual({id: 'a', type, p: [0, 0, 0], r: [0, 0, 0]});
    root.add(o);
    drawInPools(root);
    let now = 0;
    const look = distance => {
        camera.position.set(0, 0, distance);
        camera.updateMatrixWorld();
        for (let i = 0; i < 60; i++) {
          updateDetail(camera, 900);
          syncPools(scene, root, camera, (now += 16));
        }
      },
      check = (what, slack) => {
        for (const which of ['shown', 'shadow']) {
          const own = new T.Box3(),
            plain = new T.Box3();
          let drawn = 0,
            fewer = 0;
          o.traverseVisible(mesh => {
            if (!(mesh instanceof T.Mesh) || (which === 'shadow' && !mesh.castShadow)) return;
            const level = drawnLevels.get(mesh)?.[which] ?? mesh.geometry;
            reach(mesh.geometry, mesh.matrixWorld, own);
            reach(level, mesh.matrixWorld, plain);
            drawn += mesh.geometry.index.count;
            fewer += level.index.count;
          });
          assert.ok(fewer < drawn, `${what}: ${which} is plainer`);
          for (const end of ['min', 'max'])
            for (const k of ['x', 'y', 'z'])
              assert.ok(Math.abs(own[end][k] - plain[end][k]) < slack, `${what}: ${which} ${end}.${k}`);
        }
      },
      bent = () => {
        let n = 0;
        o.traverse(mesh => (n += drawnLevels.get(mesh)?.bent ? 1 : 0));
        return n;
      };
    look(120 * size);
    check('at rest', 0.1 * size);
    if (o.userData.gimbal) {
      setGimbal(o.userData.gimbal, 0.1, 0.08);
      swingFlex(o.userData.gimbal);
    } else
      for (const name of ['GearLeg', 'GearWheel0', 'RoverKnuckle'])
        o.getObjectByName(name)?.rotation.set(0.4, 0, 0.3);
    look(120 * size);
    check('moved', 0.1 * size);
    assert.equal(bent(), 0);
    look(2 * size);
    if (o.userData.gimbal) {
      assert.ok(bent() > 0);
      setGimbal(o.userData.gimbal, 0, 0);
      swingFlex(o.userData.gimbal);
      look(2 * size);
    }
    assert.equal(bent(), 0);
    o.traverseVisible(mesh => {
      if (mesh instanceof T.Mesh) assert.ok(!mesh.layers.test(camera.layers), `${mesh.name} is in a pool`);
    });
    scene.remove(root);
    syncPools(scene, root, camera, now + 1e6);
  });
test('sample craft stay within the triangles and the draw calls of each tier', async () => {
  // (What stands behind the panes of a flight deck: no part, loaded beside them.)
  await load('flight-deck');
  for (const kind of SAMPLES) {
    const parts = preset(kind);
    for (const p of parts) if (!p.shape) await load(p.type);
    for (const tier of ['high', 'medium', 'low'])
      for (const near of [false, true]) {
        const {sum, calls, shadowCalls} = await drawn(parts, tier, near),
          name = `${kind}, ${tier}, ${near ? 'near' : 'whole'}`;
        if (process.env.COST) console.log(name, Math.round(sum), calls, shadowCalls);
        assert.ok(sum <= (MORE[name] ?? TRIANGLES[tier]), `${name}: ${sum} triangles`);
        assert.ok(
          calls + SHADOW_PASSES[tier] * shadowCalls <= CALLS,
          `${name}: ${calls} + ${shadowCalls} calls`
        );
        // (Near Halcyon only the stack's own skin is in the picture: one call.)
        assert.ok(calls > 0 && sum > 3000, name + ' is drawn');
      }
  }
});
