import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {CraftBuilder, body, round} from '../dist/craft-builder.js';
import {preset, spec} from '../dist/catalog.js';
import '../dist/sample-craft.js';
import {examples} from '../dist/examples.js';
import {beamsOf, enginesHidden, standKind, STAND_HEIGHT} from '../dist/craft-stand.js';
import {partRotation, vesselPointToPart} from '../dist/part-frame.js';
import {bodySkin} from '../dist/shape-skin.js';
import {workshopLayout} from '../dist/workshop-layout.js';

const half = p => {
  const e = new T.Matrix4().makeRotationFromQuaternion(partRotation(p)).elements,
    s = spec(p).size;
  return (Math.abs(e[1]) * s[0] + Math.abs(e[5]) * s[1] + Math.abs(e[9]) * s[2]) / 2;
};
const lowest = parts => Math.min(...parts.map(p => p.p[1] - half(p)));
const partsOf = id => {
  const made = preset(id);
  return made.parts ?? made;
};
test('every sample stands on something: wheels and legs, a launch stand, or a cradle', () => {
  const kinds = {
    'sport-jet': 'own',
    'regional-twin': 'own',
    'heavy-lifter': 'own',
    'scout-rover': 'own',
    'moon-lander': 'own',
    'first-rocket': 'launch',
    'moon-expedition': 'launch',
    'fairing-launcher': 'launch',
    'research-ship': 'cradle',
    'research-sub': 'cradle'
  };
  for (const id of Object.keys(examples)) {
    const parts = partsOf(id),
      low = lowest(parts),
      kind = standKind(parts),
      beams = beamsOf(parts, kind, low - STAND_HEIGHT[kind]);
    if (kinds[id]) assert.equal(kind, kinds[id], id);
    if (kind === 'own') assert.equal(beams.length, 0, id);
    else assert.ok(beams.length >= 2, id);
    for (const {size, at} of beams) {
      assert.ok([...size, ...at].every(Number.isFinite) && size.every(v => v > 0), id);
      assert.ok(at[1] + size[1] / 2 > low - STAND_HEIGHT[kind], `${id}: nothing under the floor`);
    }
  }
});
test('a stand reaches from the floor to the craft, however high it was begun', () => {
  for (const id of ['first-rocket', 'research-ship']) {
    const parts = partsOf(id),
      kind = standKind(parts),
      top = deck => Math.max(...beamsOf(parts, kind, deck).map(b => b.at[1] + b.size[1] / 2));
    assert.ok(Math.abs(top(-3) - top(-1)) < 1e-6, id);
  }
});
test('nothing built, nothing under it', () => {
  assert.equal(standKind([]), 'none');
  assert.deepEqual(beamsOf([], 'cradle', 0), []);
});
test('the floor comes up to wheels, and goes down for a stand', () => {
  const box = y => new T.Box3(new T.Vector3(-1, y, -1), new T.Vector3(1, y + 3, 1));
  assert.equal(workshopLayout(box(3)).origin[1], 0);
  assert.ok(Math.abs(workshopLayout(box(3), 40, 1, 0, true).origin[1] - 2.8) < 1e-9);
  assert.ok(Math.abs(workshopLayout(box(-1), 40, 1, 0.75).origin[1] + 1.95) < 1e-9);
});

