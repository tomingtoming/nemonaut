// Whether the sample craft are put together as things are: every part rests on what it is fastened to, and nothing that
// is carried under a shell comes through it. Judged on what is drawn: the light models and the skins of the shapes.
import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import * as T from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {preset, spec} from '../dist/catalog.js';
import {examples} from '../dist/examples.js';
import {payloadThroughShell, shellAbout, stowedLeg} from '../dist/enclosed.js';
import {isFolded} from '../dist/solar-wings.js';
import {buildSkin} from '../dist/shape-mesh.js';
import {feetOf} from '../dist/deck-contact.js';
import {stowPose} from '../dist/leg-stow.js';
import {Flight} from '../dist/core.js';
import {partRotation} from '../dist/part-frame.js';
import {bodySkin, shellSkin} from '../dist/shape-skin.js';
import {shellStack} from '../dist/shell-stack.js';
import {cutPetals, petalShroud, updatePetals} from '../dist/shroud-petals.js';

const parts = new URL('../dist/assets/parts/', import.meta.url),
  models = new Map();
/** The triangles of a part as drawn, in its own axes: nine numbers each. */
async function triangles(p) {
  const out = [],
    add = (geometry, matrix) => {
      const at = geometry.getAttribute('position'),
        index = geometry.index,
        v = new T.Vector3();
      for (let i = 0; i < (index ? index.count : at.count); i++) {
        v.fromBufferAttribute(at, index ? index.getX(i) : i);
        if (matrix) v.applyMatrix4(matrix);
        out.push(v.x, v.y, v.z);
      }
    };
  if (p.shape) {
    for (const {geometry} of buildSkin(p.shape, {}, 1)) add(geometry);
    return Float32Array.from(out);
  }
  const name = spec(p).model ?? p.type;
  if (!models.has(name)) {
    const file = ['.lod1.glb', '.glb'].map(end => new URL(name + end, parts)).find(existsSync);
    if (!file) models.set(name, null);
    else {
      const data = await readFile(file),
        {scene} = await new GLTFLoader().parseAsync(
          data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength),
          ''
        );
      scene.updateMatrixWorld(true);
      scene.traverse(o => o.isMesh && add(o.geometry, o.matrixWorld));
      models.set(name, Float32Array.from(out));
    }
  }
  return models.get(name);
}
const poseOf = p =>
  new T.Matrix4().compose(
    new T.Vector3(...p.p),
    new T.Quaternion().setFromEuler(new T.Euler(...p.r)),
    new T.Vector3(1, 1, 1)
  );
/** The least distance (m) between two sets of triangles; stops at the first pair nearer than `enough`. */
function gap(a, b, enough) {
  let best = Infinity;
  const p = new T.Vector3(),
    t = new T.Triangle(),
    near = new T.Vector3(),
    box = new T.Box3().setFromArray(b);
  const triangleBoxes = [];
  const other = new T.Box3().setFromArray(a).expandByScalar(0.5),
    near9 = [];
  for (let i = 0; i < b.length; i += 9) {
    const own = new T.Box3().setFromArray(b.subarray(i, i + 9));
    if (!own.intersectsBox(other)) continue;
    triangleBoxes.push(own);
    near9.push(i);
  }
  for (let i = 0; i < a.length; i += 3) {
    p.set(a[i], a[i + 1], a[i + 2]);
    if (box.distanceToPoint(p) >= best) continue;
    for (const [k, own] of triangleBoxes.entries()) {
      if (own.distanceToPoint(p) >= best) continue;
      const j = near9[k];
      t.a.set(b[j], b[j + 1], b[j + 2]);
      t.b.set(b[j + 3], b[j + 4], b[j + 5]);
      t.c.set(b[j + 6], b[j + 7], b[j + 8]);
      best = Math.min(best, t.closestPointToPoint(p, near).distanceTo(p));
      if (best < enough) return best;
    }
  }
  return best;
}
const moved = (list, m) => {
  const v = new T.Vector3(),
    out = new Float32Array(list.length);
  for (let i = 0; i < list.length; i += 3)
    v.set(list[i], list[i + 1], list[i + 2])
      .applyMatrix4(m)
      .toArray(out, i);
  return out;
};
const TOUCH = 0.05,
  /** An engine hangs from its bolts under the heat blanket of the stage above; a decoupler's clamps stand in a gap. */
  BOLTS = 0.07;
