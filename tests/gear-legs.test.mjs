import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import * as T from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {Flight} from '../dist/core.js';
import {PARTS, part, preset, spec} from '../dist/catalog.js';
import {foldedGearCenter, foldedWheelRadius, legFold, setGear} from '../dist/landing-gear.js';
import {makeGearLeg, poseGearLeg, setGearLeg} from '../dist/gear-legs.js';
import {surfaceHitPose} from '../dist/placement-poses.js';

const LEGS = Object.keys(PARTS).filter(type => PARTS[type].leg);
async function model(type, level = '') {
  const data = await readFile(new URL(`../dist/assets/parts/${type}${level}.glb`, import.meta.url)),
    {scene} = await new GLTFLoader().parseAsync(
      data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength),
      ''
    );
  return scene;
}
const at = (o, name) => o.getObjectByName(name).getWorldPosition(new T.Vector3());

test('there are legs for a light jet, a mid-size aircraft and a heavy one, each with its nose leg', () => {
  assert.deepEqual(LEGS.sort(), [
    'gearBogie',
    'gearBogieBody',
    'gearMainLight',
    'gearMainTwin',
    'gearMainTwinBody',
    'gearNoseHeavy',
    'gearNoseLight',
    'gearNoseTwin'
  ]);
  for (const type of LEGS) assert.ok(PARTS[type].wheel && PARTS[type].retractable, type);
});
test('a leg hangs from the skin by its reach: its axle that far below the belly', () => {
  const tank = part('tankLarge', [0, 5, 0], [Math.PI / 2, 0, 0]);
  for (const type of LEGS) {
    const pose = surfaceHitPose(
      part(type),
      {
        type: tank.type,
        shape: undefined,
        position: new T.Vector3(...tank.p),
        rotation: new T.Quaternion().setFromEuler(new T.Euler(...tank.r))
      },
      new T.Vector3(0, 5 - 1.19, 0.5),
      new T.Vector3(0, -1, 0),
      new T.Vector3(0, 1, 0)
    );
    const skin = 5 - (0.955 * 2.5) / 2;
    assert.ok(Math.abs(pose.pos.y - (skin - spec(part(type)).leg.reach)) < 1e-6, type);
  }
});
test('folded, the wheels lie inside the skin, ahead of the leg or toward the craft’s middle', () => {
  for (const type of LEGS)
    for (const side of [1, -1]) {
      const leg = part(type, [side * 2, 0, 0], [0, 0, 0]),
        {reach, fold} = PARTS[type].leg,
        up = foldedGearCenter(leg, [leg]),
        radius = foldedWheelRadius(type);
      assert.ok(up.y - radius > reach - 0.01, `${type}: ${up.y} over ${reach}`);
      if (fold === 'up') {
        assert.ok(Math.abs(up.x - side * 2) < 1e-9 && Math.abs(up.z) < 1e-9, type);
      } else if (fold === 'forward') {
        assert.ok(up.z > reach * 0.9 && Math.abs(up.x - side * 2) < 1e-9, type);
      } else assert.ok(side * (side * 2 - up.x) > reach * 0.9 && Math.abs(up.z) < 1e-9, type);
      assert.equal(legFold(leg).side, side);
    }
});
for (const type of ['gearNoseLight', 'gearMainTwin', 'gearBogie'])
  test(`${type}: link, brace and wheels stay joined while the leg slides, steers and folds`, async () => {
    for (const side of [1, -1]) {
      const visual = await model(type),
        o = new T.Group(),
        p = part(type, [side * 2, 0, 0], [0, 0, 0]);
      o.add(visual);
      const steering = new T.Group(),
        rolling = new T.Group();
      makeGearLeg(o, visual, p, steering, rolling);
      const tip = (node, rest) => {
        o.updateMatrixWorld(true);
        return rest.clone().applyMatrix4(o.getObjectByName(node).matrixWorld);
      };
      // The knees as modelled, in either member's own axes.
      o.updateMatrixWorld(true);
      const own = {};
      for (const joint of ['GearLink', 'GearBrace']) {
        const model_ = await model(type),
          knee = model_.getObjectByName(joint + 'Knee').position;
        for (const end of ['A', 'B'])
          own[joint + end] = knee.clone().sub(model_.getObjectByName(joint + end).position);
      }
      for (const [down, out, steer] of [
        [1, 0, 0],
        [1, PARTS[type].suspensionTravel, 0.3],
        [0.7, 0.1, 0],
        [0.45, 0.1, 0],
        [0.1, 0, 0]
      ]) {
        steering.position.y = -out;
        steering.rotation.y = steer;
        setGearLeg(o, down);
        poseGearLeg(o);
        for (const joint of ['GearLink', 'GearBrace'])
          assert.ok(
            tip(joint + 'A', own[joint + 'A']).distanceTo(tip(joint + 'B', own[joint + 'B'])) < 2e-3,
            `${joint} at ${down}, ${out}`
          );
      }
      // Down and let out: the axle stands exactly where the physics has the tyre.
      steering.position.y = -0.1;
      steering.rotation.y = 0;
      setGearLeg(o, 1);
      poseGearLeg(o);
      o.updateMatrixWorld(true);
      const middle = type === 'gearBogie' ? 'GearWheel1' : 'GearWheel0';
      // (The axle of a tyre drawn larger than its box is higher by as much.)
      const {leg, size} = PARTS[type],
        higher = leg.tyre ? leg.tyre - size[1] / 2 : 0;
      assert.ok(at(o, middle).distanceTo(new T.Vector3(0, higher - 0.1, 0)) < 1e-6);
      // Up: at the place the physics gives the folded mass.
      setGearLeg(o, 0);
      poseGearLeg(o);
      o.updateMatrixWorld(true);
      const folded = foldedGearCenter(p, [p]).sub(new T.Vector3(...p.p)),
        drawn = at(o, middle);
      if (PARTS[type].leg.fold === 'inward')
        assert.ok(drawn.distanceTo(folded) < 0.02 + higher, `${drawn.toArray()} / ${folded.toArray()}`);
      else assert.ok(Math.hypot(drawn.y - folded.y, drawn.z - folded.z) < 0.02);
    }
  });
