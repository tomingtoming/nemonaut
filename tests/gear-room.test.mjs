// Folding gear in what is too thin for it: the well opens below only, the upper skin stays whole and closed over wheel and
// strut in every position, and where a bulge of a sensible height is not enough the workshop hears of it.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import * as T from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {PARTS, part, preset, spec} from '../dist/catalog.js';
import '../dist/sample-craft.js';
import {completeShapes} from '../dist/reshape.js';
import {buildSkin} from '../dist/shape-mesh.js';
import {skinSurroundings} from '../dist/part-visuals.js';
import {fitGearLegs, makeGearLeg, poseGearLeg, setGearLeg} from '../dist/gear-legs.js';
import {SkinField} from '../dist/skin-field.js';
import {partModelUrl} from '../dist/hero-parts.js';

const LEGS = Object.keys(PARTS).filter(type => PARTS[type].leg),
  LYING = [Math.PI / 2, Math.PI, 0],
  models = new Map();
async function model(type) {
  if (!models.has(type)) {
    const data = await readFile(new URL('../dist/' + partModelUrl(type), import.meta.url));
    models.set(
      type,
      (
        await new GLTFLoader().parseAsync(
          data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength),
          ''
        )
      ).scene
    );
  }
  return models.get(type).clone(true);
}
const body = (w, h, length) => ({
    ...part('shapedBody', [0, 0, 0], LYING),
    shape: {
      kind: 'body',
      length,
      front: {w, h, n: 2.6},
      rear: {w, h, n: 2.6},
      use: 'empty'
    }
  }),
  /** Half a wing of so much root chord and relative thickness, beside a slim fuselage. */
  wing = (root, thick, side) => ({
    ...part('shapedWing', [side * (0.4 + root), 0, 0], [Math.PI / 2, side > 0 ? 0 : Math.PI, 0]),
    shape: {
      kind: 'wing',
      span: 2 * root,
      root,
      tip: 0.6 * root,
      sweep: 0.15,
      thick: [thick, thick],
      camber: 0,
      hand: side,
      tipStyle: 'round',
      fillet: 0,
      cuts: []
    }
  });