test('every part of every sample rests on another one, on that it is fastened to or on a neighbour', async () => {
  const loose = [];
  for (const kind of Object.keys(examples)) {
    const craft = preset(kind),
      drawn = new Map();
    for (const p of craft) {
      const list = await triangles(p);
      if (list?.length) drawn.set(p.id, moved(list, poseOf(p)));
    }
    for (const p of craft) {
      const own = drawn.get(p.id);
      // (A rover's wheel hangs on arms that its suspension bends: tests/surface-hero.test.mjs.)
      if (!p.parent || !own || p.type === 'roverWheel') continue;
      const enough = spec(p).thrust || spec(p).decoupler ? BOLTS : TOUCH;
      let least = Infinity;
      // First what it is fastened to, then the others: not what hangs on it.
      const below = new Set([p.id]);
      for (const q of craft) if (below.has(q.parent)) below.add(q.id);
      const others = craft.filter(q => !below.has(q.id) && drawn.has(q.id));
      others.sort((a, b) => Number(b.id === p.parent) - Number(a.id === p.parent));
      for (const q of others) {
        const near = new T.Box3().setFromArray(drawn.get(q.id)).expandByScalar(enough);
        if (!near.intersectsBox(new T.Box3().setFromArray(own)) && q.id !== p.parent) continue;
        least = Math.min(least, gap(own, drawn.get(q.id), enough), gap(drawn.get(q.id), own, enough));
        if (least < enough) break;
      }
      if (least >= enough) loose.push(`${kind}: ${p.type} ${least.toFixed(3)} m off everything`);
    }
  }
  assert.deepEqual(loose, []);
});
test('what is carried under a shell stays inside it', async () => {
  const through = [];
  for (const kind of Object.keys(examples)) {
    const craft = preset(kind);
    for (const p of craft) {
      const list = await triangles(p);
      // (A folded solar wing is drawn folded: solar-wing-visual.ts.)
      // (Nor is a wall of a shroud, whose own plate stays behind: shroud-petals.ts.)
      if (!list?.length || isFolded(p) || shellStack(craft, p).length > 1) continue;
      const out = payloadThroughShell(craft, p, moved(list, stowPose(p, stowedLeg(craft, p) ? 1 : 0)));
      if (out > 0.01) through.push(`${kind}: ${p.type} ${out.toFixed(2)} m through its shell`);
    }
  }
  assert.deepEqual(through, []);
});
test('the legs under a shroud are folded, and stay so until it has drawn off them', () => {
  const craft = preset('moon-expedition'),
    legs = craft.filter(p => spec(p).landingLeg),
    shroud = craft.filter(p => craft.some(q => spec(q).landingLeg) && shellStack(craft, p).length > 1),
    held = drop =>
      shellAbout(
        {
          pos: new T.Vector3(),
          q: new T.Quaternion(),
          detached: [{parts: shroud, pos: new T.Vector3(0, -drop, 0), q: new T.Quaternion()}]
        },
        legs[0]
      );
  assert.ok(legs.length === 4 && shroud.length === 2 && legs.every(p => stowedLeg(craft, p)));
  assert.deepEqual([0, 0.5, 2].map(held), [true, true, false]);
});
test('the shroud opens in petals as the lander leaves it, and they pass through nothing of it', () => {
  const craft = preset('moon-expedition'),
    f = new Flight(craft, 'orbit'),
    pose = p => new T.Matrix4().compose(new T.Vector3(...p.p), partRotation(p), new T.Vector3(1, 1, 1)),
    whole = v => new T.Matrix4().compose(v.pos, v.q, new T.Vector3(1, 1, 1)),
    point = new T.Vector3();
  try {
    assert.ok(craft.every(p => !petalShroud(craft, p)));
    for (let i = 0; i < 3; i++) f.stageNext();
    f.throttle = 0;
    const spent = f.detached.find(v => v.parts.some(p => petalShroud(v.parts, p))),
      shroud = spent.parts.filter(p => petalShroud(spent.parts, p)),
      start = f.universalTime,
      leg = f.parts.find(p => spec(p).landingLeg),
      // The ship: its bodies, the boxes of what stands on them, the legs folded or on their way out.
      solids = share =>
        f.parts.flatMap(p => {
          if (p.shape?.kind === 'body') return [{at: pose(p), skin: bodySkin(p.shape)}];
          if (p.shape?.kind === 'shell') return [{at: pose(p), skin: shellSkin(p.shape)}];
          const boxes = spec(p).landingLeg
            ? spec(p).collisionBoxes
            : p.type === 'escapeTower'
              ? []
              : [{center: [0, 0, 0], size: spec(p).size}];
          return boxes.map(b => ({
            at: pose(p)
              .multiply(stowPose(p, share))
              .multiply(new T.Matrix4().makeTranslation(...b.center))
              .multiply(new T.Matrix4().makeRotationFromEuler(new T.Euler(...(b.rotation ?? [0, 0, 0])))),
            box: b.size,
            type: p.type
          }));
        }),
      walls = shroud.map(p => {
        const o = new T.Group();
        for (const {geometry} of buildSkin(p.shape, {}, 2)) o.add(new T.Mesh(geometry));
        cutPetals(o, p, petalShroud(spent.parts, p));
        assert.equal(o.userData.petals.length, 4);
        return {o, p};
      });
    assert.equal(walls.length, 2);
    let share = 1;
    let through = [];
    for (let i = 0; i < 6 * 120; i++) {
      if (i % 12 === 0) {
        if (!shellAbout(f, leg)) share = Math.max(0, share - 0.1 / 1.6);
        const solid = solids(share * share * (3 - 2 * share)).map(s => ({...s, back: s.at.clone().invert()}));
        for (const {o, p} of walls) {
          updatePetals(o, f.universalTime, false);
          o.updateMatrixWorld(true);
          const toShip = whole(f).invert().multiply(whole(spent)).multiply(pose(p));
          for (const petal of o.userData.petals)
            petal.traverse(m => {
              if (!(m instanceof T.Mesh)) return;
              const at = m.geometry.getAttribute('position');
              for (let k = 0; k < at.count; k += 5)
                for (const s of solid) {
                  point.fromBufferAttribute(at, k).applyMatrix4(m.matrixWorld).applyMatrix4(toShip);
                  point.applyMatrix4(s.back);
                  const deep = s.box
                    ? Math.min(...['x', 'y', 'z'].map((c, j) => s.box[j] / 2 - Math.abs(point[c])))
                    : Math.min(s.skin.size[1] / 2 - Math.abs(point.y), -s.skin.locate(point).out);
                  if (deep > 0.03)
                    through.push(
                      `${(f.universalTime - start).toFixed(1)} s: ${s.type ?? 'hull'} ${deep.toFixed(2)} m`
                    );
                }
            });
        }
      }
      f.step(1 / 120);
    }
    assert.deepEqual(through.slice(0, 5), []);
    assert.equal(share, 0, 'the legs are out after six seconds');
  } finally {
    f.dispose();
  }
});
test('no sample hangs over the floor of its hall, and the lander stands on its pads', async () => {
  const lowest = async craft => {
    let least = [Infinity, ''];
    for (const p of craft) {
      const list = await triangles(p);
      if (!list?.length) continue;
      const own = new T.Box3().setFromArray(moved(list, poseOf(p))).min.y;
      if (own < least[0]) least = [own, p.type];
    }
    return least;
  };
  for (const kind of Object.keys(examples)) {
    const [height, type] = await lowest(preset(kind));
    assert.ok(height < 0.1, `${kind} hangs ${height.toFixed(2)} m up on its ${type}`);
  }
  // The bell of its engine stays clear of the ground.
  const ship = preset('moon-lander'),
    pads = await lowest(ship.filter(p => spec(p).landingLeg)),
    rest = await lowest(ship.filter(p => !spec(p).landingLeg));
  assert.ok(
    rest[0] > pads[0] + 0.1,
    `${rest[1]} at ${rest[0].toFixed(2)} m, the pads at ${pads[0].toFixed(2)} m`
  );
});

test('the wheels of every sample aircraft stand on one plane', () => {
  for (const kind of ['sport-jet', 'regional-twin', 'heavy-lifter']) {
    const heights = feetOf(preset(kind)).map(f => f.y);
    assert.ok(heights.length >= 3, kind);
    assert.ok(Math.max(...heights) - Math.min(...heights) < 0.002, `${kind}: ${heights}`);
  }
});