test('the light level has every piece that moves in the high one but the jack', async () => {
  for (const type of LEGS) {
    const names = async level => {
      const found = [];
      (await model(type, level)).children.forEach(o => found.push(o.name));
      return found.sort();
    };
    const light = await names('.lod1');
    for (const name of await names(''))
      if (!/Ram|Collar/.test(name)) assert.ok(light.includes(name), `${type}: ${name}`);
  }
});
test('an aircraft on the new legs rolls, takes them in and keeps its centre of mass in space', () => {
  const parts = preset('plane'),
    swap = {nosegear: 'gearNoseLight', maingear: 'gearMainLight'};
  for (const p of parts) if (swap[p.type]) p.type = swap[p.type];
  const f = new Flight(parts, 'runway');
  try {
    for (let i = 0; i < 240; i++) f.step(1 / 120);
    assert.equal(f.crashed, false);
    assert.equal(f.telemetry.contacts, 3);
    assert.equal(setGear(f, false), 'refused');
  } finally {
    f.dispose();
  }
  const g = new Flight(parts, 'orbit');
  try {
    const before = g.stats.com.clone().applyQuaternion(g.q).add(g.pos);
    assert.equal(setGear(g, false), 'retracted');
    assert.ok(g.stats.com.clone().applyQuaternion(g.q).add(g.pos).distanceTo(before) < 1e-6);
  } finally {
    g.dispose();
  }
});
test('the light model names every moving piece of the detailed one, so that pieces joining later move with the leg', async () => {
  for (const type of LEGS) {
    const fine = await model(type),
      light = await model(type, '.lod1');
    for (const node of fine.children) {
      const place = light.getObjectByName(node.name);
      assert.ok(place, `${type}: ${node.name}`);
      assert.ok(place.position.distanceTo(node.position) < 1e-4, `${type}: ${node.name} stands elsewhere`);
    }
  }
});