/** Everything in place as the workshop draws it. */
async function drawn(parts, lod) {
  const objects = new Map(),
    legs = [];
  for (const p of parts) {
    const o = new T.Group();
    if (p.shape)
      for (const {geometry, role} of buildSkin(p.shape, skinSurroundings(p, parts), lod)) {
        const mesh = new T.Mesh(geometry, new T.MeshBasicMaterial());
        mesh.name = role;
        o.add(mesh);
      }
    if (spec(p).leg) {
      const visual = await model(p.type);
      o.add(visual);
      makeGearLeg(o, visual, p, new T.Group(), new T.Group());
      legs.push([p, o, visual]);
    }
    o.position.fromArray(p.p);
    o.rotation.set(...p.r);
    o.updateMatrixWorld(true);
    objects.set(p.id, o);
  }
  fitGearLegs(parts, id => objects.get(id), undefined, skinSurroundings);
  return {objects, legs};
}
/** What the shader leaves out of a mesh, by the rule and the numbers it is given (skin-openings.ts). */
function leftOut(mesh) {
  if (!mesh.userData.pierced) return () => false;
  const shader = {uniforms: {}, vertexShader: '', fragmentShader: '#include <clipping_planes_fragment>'};
  mesh.material.onBeforeCompile(shader);
  const places = shader.uniforms.openingPlace.value,
    sizes = shader.uniforms.openingSize.value,
    [, below, facing] = /q\.y < -([\d.]+) \|\| q\.y > ([\d.]+)/.exec(shader.fragmentShader),
    [, limit] = /up > 0\.0 && q\.y > ([\w[\].]+)/.exec(shader.fragmentShader);
  return (p, n) =>
    places.some((m, i) => {
      const q = p.clone().applyMatrix4(m),
        up = n.clone().transformDirection(m).y,
        s = sizes[i];
      if (q.y < -below || q.y > facing || Math.abs(up) < 0.2) return false;
      if (up > 0 && q.y > (Number.isNaN(Number(limit)) ? s.w : Number(limit))) return false;
      const [dx, dz] = [Math.abs(q.x) - s.x + s.z, Math.abs(q.z) - s.y + s.z];
      return Math.hypot(Math.max(dx, 0), Math.max(dz, 0)) + Math.min(Math.max(dx, dz), 0) < s.z;
    });
}
/** Holes in the upper side over the legs, and what of a leg stands out of it in any position. */
function faults({objects, legs}) {
  const ray = new T.Raycaster(),
    down = new T.Vector3(0, -1, 0),
    skins = [...objects.values()].flatMap(o => o.children.filter(m => m instanceof T.Mesh)),
    out = new Map(skins.map(m => [m, leftOut(m)])),
    found = new Set(),
    v = new T.Vector3();
  const field = new SkinField(
      skins,
      new T.Matrix4().makeScale(1, -1, 1),
      new T.Box3(new T.Vector3(-15, -9, -15), new T.Vector3(15, 9, 15))
    ),
    normal = new T.Vector3(),
    /** Height of the upper side over a place; none on a side wall. */
    upper = (x, z) => {
      const y = field.over(x, z, -9, normal);
      return y === null || normal.y > -0.3 ? null : -y;
    };
  for (const [p, o, visual] of legs) {
    const bay = new T.Box3().setFromObject(visual.getObjectByName('GearBay'), true);
    for (let i = 0; i <= 12; i++)
      for (let k = 0; k <= 20; k++) {
        ray.set(
          new T.Vector3(
            T.MathUtils.lerp(bay.min.x, bay.max.x, i / 12),
            20,
            T.MathUtils.lerp(bay.min.z, bay.max.z, k / 20)
          ),
          down
        );
        const [hit] = ray.intersectObjects(skins, false);
        if (hit && out.get(hit.object)(hit.object.worldToLocal(hit.point.clone()), hit.face.normal))
          found.add('a hole in the upper skin over ' + p.type);
      }
    for (const pose of [1, 0.6, 0.5, 0.4, 0.3, 0.2, 0.01]) {
      setGearLeg(o, pose);
      poseGearLeg(o);
      o.updateMatrixWorld(true);
      visual.traverse(m => {
        if (!(m instanceof T.Mesh)) return;
        let shown = true,
          piece = '';
        for (let n = m; n && n !== o; n = n.parent) {
          shown &&= n.visible;
          if (/^Gear/.test(n.name)) piece = n.name;
        }
        if (!shown || /GearDoor|GearPanel/.test(piece)) return;
        const at = m.geometry.getAttribute('position'),
          index = m.geometry.getIndex();
        // The roof of the bay is flat between its corners.
        if (pose === 1 && piece === 'GearBay')
          for (let i = 0; i < index.count; i += 3) {
            v.set(0, 0, 0);
            for (let k = 0; k < 3; k++) v.add(new T.Vector3().fromBufferAttribute(at, index.getX(i + k)));
            v.divideScalar(3).applyMatrix4(m.matrixWorld);
            const top = upper(v.x, v.z);
            if (top !== null && v.y > top + 0.02)
              found.add(`the roof of the bay of ${p.type} comes through the upper skin`);
          }
        for (let i = 0; i < at.count; i += Math.max(1, Math.floor(at.count / 400))) {
          v.fromBufferAttribute(at, i).applyMatrix4(m.matrixWorld);
          const top = upper(v.x, v.z);
          if (top !== null && v.y > top + 0.02)
            found.add(`${piece} of ${p.type} comes through the upper skin`);
        }
      });
    }
  }
  return [...found];
}
/** The craft with a pair of such legs, or a nose leg, under its wings or its body. */
function standing(type, mothers, x, z) {
  const craft = completeShapes(mothers),
    ray = new T.Raycaster(),
    sides = x ? [1, -1] : [1];
  return [
    ...craft,
    ...sides.map((side, i) => {
      const mother = craft[craft.length > 1 ? i + 1 : 0],
        under = buildSkin(mother.shape, {}, 0).map(({geometry}) => {
          const m = new T.Mesh(geometry, new T.MeshBasicMaterial({side: T.DoubleSide}));
          m.position.fromArray(mother.p);
          m.rotation.set(...mother.r);
          m.updateMatrixWorld(true);
          return m;
        });
      // (Not on the seam along the belly.)
      ray.set(new T.Vector3(side * x + 1e-3, -20, z + 1e-3), new T.Vector3(0, 1, 0));
      const seat = ray.intersectObjects(under)[0].point.y,
        leg = part(type, [side * x, seat - spec(part(type)).leg.reach, z]);
      leg.parent = mother.id;
      return leg;
    })
  ];
}
const thinWings = (type, root, thick, back = spec(part(type)).leg.fold === 'forward' ? 0.25 : 0.05) => {
  const hull = body(0.8, 0.8, Math.min(20, 3 * root)),
    wings = [1, -1].map(side => ({...wing(root, thick, side), parent: hull.id}));
  // (A leg that folds ahead stands farther back, as one would put it.)
  return standing(type, [hull, ...wings], 0.4 + 0.75 * root, -back * root);
};
for (const type of LEGS)
  test(`${type} in thin wings: the upper skin stays whole and closed over it`, async () => {
    const reach = spec(part(type)).leg.reach;
    for (const root of [4 * reach, 6 * reach])
      for (const thick of [0.05, 0.08, 0.13])
        for (const lod of [0, 2])
          assert.deepEqual(
            faults(await drawn(thinWings(type, root, thick), lod)),
            [],
            `root ${root.toFixed(1)} m, ${100 * thick} % thick, level ${lod}`
          );
  });
