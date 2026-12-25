// The free nose with a flight deck (shape-cards.ts `deck`): whatever its sliders and handles make of it, nothing of what
// stands inside comes through the skin, and its glass and frames follow the skin.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import * as T from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import '../dist/sample-craft.js';
import {preset} from '../dist/catalog.js';
import {SHAPE_CARDS} from '../dist/shape-cards.js';
import {HERO_FINISHES} from '../dist/hero-finishes.js';
import {validateShape} from '../dist/shape-check.js';
import {bodySkin} from '../dist/shape-skin.js';
import {buildSkin} from '../dist/shape-mesh.js';
import {ZONE} from '../dist/skin-grid.js';
import {deckPlace, deckPlan} from '../dist/skin-flightdeck.js';

/** Frames and wipers, the walls down to the panes, dark panes, the room. */
const OWN = new Set([39, ZONE.cove, ZONE.deck, ZONE.inside]);
const card = SHAPE_CARDS.find(c => c.id === 'deck').shape,
  models = new Map();
/** The outermost points of a deck's model as it is exported, slice by slice in 24 directions, in the axes of a body. */
async function outside(name, level) {
  const key = name + level;
  if (models.has(key)) return models.get(key);
  const data = await readFile(new URL(`../dist/assets/parts/${name}${level}.glb`, import.meta.url)),
    {scene} = await new GLTFLoader().parseAsync(
      data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength),
      ''
    ),
    most = new Map();
  scene.updateMatrixWorld(true);
  scene.traverse(o => {
    if (!o.isMesh) return;
    const at = o.geometry.getAttribute('position');
    for (let i = 0; i < at.count; i++) {
      const v = new T.Vector3().fromBufferAttribute(at, i).applyMatrix4(o.matrixWorld),
        p = new T.Vector3(-v.x, v.z, v.y);
      for (let k = 0; k < 24; k++) {
        const a = (k * Math.PI) / 12,
          slot = `${Math.round(p.y / 0.05)} ${k}`,
          reach = p.x * Math.sin(a) + (p.z + 0.35) * Math.cos(a);
        if (reach > (most.get(slot)?.reach ?? -Infinity)) most.set(slot, {reach, p});
      }
    }
  });
  const points = [...new Set([...most.values()].map(m => m.p))];
  models.set(key, points);
  return points;
}
/** How far the inside of a nose comes through its skin at most (m; negative: it stays in), or null without an inside. */
async function leak(shape) {
  const plan = deckPlan(shape),
    stand = plan && deckPlace(shape, plan);
  if (!stand) return null;
  const skin = bodySkin(shape);
  let most = -Infinity;
  for (const level of ['', '.lod1'])
    for (const q of await outside(stand.model ?? 'flight-deck', level)) {
      const p = q.clone().multiplyScalar(stand.scale).add(stand.at);
      most = Math.max(most, skin.locate(p).out, Math.abs(p.y) - skin.size[1] / 2);
    }
  return most;
}
/** Noses over all that the panel allows, the same ones every time. */
function* noses(count) {
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647,
    pick = list => list[Math.floor(random() * list.length)],
    between = (a, b) => a * (b / a) ** random();
  for (let i = 0; i < count; i++) {
    // Two in three such as somebody might want, the third as wild as the panel lets it be.
    const wild = i % 3 === 0;
    const w = pick([
        between(0.2, 0.9),
        between(0.9, 1.6),
        between(0.9, 1.6),
        between(1.6, 3.5),
        between(3.5, 10)
      ]),
      front = {
        w,
        h: Math.min(10, Math.max(0.2, w * (wild ? between(0.3, 3) : between(0.75, 1.3)))),
        n: pick([2, 2.1, 3, 5, 24])
      },
      side = Math.max(front.w, front.h),
      rear = {
        w: Math.min(10, Math.max(0.2, front.w * (wild ? between(0.3, 3) : between(0.75, 1.3)))),
        h: Math.min(10, Math.max(0.2, front.h * (wild ? between(0.5, 2) : between(0.9, 1.4)))),
        n: pick([2, 2.4, 6])
      },
      cap = {
        length: Math.min(18, side * (wild ? between(0.05, 4) : between(0.5, 3))),
        blunt: random(),
        droop: (random() - 0.5) * (wild ? 0.98 : 0.4)
      };
    yield {
      ...structuredClone(card),
      front,
      rear,
      shift: [wild ? (random() - 0.5) * 0.5 * w : 0, (random() - 0.5) * (wild ? 0.7 : 0.3) * front.h],
      caps: {front: cap},
      // One in four with a section more in between, waisted or swollen.
      ...(i % 4 === 1 && {
        sections: [
          {
            at: 0.3 + 0.5 * random(),
            w: Math.min(10, Math.max(0.2, front.w * between(0.6, 1.4))),
            h: Math.min(10, Math.max(0.2, front.h * between(0.6, 1.4))),
            n: 2.2
          }
        ]
      }),
      length: Math.min(20, cap.length + (wild ? between(0.06, 6) : side * between(0.4, 3)))
    };
  }
}
test('the nose straight from the library has a pilot, all of it inside the skin', async () => {
  const most = await leak(card);
  assert.ok(most !== null, 'one looks into it');
  assert.ok(most < -0.005, `${most.toFixed(3)} m outside`);
});
test('nothing inside a nose comes through its skin, however it is pulled', async () => {
  const wrong = [];
  let seen = 0,
    empty = 0;
  for (const cap of [0.3, 0.8, 1.35, 2, 3, 4])
    for (const k of [0.6, 0.9, 1, 1.25, 1.6, 2, 2.6, 4]) {
      const shape = structuredClone(card);
      for (const end of ['front', 'rear']) {
        shape[end].w *= k;
        shape[end].h *= k;
      }
      shape.caps.front.length = cap * Math.sqrt(k);
      shape.length = shape.caps.front.length + 1.25;
      validateShape(shape);
      const most = await leak(shape);
      if (most !== null && ++seen && most > -0.005) wrong.push(`x${k}, nose ${cap}: ${most.toFixed(2)}`);
    }
  assert.ok(seen > 30, `${seen} with a pilot`);
  for (const shape of noses(500)) {
    validateShape(shape);
    const most = await leak(shape);
    if (most === null) empty++;
    else if (++seen && most > -0.005)
      wrong.push(
        `${JSON.stringify([shape.front, shape.rear, shape.caps, shape.length])}: ${most.toFixed(2)}`
      );
  }
  assert.ok(seen > 150 && empty > 50, `${seen} with a pilot, ${empty} with dark panes`);
  assert.deepEqual(wrong.slice(0, 5), [], `${wrong.length} of ${seen}`);
});
/** How far (m) a point is from the skin, above 0 outside: by the nearest place found, not along the section's plane. */
function off(skin, p) {
  const {out} = skin.locate(p);
  if (Math.abs(out) < 0.04) return out;
  let [y, a] = [p.y, skin.theta(p)],
    near = Math.abs(out);
  const q = new T.Vector3();
  for (let step = 0.3; step > 0.002; step *= 0.6)
    for (const dy of [-1, 0, 1])
      for (const da of [-1, 0, 1]) {
        const [v, b] = [y + dy * step * Math.min(1, near), a + da * step],
          d = skin.point(v, b, q).distanceTo(p);
        if (d < near) [y, a, near] = [v, b, d];
      }
  return Math.sign(out) * near;
}
test('glass, frames and the room behind them follow the skin of any nose', () => {
  const wrong = [];
  let glazed = 0;
  for (const shape of [card, ...noses(160)]) {
    const plan = deckPlan(shape);
    if (!plan) continue;
    const skin = bodySkin(shape),
      stand = deckPlace(shape, plan),
      say = (what, v) =>
        wrong.push(`${what} ${v} in ${JSON.stringify([shape.front, shape.rear, shape.caps, shape.length])}`);
    for (const lod of stand ? [0, 1] : [1, 2])
      for (const {role, geometry} of buildSkin(shape, stand && lod < 2 ? {glazed: true} : {}, lod)) {
        const at = geometry.getAttribute('position'),
          zone = geometry.getAttribute('tone');
        let most = -Infinity,
          deep = 0,
          where = '';
        for (let i = 0; i < at.count; i++) {
          const p = new T.Vector3().fromBufferAttribute(at, i);
          assert.ok(Number.isFinite(p.x + p.y + p.z), 'a place');
          // (What else a body has on its skin is not of this test.)
          if (
            role !== 'glass' &&
            (!OWN.has(zone.getX(i)) ||
              Math.abs(p.y - plan.feature.y) > plan.feature.halfH + 0.1 ||
              p.z < plan.sill - 0.1)
          )
            continue;
          if (Math.abs(p.y) > skin.size[1] / 2 - 0.01) continue;
          const out = off(skin, p);
          if (out > most) {
            most = out;
            where = `zone ${zone?.getX(i)} at ${p.toArray().map(v => v.toFixed(2))}, detail ${lod}`;
          }
          deep = Math.min(deep, out);
        }
        if (role === 'glass') {
          glazed++;
          if (most > -0.003) say('glass outside', most.toFixed(3));
          if (deep < -0.35) say('glass too deep', deep.toFixed(3));
        } else if (most > 0.04) say(`${role} outside, ${where}`, most.toFixed(3));
      }
  }
  assert.ok(glazed > 40, `${glazed} glazed`);
  assert.deepEqual(wrong.slice(0, 6), [], `${wrong.length}`);
});
test('the two airliners keep their pair of pilots', async () => {
  for (const name of ['heavy-lifter', 'regional-twin']) {
    const {shape} = preset(name).find(p => p.shape?.use === 'cabin' && p.shape.caps?.front);
    assert.equal(deckPlace(shape, deckPlan(shape)).model, 'flight-deck');
    assert.ok((await leak(shape)) < -0.005, name);
  }
});

