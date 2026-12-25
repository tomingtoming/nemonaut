// The pools all craft are drawn from: what they hold is what the parts are, and a part that is taken out of them for a
// while (tinted, under the hand, separated) is drawn all the same.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {drawInPools, poolCost, poolGroup, syncPools} from '../dist/craft-batch.js';
import {CraftPool, FLOWN_ROW, PAINT_ROWS, Ranges} from '../dist/craft-pool.js';
import {drawnLevels} from '../dist/drawn-levels.js';
import {PartMaterial} from '../dist/part-materials.js';
import {clustered} from '../dist/mesh-cluster.js';
import {craftDress} from '../dist/craft-livery.js';
import {BUILD, LiveryLook} from '../dist/livery-look.js';
import {SkinMaterial} from '../dist/skin-material.js';
import {cutSkin} from '../dist/skin-openings.js';
import {foreignStuff, onlyStuff, stuffIn, withStuffs} from '../dist/skin-stuff.js';
import {LIVERY_SCHEMES, liveryScheme, schemeLivery} from '../dist/livery-schemes.js';
import {LIVERY_STUFFS} from '../dist/livery-plan.js';
import {examples} from '../dist/examples.js';
import {preset} from '../dist/catalog.js';

test('ranges are handed out once, joined when given back, and nothing needs no room', () => {
  const line = new Ranges(100),
    [a, b, c] = [line.take(40), line.take(40), line.take(20)];
  assert.deepEqual([a, b, c], [0, 40, 80]);
  assert.equal(line.take(1), null);
  assert.equal(line.take(0), 0);
  line.give(a, 40);
  line.give(c, 20);
  assert.equal(line.take(50), null, 'two pieces are not one');
  line.give(b, 40);
  assert.equal(line.take(100), 0);
  line.grow(130);
  assert.equal(line.take(30), 100);
  assert.equal(line.left, 0);
});
test('a pool keeps each geometry where it is while it grows', () => {
  const pool = new CraftPool(new T.MeshBasicMaterial(), [
      {name: 'position', size: 3},
      {name: 'normal', size: 3}
    ]),
    box = new T.BoxGeometry(1, 2, 3),
    ball = new T.SphereGeometry(1, 12, 8),
    first = pool.admit(box),
    second = pool.admit(ball);
  for (const [range, g] of [
    [first, box],
    [second, ball]
  ])
    for (let i = 0; i < range.indexCount; i++) {
      const at = pool.geometry.index.getX(range.indexStart + i),
        from = g.index.getX(i);
      assert.equal(at, range.vertexStart + from);
      for (let k = 0; k < 3; k++) {
        assert.equal(
          pool.geometry.attributes.position.getComponent(at, k),
          g.attributes.position.getComponent(from, k)
        );
        assert.ok(
          Math.abs(
            pool.geometry.attributes.normal.getComponent(at, k) - g.attributes.normal.getComponent(from, k)
          ) < 1e-4
        );
      }
    }
});
test('the paint of a mesh stays its own when the table of places grows', () => {
  const pool = new CraftPool(new T.MeshBasicMaterial(), [{name: 'position', size: 3}]),
    size = PAINT_ROWS * 4,
    paint = i => new Float32Array(size).fill(i + 1),
    items = Array.from({length: 200}, (_, i) => pool.join(paint(i))),
    {data, width} = pool._matricesTexture.image;
  for (const [i, {slot}] of items.entries())
    for (let k = 0; k < size; k++) assert.equal(data[(width * width + slot * PAINT_ROWS) * 4 + k], i + 1);
  // What a part goes through is written over its own rows only.
  const at = i => (width * width + items[i].slot * PAINT_ROWS) * 4;
  pool.rewrite(items[7], FLOWN_ROW, new Float32Array(size - FLOWN_ROW * 4).fill(-1));
  assert.equal(data[at(7) + FLOWN_ROW * 4 - 1], 8);
  assert.equal(data[at(7) + FLOWN_ROW * 4], -1);
  assert.equal(data[at(7) + size - 1], -1);
  assert.equal(data[at(8)], 9);
  // One that comes without paint is clean, also in a place that had some.
  pool.leave(items[7]);
  const bare = pool.join(null).slot;
  assert.equal(data[(width * width + bare * PAINT_ROWS + FLOWN_ROW) * 4 + 3], 1);
});
test('clustering keeps the box of a mesh and leaves few triangles', () => {
  const ball = new T.SphereGeometry(2, 64, 48),
    plain = clustered(ball, 0.4, ['position', 'normal'], true);
  plain.computeBoundingBox();
  assert.ok(plain.index.count < ball.index.count / 4 && plain.index.count > 300);
  assert.ok(Math.abs(plain.boundingBox.max.y - 2) < 0.2 && Math.abs(plain.boundingBox.min.x + 2) < 0.2);
  assert.ok([...plain.index.array].every(i => i < plain.attributes.position.count));
});

