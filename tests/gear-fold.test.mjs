// Every leg goes up and down through 25 positions on the mountings it is meant for: nothing of it passes through
// closed skin, the walls of its bay, a door or the leg on the other side.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import * as T from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {spec, part, preset} from '../dist/catalog.js';
import '../dist/examples.js';
import {completeShapes} from '../dist/reshape.js';
import {buildSkin} from '../dist/shape-mesh.js';
import {fitGearLegs, makeGearLeg, poseGearLeg, setGearLeg} from '../dist/gear-legs.js';
import {bulgesOn} from '../dist/gear-room.js';
import {SkinField} from '../dist/skin-field.js';
import {partModelUrl} from '../dist/hero-parts.js';

const LYING = [Math.PI / 2, Math.PI, 0],
  tube = (d, n, length) => ({
    ...part('shapedBody', [0, 0, 0], LYING),
    shape: {
      kind: 'body',
      length,
      front: {w: d, h: d, n},
      rear: {w: d, h: d, n},
      use: 'empty'
    }
  }),
  wing = (body, side, d, z, root, thick) => ({
    ...part('shapedWing', [side * (d / 2 - 0.9 + 4), -d * 0.32, z], [Math.PI / 2, side > 0 ? 0 : Math.PI, 0]),
    parent: body.id,
    shape: {
      kind: 'wing',
      span: 8,
      root,
      tip: root * 0.5,
      sweep: 0.2,
      thick: [thick, thick],
      camber: 0,
      hand: side,
      tipStyle: 'round',
      fillet: 0,
      cuts: []
    }
  });
/** The standard mountings: what each leg hangs from, and how far out (m). */
const MOUNTINGS = {
  gearNoseLight: {d: 1.35, x: 0},
  gearMainLight: {d: 1.35, x: 0.42},
  gearNoseTwin: {d: 2.9, x: 0},
  // Under a broad, flat belly.
  gearMainTwinBody: {d: 2.9, n: 3.5, x: 0.7},
  gearMainTwin: {d: 2.9, x: 2.1, wing: [5, 0.13]},
  gearNoseHeavy: {d: 5.6, x: 0},
  gearBogie: {d: 5.6, x: 3.5, wing: [9, 0.13]},
  gearBogieBody: {d: 5.6, n: 4, x: 1.6}
};
async function model(type) {
  const data = await readFile(new URL('../dist/' + partModelUrl(type), import.meta.url)),
    {scene} = await new GLTFLoader().parseAsync(
      data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength),
      ''
    );
  return scene;
}
const object = (p, parts) => {
  const o = new T.Group();
  // (With the bulges it gets over legs it is a little thin for.)
  if (p.shape)
    for (const {geometry} of buildSkin(p.shape, {bulges: bulgesOn(p, parts)}, 0))
      o.add(new T.Mesh(geometry, new T.MeshBasicMaterial()));
  o.position.fromArray(p.p);
  o.rotation.set(...p.r);
  o.updateMatrixWorld(true);
  return o;
};
/** Looks up at the skins from below: the height of the lowest over a point of the craft, or none. */
const lookUp = skins => {
  const reach = 9,
    field = new SkinField(
      skins,
      new T.Matrix4(),
      new T.Box3(new T.Vector3(-reach, -9, -reach), new T.Vector3(reach, 9, reach))
    ),
    normal = new T.Vector3();
  return (x, z) => field.over(x, z, -9, normal);
};
const fixed = /^Gear(Bay|Door|Panel|Cut)/;

