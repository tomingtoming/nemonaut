import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {CraftBuilder, body, round} from '../dist/craft-builder.js';
import {preset, spec} from '../dist/catalog.js';
import '../dist/sample-craft.js';
import {examples} from '../dist/examples.js';
import {
  beamsOf,
  enginesHidden,
  holdsUp,
  padFaces,
  standKind,
  underside,
  STAND_HEIGHT
} from '../dist/craft-stand.js';
import {partRotation, vesselPointToPart} from '../dist/part-frame.js';
import {bodySkin} from '../dist/shape-skin.js';
import {coveredOn} from '../dist/pad-room.js';
import {craftDress, fitted} from '../dist/craft-livery.js';
import {liveryScheme} from '../dist/livery-schemes.js';
import {marksOf, paintWith} from '../dist/marks.js';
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
    // (Two more for a core between boosters that are held as well.)
    const most = id === 'booster-launcher' ? 6 : 4;
    assert.ok(posts.length <= most, `${id}: ${posts.length} posts`);
    if (posts.length < 3) assert.equal(id, 'docking');
    assert.ok(
      enginesHidden(parts, beams) < 0.05,
      `${id}: ${enginesHidden(parts, beams)} of an engine hidden`
    );
    // All of one thickness, and stout ones.
    assert.equal(new Set(posts.map(b => b.size[0].toFixed(3))).size, 1, id);
    assert.ok(posts[0].size[0] > 0.11, id);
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
test('a hull lies on a cradle all along its round, not on the edge of a flat block', () => {
  for (const id of ['research-sub', 'research-ship']) {
    const parts = partsOf(id),
      bodies = parts.filter(holdsUp),
      beams = beamsOf(parts, 'cradle', lowest(parts) - STAND_HEIGHT.cradle),
      pads = beams.filter(b => b.look === 'pad');
    assert.ok(pads.length >= 27, id);
    for (const b of pads) {
      // The middle of its upper face and both of its edges are within two centimetres of the skin.
      const q = new T.Quaternion().setFromEuler(new T.Euler(b.pitch ?? 0, b.turn ?? 0, b.lean ?? 0, 'YXZ'));
      for (const u of [-0.5, 0, 0.5]) {
        const at = new T.Vector3(u * b.size[0], b.size[1] / 2, 0)
            .applyQuaternion(q)
            .add(new T.Vector3(...b.at)),
          low = underside(bodies, at.x, at.z);
        assert.ok(low !== null && Math.abs(low - at.y) < 0.03, `${id}: ${low} ${at.y}`);
      }
    }
  }
});
/** What is written on a craft and stands on it, as the hall knows it. */
const wornBy = (parts, name) => {
  const dress = craftDress(parts, true, name),
    {kind} = liveryScheme(dress.livery.scheme);
  return {dress, details: fitted(parts, dress, kind === 'jet' || kind === 'transport' ? 'aircraft' : kind)};
};
test('no pad presses on the hatch of a tank, whatever its size', () => {
  let seen = 0;
  for (const wide of [1, 1.25, 1.5, 2, 2.5, 3.2])
    for (const long of [1.8, 2, 2.6, 4, 7]) {
      const c = new CraftBuilder('vab'),
        // (Without a pilot it is no craft yet, and nothing is laid out on it.)
        tank = c.join(c.root('probe', [0, 14, 0]), body(long, round(wide), round(wide), {use: 'tank'}));
      c.join(tank, 'engine');
      const parts = c.done(),
        p = parts.find(q => q.shape?.kind === 'body'),
        worn = wornBy(parts, 'Test'),
        hatches = (worn.details.get(p.id) ?? []).filter(d => d.kit?.kind === 'access');
      if (hatches.length) seen++;
      for (const b of hatches.length
        ? beamsOf(parts, 'launch', lowest(parts) - 0.75, coveredOn(parts, worn))
        : []) {
        const {
          y,
          theta,
          half: [halfW, halfH]
        } = hatches[0];
        if (b.look !== 'pad') continue;
        const at = vesselPointToPart(p, new T.Vector3(...b.at)),
          a = Math.atan2(at.x, at.z) - theta,
          aside = (Math.abs(Math.atan2(Math.sin(a), Math.cos(a))) * wide) / 2;
        assert.ok(
          Math.abs(at.y - y) > halfH + b.size[1] / 2 || aside > halfW + b.size[2] / 2,
          `a pad on the hatch of a tank ${wide} x ${long} m`
        );
      }
    }
  // (Some have no room for one between their rings and their fittings.)
  assert.ok(seen > 15, `${seen} of 30 tanks have a hatch`);
});
test('no pad of any sample lies on lettering, a window, a door or a fitting', () => {
  for (const [id, [title]] of Object.entries(examples)) {
    const parts = partsOf(id),
      kind = standKind(parts);
    if (kind !== 'launch' && kind !== 'cradle') continue;
    const covered = coveredOn(parts, wornBy(parts, title.split(' / ')[0])),
      beams = beamsOf(parts, kind, lowest(parts) - STAND_HEIGHT[kind], covered);
    for (const face of padFaces(beams, kind))
      for (const p of parts.filter(p => face.some(q => inside(p, q))))
        assert.ok(!covered(p, face), `${id}: a pad on something of ${p.type}`);
  }
});
test('a pad makes room for a mark that a player puts where it was', () => {
  const c = new CraftBuilder('vab'),
    tank = c.root(body(4, round(2), round(2), {use: 'cabin'}), [0, 10, 0]);
  c.join(tank, 'engine');
  const parts = c.done(),
    i = parts.findIndex(p => p.shape?.kind === 'body'),
    stand = ps => beamsOf(ps, 'launch', lowest(ps) - 0.75, coveredOn(ps, wornBy(ps, 'Test'))),
    pad = stand(parts).find(b => b.look === 'pad'),
    at = vesselPointToPart(parts[i], new T.Vector3(...pad.at)),
    mark = {
      kind: 'text',
      text: 'HELLO',
      at: [at.y, Math.atan2(at.x, at.z)],
      side: 1,
      turn: 0,
      size: 0.3,
      long: 1,
      ink: 4
    },
    marked = parts.map((p, k) => (k === i ? {...p, paint: paintWith(p.paint, [mark])} : p));
  assert.equal(marksOf(marked[i]).length, 1);
  const beams = stand(marked);
  assert.ok(beams.some(b => b.look === 'pad'));
  for (const b of beams)
    if (b.look === 'pad') assert.ok(Math.hypot(...b.at.map((v, k) => v - pad.at[k])) > 0.2);
});
test('no post ends under a fin, and a core between boosters is held too', () => {
  for (const id of ['fairing-launcher', 'crew-launcher', 'booster-launcher', 'moon-expedition']) {
    const parts = partsOf(id),
      beams = beamsOf(parts, 'launch', lowest(parts) - 0.75),
      fins = parts.filter(p => p.shape?.kind === 'wing');
    for (const b of beams.filter(q => q.look === 'paint'))
      for (let y = b.at[1] + b.size[1] / 2; y < 8; y += 0.05)
        assert.ok(!fins.some(p => inside(p, new T.Vector3(b.at[0], y, b.at[2]))), id);
    if (id === 'booster-launcher')
      assert.ok(beams.filter(b => b.look === 'pad' && Math.hypot(b.at[0], b.at[2]) < 1).length >= 2);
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
function* points({size, at, turn = 0, pitch = 0, lean = 0, round: disc}) {
  const q = new T.Quaternion().setFromEuler(new T.Euler(pitch, turn, lean, 'YXZ')),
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