const camera = new T.PerspectiveCamera();
/** A craft of three equal parts in a scene. */
function craft() {
  const scene = new T.Scene(),
    root = new T.Group(),
    material = new SkinMaterial(),
    geometry = new T.BoxGeometry(1, 1, 1),
    meshes = [0, 1, 2].map(i => {
      const part = new T.Group(),
        mesh = new T.Mesh(geometry, material);
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.userData.sharedAsset = true;
      part.position.x = 3 * i;
      part.add(mesh);
      root.add(part);
      return mesh;
    });
  scene.add(root);
  drawInPools(root);
  let now = 0;
  const frame = (ms = 16) => {
    syncPools(scene, root, camera, (now += ms));
    return poolCost();
  };
  return {scene, root, material, meshes, frame, end: () => (scene.remove(root), frame(1e6), frame(1e6))};
}
/** Whether the camera draws a mesh itself. */
const itself = mesh => mesh.layers.test(camera.layers);
test('equal parts are one call, and are still met by the mouse where they stand', () => {
  const {meshes, frame, end} = craft(),
    cost = frame();
  assert.deepEqual(
    [cost.calls, cost.ranges, cost.triangles, cost.shadowCalls, cost.shadowTriangles],
    [1, 3, 36, 1, 36]
  );
  assert.ok(meshes.every(m => !itself(m)));
  const ray = new T.Raycaster(new T.Vector3(3, 0, 5), new T.Vector3(0, 0, -1));
  assert.equal(ray.intersectObjects(meshes)[0]?.object, meshes[1]);
  end();
  assert.equal(poolCost().bytes, 0);
});
test('a part with another look draws itself until it has its own back', () => {
  const {meshes, material, frame, end} = craft();
  frame();
  const wreck = material.clone();
  wreck.transparent = true;
  meshes[1].material = wreck;
  assert.equal(frame().ranges, 2);
  assert.ok(itself(meshes[1]) && !itself(meshes[0]));
  meshes[1].material = material;
  assert.equal(frame().ranges, 3);
  assert.ok(!itself(meshes[1]));
  end();
});
test('hidden parts and levels are drawn as they say', () => {
  const {meshes, frame, end} = craft();
  frame();
  meshes[0].parent.visible = false;
  drawnLevels.set(meshes[1], {shown: null});
  drawnLevels.set(meshes[2], {shown: new T.PlaneGeometry(1, 1), shadow: null});
  const cost = frame();
  assert.deepEqual([cost.triangles, cost.shadowTriangles], [2, 12]);
  // Behind its detailed model a mesh is hidden and casts the shadow of both.
  meshes[1].visible = false;
  drawnLevels.set(meshes[1], {standsIn: true});
  assert.equal(frame().shadowTriangles, 12);
  end();
});
test('a shape under the hand draws itself while its points move, and rests in the pool again', () => {
  const {meshes, frame, end} = craft();
  frame();
  const {position} = meshes[0].geometry.attributes;
  position.setX(0, 5);
  position.needsUpdate = true;
  frame();
  assert.ok(meshes.every(itself));
  frame(300);
  assert.ok(meshes.every(itself));
  frame(300);
  assert.ok(!meshes.some(itself));
  end();
});
test('a stage that separates brings new objects over buffers that are there already', () => {
  const {scene, meshes, frame, end} = craft(),
    before = frame().bytes,
    stage = new T.Group(),
    copy = new T.Mesh(meshes[2].geometry, meshes[2].material);
  copy.castShadow = copy.receiveShadow = true;
  copy.userData.sharedAsset = true;
  stage.add(copy);
  stage.position.y = -20;
  meshes[2].parent.removeFromParent();
  scene.add(stage);
  drawInPools(stage);
  const after = frame();
  assert.deepEqual([after.calls, after.ranges, after.bytes], [1, 3, before]);
  assert.ok(itself(meshes[2]) && !itself(copy));
  scene.remove(stage);
  end();
});
const lookOf = id => {
  const {livery, frame} = craftDress(preset(id), true, 'Test');
  return [livery, frame];
};
/** The program of a skin, as far as the game has a say in it. */
const programOf = material => {
  const shader = {uniforms: {}, vertexShader: '', fragmentShader: '#include <common>'};
  material.onBeforeCompile(shader, null);
  return {
    key: material.customProgramCacheKey(),
    kind: /#define SKIN_KIND ([\d.]+)/.exec(shader.fragmentShader)?.[1]
  };
};
test('a skin has the program of its kind of craft, and another one as soon as the craft is of another kind', () => {
  const [rocket, plane] = ['crew-launcher', 'heavy-lifter'].map(id => craftDress(preset(id), true, 'Test')),
    look = new LiveryLook(rocket.livery, rocket.frame),
    skin = new SkinMaterial(look),
    copy = skin.clone(),
    before = programOf(skin);
  assert.equal(Number(before.kind), BUILD.rocket);
  assert.deepEqual(programOf(copy), before);
  const {version} = copy;
  look.set(rocket.livery, rocket.frame);
  assert.equal(copy.version, version, 'the same kind needs nothing new');
  look.set(plane.livery, plane.frame);
  assert.equal(Number(programOf(copy).kind), BUILD.transport);
  assert.notEqual(programOf(copy).key, before.key);
  assert.ok(copy.version > version && skin.version > 0, 'both are compiled anew');
  copy.dispose();
  assert.equal(look.worn.has(copy), false);
  // Made ahead for a craft that is not there yet.
  copy.madeFor = BUILD.ship;
  assert.equal(Number(programOf(copy).kind), BUILD.ship);
});
test('the program of a skin knows every material that a part of such a craft can be of', () => {
  const crafts = Object.keys(examples).map(id => preset(id)),
    missing = new Set();
  let foreign = 0;
  for (const scheme of LIVERY_SCHEMES)
    for (const stuff of [undefined, ...LIVERY_STUFFS]) {
      const livery = {...schemeLivery(scheme), stuff},
        kind = BUILD[liveryScheme(livery.scheme).kind],
        chosen = foreignStuff(kind, onlyStuff(livery));
      if (chosen) foreign++;
      for (const p of crafts.flat())
        for (const family of ['body', 'wing', 'fin', 'pod'])
          for (const [upper, aside] of [
            [false, false],
            [true, false],
            [false, true],
            [true, true]
          ]) {
            const n = stuffIn(livery, p, family, {upper, aside});
            if (withStuffs(`stuff == ${n}`, kind, chosen) === 'false') missing.add(`${scheme.kind} ${n}`);
          }
    }
  assert.deepEqual([...missing], []);
  assert.ok(foreign > 0);
  // A ship of bare metal: a program of its own, for as long as it is of that.
  const [livery, frame] = lookOf('research-ship'),
    look = new LiveryLook(livery, frame),
    skin = new SkinMaterial(look),
    {key} = programOf(skin),
    {version} = skin;
  look.set({...livery, stuff: 'bare'}, frame);
  assert.ok(skin.version > version);
  assert.notEqual(programOf(skin).key, key);
  look.set(livery, frame);
  assert.equal(programOf(skin).key, key);
});
test('the craft is drawn before what it hides, its skins first', () => {
  const scene = new T.Scene(),
    craft = new T.Group(),
    camera = new T.PerspectiveCamera(),
    dress = craftDress(preset('crew-launcher'), true, 'Test'),
    add = material => {
      const mesh = new T.Mesh(new T.BoxGeometry(), material);
      mesh.userData.sharedAsset = mesh.receiveShadow = true;
      craft.add(mesh);
    };
  scene.add(craft);
  add(new SkinMaterial(new LiveryLook(dress.livery, dress.frame)));
  add(new PartMaterial());
  drawInPools(craft);
  syncPools(scene, craft, camera, 0);
  const orders = new Map();
  for (const {material, renderOrder} of poolGroup().children) orders.set(material.constructor, renderOrder);
  assert.ok(orders.get(SkinMaterial) < orders.get(PartMaterial));
  // (The hall's floor is at -2, all else that is opaque at 0.)
  assert.ok(orders.get(PartMaterial) < -2);
});
test('skins with one bay and with four are one program, and all that casts a shadow is another small one', () => {
  const keys = [1, 2, 4, 5].map(count => {
    const skin = new T.Mesh(
        new T.BoxGeometry(4, 1, 4),
        new SkinMaterial(new LiveryLook(...lookOf('sport-jet')))
      ),
      opening = {place: new T.Matrix4(), x: 0, z: 0, halfWidth: 0.4, halfLength: 0.4, corner: 0.1};
    cutSkin(skin, Array(count).fill(opening));
    const shader = {uniforms: {}, vertexShader: '', fragmentShader: '#include <common>'};
    skin.material.onBeforeCompile(shader, null);
    assert.equal(shader.uniforms.openingCount.value, count);
    // (A uniform array is written whole: as long as the program has it.)
    const room = Number(/openingPlace\[(\d+)\]/.exec(shader.fragmentShader)[1]);
    assert.equal(shader.uniforms.openingPlace.value.length, room);
    assert.equal(shader.uniforms.openingSize.value.length, room);
    return skin.material.customProgramCacheKey();
  });
  assert.equal(new Set(keys.slice(0, 3)).size, 1);
  assert.notEqual(keys[3], keys[0]);
  const {frame, scene, end} = craft();
  frame();
  const casters = poolGroup().children.filter(p => p.caster);
  assert.ok(casters.length && scene);
  for (const {material} of casters) {
    assert.equal(material.side, T.FrontSide, 'a side of its own would be a program of its own');
    assert.ok(material.fragmentShader.length < 100);
  }
  end();
});