for (const [type, side, {d, n = 2, x, wing: panel}] of Object.entries(MOUNTINGS).flatMap(([type, m]) =>
  m.x
    ? [
        [type, 1, m],
        [type, -1, m]
      ]
    : [[type, 1, m]]
))
  test(`${type}${side < 0 ? ' to port' : ''} folds clear of skin, bay, doors and the other side`, async () => {
    const body = tube(d, n, 20),
      wings = panel ? [wing(body, 1, d, -1, ...panel), wing(body, -1, d, -1, ...panel)] : [],
      parts = completeShapes([body, ...wings]),
      skinOver = lookUp(parts.map(p => object(p, parts))),
      z = panel ? -1.6 : 0.5,
      seat = skinOver(side * x, z),
      leg = part(type, [side * x, seat - spec(part(type)).leg.reach, z]);
    leg.parent = (wings[side > 0 ? 0 : 1] ?? body).id;
    const skins = parts.map(p => object(p, [...parts, leg]));
    const o = new T.Group(),
      visual = await model(type);
    o.add(visual);
    o.position.fromArray(leg.p);
    const steering = new T.Group(),
      rolling = new T.Group();
    makeGearLeg(o, visual, leg, steering, rolling);
    const all = [...parts, leg],
      objects = new Map(parts.map((p, i) => [p.id, skins[i]]));
    objects.set(leg.id, o);
    const whole = new Map(),
      skinAt = (px, pz) => {
        const key = px.toFixed(3) + ',' + pz.toFixed(3);
        if (!whole.has(key)) whole.set(key, skinOver(px, pz));
        return whole.get(key);
      };
    fitGearLegs(all, id => objects.get(id));
    const cuts = [];
    for (let i = 0; ; i++) {
      const a = visual.getObjectByName(`GearCut${i}A`),
        b = visual.getObjectByName(`GearCut${i}B`);
      if (!a) break;
      const [p, q] = [a, b].map(n => n.getWorldPosition(new T.Vector3()));
      cuts.push([Math.min(p.x, q.x), Math.max(p.x, q.x), Math.min(p.z, q.z), Math.max(p.z, q.z)]);
    }
    assert.ok(cuts.length);
    if (x)
      for (const cut of cuts)
        assert.ok(
          Math.min(side * cut[0], side * cut[1]) > 0.005,
          `the bay crosses the middle of the craft: ${cut}`
        );
    const inCut = (v, margin) =>
      cuts.some(
        ([x0, x1, z0, z1]) => v.x > x0 + margin && v.x < x1 - margin && v.z > z0 + margin && v.z < z1 - margin
      );
    // The roof of the bay, wherever its floor plan reaches.
    const roof = new T.Box3().setFromObject(visual.getObjectByName('GearBay')).max.y;
    const faults = new Map(),
      fault = (kind, down, v) => {
        const known = faults.get(kind) ?? {count: 0, at: []};
        known.count++;
        if (known.at.length < 3) known.at.push(`${down.toFixed(2)}: ${v.toArray().map(c => c.toFixed(2))}`);
        faults.set(kind, known);
      };
    const v = new T.Vector3(),
      moving = [],
      doors = [];
    visual.traverse(m => {
      let n = m,
        named = '';
      for (; n && n !== visual; n = n.parent) named = n.name || named;
      const names = [];
      for (n = m; n && n !== visual; n = n.parent) names.push(n.name);
      // (A door of several finishes has a mesh for each, named after it: they are measured with it.)
      if (/^GearDoor/.test(m.name) && !/^GearDoor/.test(m.parent?.name)) {
        const box = new T.Box3();
        m.children.forEach(c => c.geometry && box.expandByObject(c));
        doors.push(m);
      }
      if (m instanceof T.Mesh && !names.some(name => fixed.test(name))) moving.push([m, names]);
    });
    const door = doors.map(node => {
      const rest = node.rotation.z;
      node.rotation.z = 0;
      o.updateMatrixWorld(true);
      const inner = node.matrixWorld.clone().invert(),
        box = new T.Box3(),
        local = new T.Box3();
      node.traverse(c => {
        if (!(c instanceof T.Mesh)) return;
        local.setFromBufferAttribute(c.geometry.getAttribute('position'));
        local.applyMatrix4(new T.Matrix4().multiplyMatrices(inner, c.matrixWorld));
        box.union(local);
      });
      const world = node.matrixWorld.clone();
      node.rotation.z = rest;
      return {node, box, world, inner};
    });
    for (let step = 0; step <= 24; step++) {
      const down = step / 24;
      setGearLeg(o, down);
      poseGearLeg(o);
      o.updateMatrixWorld(true);
      const shut = door.map(({node, ...r}) => ({...r, now: node.matrixWorld.clone().invert()}));
      if (down <= 0.001) visual.traverse(n => (n.visible = true));
      for (const [mesh, names] of moving) {
        const at = mesh.geometry.getAttribute('position');
        for (let i = 0; i < at.count; i++) {
          v.fromBufferAttribute(at, i).applyMatrix4(mesh.matrixWorld);
          if (x && side * v.x < 0.005) fault('other side', down, v);
          const skin = skinAt(v.x, v.z);
          if (step === 0 && skin !== null && v.y < skin + 0.03)
            fault('left outside ' + names.join('<'), down, v);
          if (skin !== null && v.y > skin - 0.004) {
            // The leg's own trunnion, brace and jack end inside the structure beside the bay.
            if (!inCut(v, 0.004) && (names.some(n => /Wheel/.test(n)) || v.y < skin + 0.03))
              fault('skin', down, v);
            if (names.some(n => /Wheel/.test(n)) && v.y > roof - 0.01) fault('roof', down, v);
          }
          for (const {now, box, world} of shut) {
            const p = v.clone().applyMatrix4(now);
            if (p.x < box.min.x || p.x > box.max.x || p.z < box.min.z || p.z > box.max.z) continue;
            if (p.y < box.min.y - 0.01 || p.y > box.max.y + 0.01) continue;
            const rest = p.clone().applyMatrix4(world),
              own = skinAt(rest.x, rest.z);
            if (own !== null && rest.y > own - 0.003 && rest.y < own + 0.026)
              fault('door ' + names.join('<'), down, v);
          }
        }
      }
    }
    assert.deepEqual(
      [...faults].map(([kind, {count, at}]) => `${kind} ${count}: ${at.join(' | ')}`),
      []
    );
  });