for (const type of LEGS)
  test(`${type} in a flat body: the upper skin stays whole and closed over it`, async () => {
    const reach = spec(part(type)).leg.reach;
    for (const high of [0.6, 0.9, 1.3])
      assert.deepEqual(
        faults(await drawn(standing(type, [body(2 * high * reach, high * reach, 9 * reach)], 0, 0), 0)),
        [],
        `${(high * reach).toFixed(2)} m high`
      );
  });
for (const kind of ['sport-jet', 'regional-twin', 'heavy-lifter'])
  test(`${kind}: no leg comes through the upper skin`, async () => {
    for (const lod of [0, 2]) assert.deepEqual(faults(await drawn(preset(kind), lod)), [], 'level ' + lod);
  });
test('the workshop hears of a leg that has no room, and not of one that has', async () => {
  const {gearRoom} = await import('../dist/gear-room.js'),
    room = (type, root, thick, back) => {
      const parts = thinWings(type, root, thick, back);
      return gearRoom(parts.at(-1), parts);
    };
  for (const type of LEGS) {
    const {reach} = spec(part(type)).leg,
      thin = room(type, 4 * reach, 0.04),
      hull = standing(type, [body(5.8, 5.8, 18)], 0, 0),
      // (The bogie of a body goes straight up, between frames that no wing has.)
      thick =
        PARTS[type].leg.fold === 'up'
          ? gearRoom(hull.at(-1), hull)
          : room(type, Math.min(15, 9 * reach), 0.2, 0.05);
    assert.ok(thin.over > 0.04 && thin.humps.length > 0, type + ' in a thin wing');
    assert.deepEqual({...thick}, {humps: [], over: 0, beside: false}, type + ' in a thick one');
  }
  // On the very edge of a wing it folds out into the air.
  const parts = thinWings('gearMainLight', 3, 0.1);
  for (const p of parts) if (p.type === 'gearMainLight') p.p[2] += 1.1;
  assert.equal(gearRoom(parts.at(-1), parts).beside, true);
  for (const kind of ['sport-jet', 'regional-twin', 'heavy-lifter']) {
    const craft = preset(kind);
    for (const p of craft)
      if (spec(p).leg) {
        const {over, beside} = gearRoom(p, craft, skinSurroundings);
        assert.deepEqual({over, beside}, {over: 0, beside: false}, kind);
      }
  }
});
test('a leg without room is told what helps, and that helps; where nothing does, no warning is made of it', async () => {
  const {gearRoom} = await import('../dist/gear-room.js'),
    {gearCure, gearCureWords} = await import('../dist/gear-cure.js'),
    {reshape} = await import('../dist/reshape.js'),
    seen = new Set();
  for (const type of LEGS.filter(t => PARTS[t].leg.fold !== 'up')) {
    const {reach} = spec(part(type)).leg;
    for (const share of [2, 4, 6, 9])
      for (const thick of [0.05, 0.1, 0.16]) {
        const parts = thinWings(type, Math.min(15, share * reach), thick, 0.05),
          leg = parts.at(-1),
          {over, beside} = gearRoom(leg, parts);
        if (!over && !beside) continue;
        const cure = gearCure(leg, parts),
          {text, helps} = gearCureWords(cure),
          wing = parts.find(p => p.id === leg.parent);
        assert.equal(cure.now, thick);
        if (cure.thick !== undefined) {
          assert.ok(cure.thick > thick && cure.thick <= 0.2, 'a thickness that can be set');
          assert.match(text, new RegExp(`厚さ ${Math.round(100 * cure.thick)}%`));
          if (cure.inward === undefined) {
            seen.add('thick');
            // Done as it says, it fits.
            const next = reshape(parts, wing.id, {...wing.shape, thick: [cure.thick, cure.thick]}),
              now = gearRoom(
                next.find(p => p.id === leg.id),
                next
              );
            assert.deepEqual([now.over, now.beside], [0, false], `${type} ${share} ${thick}`);
          } else seen.add('both');
        } else if (cure.inward !== undefined) seen.add('inward');
        else if (cure.lighter) seen.add('lighter');
        else {
          seen.add('none');
          assert.match(text, /見た目だけ/);
        }
        assert.equal(helps, !/見た目だけ/.test(text));
      }
  }
  assert.ok(seen.has('thick') && seen.has('none'), [...seen].join());
});