test('boosters are held all alike, and the core hangs on them', () => {
  const c = new CraftBuilder('vab'),
    core = c.root(body(6, round(2.5), round(2.5)), [0, 10, 0]),
    booster = c.place(core, body(4, round(2), round(2)), [2.6, 8, 0], {copies: '4'});
  for (const b of booster) c.join(b, 'engine');
  const parts = c.done(),
    beams = beamsOf(parts, 'launch', lowest(parts) - 2),
    pads = [0, 1, 2, 3].map(i => {
      const [x, z] = [2.6 * Math.cos((i * Math.PI) / 2), 2.6 * Math.sin((i * Math.PI) / 2)];
      return beams.filter(b => b.look === 'pad' && Math.hypot(b.at[0] - x, b.at[2] - z) < 1.1).length;
    });
  assert.deepEqual(pads, [1, 1, 1, 1]);
  assert.equal(beams.filter(b => b.round).length, 1);
});
test('a launch stand is three or four posts, none before an engine as the hall first shows the craft', () => {
  for (const id of Object.keys(examples)) {
    const parts = partsOf(id);
    if (standKind(parts) !== 'launch') continue;
    const beams = beamsOf(parts, 'launch', lowest(parts) - STAND_HEIGHT.launch),
      posts = beams.filter(b => b.look === 'paint' && !b.round);
    // (A lone capsule sits on a drum.)
    if (!posts.length) continue;
    assert.ok(posts.length <= 4, `${id}: ${posts.length} posts`);
    if (posts.length < 3) assert.equal(id, 'docking');
    assert.ok(
      enginesHidden(parts, beams) < 0.05,
      `${id}: ${enginesHidden(parts, beams)} of an engine hidden`
    );
    // All of one thickness, and stout ones.
    assert.equal(new Set(posts.map(b => b.size[0].toFixed(3))).size, 1, id);
    assert.ok(posts[0].size[0] > 0.13, id);
  }
});
test('a post before an engine is noticed, one behind it is not', () => {
  const c = new CraftBuilder('vab'),
    tank = c.root(body(4, round(1.25), round(1.25)), [0, 10, 0]);
  c.join(tank, 'engine');
  const parts = c.done(),
    post = side => ({size: [0.3, 6, 0.3], at: [side, lowest(parts), 1.3 * side], look: 'paint'});
  assert.ok(enginesHidden(parts, [post(1)]) > 0.15);
  assert.equal(enginesHidden(parts, [post(-1)]), 0);
});
test('the posts of a cradle end in heads that lie flat under their pads', () => {
  const parts = partsOf('research-sub'),
    beams = beamsOf(parts, 'cradle', lowest(parts) - STAND_HEIGHT.cradle),
    posts = beams.filter(b => b.look === 'paint');
  assert.ok(posts.length >= 4);
  for (const post of posts) {
    const near = b => Math.hypot(b.at[0] - post.at[0], b.at[2] - post.at[2]) < 0.12 && b.lean !== undefined,
      head = beams.find(b => near(b) && b.look === 'steel'),
      pad = beams.find(b => near(b) && b.look === 'pad');
    assert.ok(head && pad);
    assert.equal(head.lean, pad.lean);
    // The head's middle is the post's end, and its top is the pad's back.
    assert.ok(Math.abs(post.at[1] + post.size[1] / 2 - head.at[1]) < 1e-6);
    const gap = Math.hypot(...[0, 1, 2].map(i => head.at[i] - pad.at[i]));
    assert.ok(Math.abs(gap - (head.size[1] + pad.size[1]) / 2) < 1e-6);
  }
});
test('fittings all round the foot are passed: the arms go over or under them, or between', () => {
  const c = new CraftBuilder('vab'),
    tank = c.root(body(4, round(1.25), round(1.25)), [0, 10, 0]);
  c.join(tank, 'engine');
  for (const y of [8.4, 9.2]) c.mount(tank, 'rcs', [0.62, y, 0], [1, 0, 0], {copies: '4'});
  const parts = c.done(),
    posts = beamsOf(parts, 'launch', lowest(parts) - 2).filter(b => b.look === 'paint');
  assert.ok(posts.length >= 2);
});
/** Whether a point of the hall lies in a part, by its own shape: not by the boxes the stand is worked out with. */
function inside(p, at) {
  const v = vesselPointToPart(p, at),
    d = spec(p),
    {shape} = p,
    [w, h, l] = d.size;
  if (Math.abs(v.y) > h / 2) return false;
  if (shape?.kind === 'body') {
    const s = bodySkin(shape).at(v.y);
    return Math.abs((v.x - s.x) / (s.w / 2)) ** s.n + Math.abs((v.z - s.z) / (s.h / 2)) ** s.n < 1;
  }
  if (shape?.kind === 'shell' && shape.form !== 'fairing') {
    const r = T.MathUtils.lerp(shape.rear.w, shape.front.w, v.y / h + 0.5) / 2;
    return Math.hypot(v.x, v.z) < r;
  }
  if (d.stackDiameters) return Math.hypot(v.x, v.z) < Math.min(w, l) / 2;
  return Math.abs(v.x) < w / 2 && Math.abs(v.z) < l / 2;
}
const STEP = 0.05;
function* points({size, at, turn = 0, lean = 0, round: disc}) {
  const q = new T.Quaternion().setFromEuler(new T.Euler(0, turn, lean, 'YXZ')),
    n = size.map(s => Math.max(1, Math.ceil(s / STEP)));
  for (let i = 0; i <= n[0]; i++)
    for (let j = 0; j <= n[1]; j++)
      for (let k = 0; k <= n[2]; k++) {
        const v = new T.Vector3(i / n[0] - 0.5, j / n[1] - 0.5, k / n[2] - 0.5);
        if (disc && Math.hypot(v.x, v.z) > 0.5) continue;
        yield v
          .multiply(new T.Vector3(...size))
          .applyQuaternion(q)
          .add(new T.Vector3(...at));
      }
}
test('no beam of a stand touches a part of any sample but at its pads', () => {
  for (const id of Object.keys(examples)) {
    const parts = partsOf(id),
      kind = standKind(parts),
      low = lowest(parts);
    // As it is looked at, and as it hangs higher while it is built.
    for (const deck of [low - STAND_HEIGHT[kind], low - 2.5]) {
      const beams = beamsOf(parts, kind, deck);
      if (kind !== 'own')
        assert.ok(
          beams.some(b => b.look === 'pad'),
          `${id}: held`
        );
      for (const beam of beams) {
        const near = parts.filter(p => {
          const reach = Math.hypot(...spec(p).size) / 2 + Math.hypot(...beam.size) / 2;
          return Math.hypot(...p.p.map((v, i) => v - beam.at[i])) < reach;
        });
        for (const at of points(beam))
          for (const p of near)
            if (inside(p, at)) {
              const body =
                p.shape?.kind === 'body' ||
                p.shape?.kind === 'shell' ||
                !!spec(p).stackDiameters ||
                !!spec(p).heatShield;
              assert.ok(
                beam.look === 'pad' && body,
                `${id}: ${beam.look} in ${p.type} at ${at.toArray().map(v => v.toFixed(2))}`
              );
            }
      }
    }
  }
});