/** A craft's skins and its legs, laid on them: every leg with the hull around it. */
async function gearOf(parts) {
  const objects = new Map(),
    solid = [],
    legs = [];
  for (const p of parts) {
    const o = object(p, parts),
      stands = !p.shape && (spec(p).leg || /^cockpit/.test(p.type)) ? await model(p.type) : null;
    if (stands) o.add(stands);
    if (spec(p).leg && stands) {
      makeGearLeg(o, stands, p, new T.Group(), new T.Group());
      legs.push([p, o, stands]);
    } else
      o.traverse(m => {
        if (!(m instanceof T.Mesh)) return;
        const wall = new T.Mesh(m.geometry, new T.MeshBasicMaterial({side: T.DoubleSide}));
        m.updateWorldMatrix(true, false);
        wall.matrixWorld.copy(m.matrixWorld);
        solid.push(wall);
      });
    o.updateMatrixWorld(true);
    objects.set(p.id, o);
  }
  fitGearLegs(parts, id => objects.get(id));
  return {solid, legs};
}
/** Points of a leg's bay with no skin to one side of them: they stand out of the hull. */
function outside({solid}, visual) {
  const ray = new T.Raycaster(),
    from = new T.Vector3(),
    found = [];
  visual.updateMatrixWorld(true);
  visual.getObjectByName('GearBay').traverse(m => {
    if (!(m instanceof T.Mesh)) return;
    const at = m.geometry.getAttribute('position');
    for (let i = 0; i < at.count; i += Math.max(1, Math.floor(at.count / 300))) {
      // A finger's breadth up: the lip lies on the skin itself.
      from.fromBufferAttribute(at, i).applyMatrix4(m.matrixWorld).y += 0.012;
      for (const way of [
        [1, 0, 0],
        [-1, 0, 0],
        [0, 1, 0],
        [0, -1, 0]
      ]) {
        ray.set(from, new T.Vector3(...way));
        if (!ray.intersectObjects(solid, false).length)
          found.push(from.toArray().map(c => c.toFixed(2)) + ' toward ' + way);
      }
    }
  });
  return found;
}
for (const kind of ['sport-jet', 'regional-twin', 'heavy-lifter'])
  test(`${kind}: every bay lies inside the hull it is let into, as wide as it was made`, async () => {
    const craft = await gearOf(preset(kind));
    assert.ok(craft.legs.length >= 3);
    for (const [p, , visual] of craft.legs) {
      assert.deepEqual(outside(craft, visual).slice(0, 4), [], p.type);
      assert.equal(visual.userData.narrowed, undefined, p.type + ' has room for its bay');
    }
  });
test('a leg at the edge of a narrow body: the bay ends at the side wall and nothing of it stands outside', async () => {
  const body = {...tube(0.62, 3, 8), id: 'duct'};
  for (const side of [1, -1]) {
    const leg = part('gearMainLight', [side * 0.24, -0.31 - spec(part('gearMainLight')).leg.reach, 0]);
    leg.parent = body.id;
    const craft = await gearOf([body, leg]);
    assert.equal(craft.legs[0][2].userData.narrowed, true);
    assert.deepEqual(outside(craft, craft.legs[0][2]).slice(0, 4), []);
  }
});
test('a tyre drawn larger than its box rolls as far as the ground passes under it, turn after turn', async () => {
  for (const type of ['gearNoseHeavy', 'gearBogieBody', 'gearMainLight']) {
    const o = new T.Group(),
      visual = await model(type),
      p = part(type),
      rolling = new T.Group(),
      box = spec(p).size[1] / 2,
      tyre = spec(p).leg.tyre ?? box;
    o.add(visual);
    makeGearLeg(o, visual, p, new T.Group(), rolling);
    setGearLeg(o, 1);
    // The flight turns a wheel as large as the box, and starts anew after each turn (core.ts wheelMotion).
    let way = 0;
    for (let i = 0; i < 400; i++) {
      way += 0.05;
      rolling.rotation.x = (way / box) % (2 * Math.PI);
      poseGearLeg(o);
    }
    const wheel = visual.getObjectByName('GearWheel0');
    assert.ok(
      Math.abs(wheel.rotation.x * tyre - way) < 1e-6 * way + 1e-6,
      `${type}: ${wheel.rotation.x * tyre} m of ${way}`
    );
  }
});