/** What belongs inside: people, their clothes, lit screens, padding. */
const INSIDE = new Set(
  ['face', 'faceDeep', 'hair', 'suit', 'shirt', 'navy', 'overall', 'screen', 'fabric'].map(name =>
    HERO_FINISHES.findIndex(f => f[0] === name)
  )
);
test('people and screens of the cabins that have one size are shut in all round, glass included', async () => {
  for (const name of [
    'bowResearch',
    'wheelhouse',
    'cockpitFighter',
    'capsule',
    'capsuleEarly',
    'capsuleWide'
  ]) {
    const data = await readFile(new URL(`../dist/assets/parts/${name}.glb`, import.meta.url)),
      {scene} = await new GLTFLoader().parseAsync(
        data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength),
        ''
      ),
      meshes = [],
      inside = [];
    scene.updateMatrixWorld(true);
    scene.traverse(o => {
      if (!o.isMesh) return;
      o.material.side = T.DoubleSide;
      meshes.push(o);
      const at = o.geometry.getAttribute('position'),
        tone = o.geometry.getAttribute('_tone');
      for (let i = 0; i < at.count; i++)
        if (
          o.material.name === 'Hero hardware' &&
          INSIDE.has(Math.round(tone.normalized ? tone.getZ(i) * 255 : tone.getZ(i)))
        )
          inside.push(new T.Vector3().fromBufferAttribute(at, i).applyMatrix4(o.matrixWorld));
    });
    assert.ok(inside.length > 100, `${name}: ${inside.length} points inside`);
    const middle = new T.Box3().setFromPoints(inside).getCenter(new T.Vector3()),
      // The outermost in many directions, those most likely to be out.
      far = new Set();
    for (let k = 0; k < 40; k++) {
      const up = 1 - (2 * k + 1) / 40,
        way = new T.Vector3(Math.cos(k * 2.4), 0, Math.sin(k * 2.4))
          .multiplyScalar(Math.sqrt(1 - up * up))
          .setY(up);
      far.add(inside.reduce((a, b) => (b.dot(way) > a.dot(way) ? b : a)));
    }
    const ray = new T.Raycaster();
    for (const p of far) {
      const out = p.clone().sub(middle).normalize();
      // Away from the middle something stands before it: skin, frame or glass.
      ray.set(p.clone().addScaledVector(out, 1e-4), out);
      assert.ok(
        ray.intersectObjects(meshes, false).length > 0,
        `${name}: ${p.toArray().map(v => v.toFixed(2))} is bare`
      );
    }
  }
});
