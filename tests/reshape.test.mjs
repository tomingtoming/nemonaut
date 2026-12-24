import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {nodes, nodePoint, nodeAxis, part, spec} from '../dist/catalog.js';
import {nodeConnection, nodePose} from '../dist/attachment-nodes.js';
import {definitionMount} from '../dist/surface-mount.js';
import {surfaceHitPose, nodePlacementRotation} from '../dist/placement-poses.js';
import {partPointToVessel, partRotation, vesselPointToPart} from '../dist/part-frame.js';
import {bodySkin, wingSkin} from '../dist/shape-skin.js';
import {sameShape} from '../dist/shape.js';
import {symmetricParts, symmetryCounterparts} from '../dist/symmetry-placement.js';
import {blendJoints, completeShapes, reshape, uprightShape} from '../dist/reshape.js';

const MM = 1e-3,
  round = (d, n = 2) => ({w: d, h: d, n}),
  body = (o = {}) => ({kind: 'body', length: 3, front: round(1.25), rear: round(1.25), use: 'tank', ...o}),
  wing = (o = {}) => ({
    kind: 'wing',
    span: 4,
    root: 2,
    tip: 1,
    sweep: 0.35,
    thick: [0.12, 0.1],
    camber: 0,
    hand: 1,
    tipStyle: 'round',
    fillet: 0.1,
    cuts: [],
    ...o
  }),
  FLAP = {key: 'f', role: 'flap', from: 0.1, to: 0.5, chord: 0.25},
  AILERON = {key: 'a', role: 'aileron', from: 0.55, to: 0.95, chord: 0.25};
let serial = 0;
const makeId = () => 'p' + serial++;
const held = (type, shape) => ({type, shape});
/** Joins a part's own node to a node of the parent, as the workshop does. */
function onNode(parts, what, parentId, parentNode, ownNode, symmetry = '1', axis = 'vessel') {
  const parent = parts.find(p => p.id === parentId),
    at = nodePose(parent, parentNode),
    rotation = nodePlacementRotation(what, at.normal, partRotation(parent)),
    own = nodes(what)[ownNode];
  // Turned end for end where the own node looks the same way as the parent's.
  if (new T.Vector3(...nodeAxis(own)).applyQuaternion(rotation).dot(at.normal) > 0.5)
    rotation.multiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(1, 0, 0), Math.PI));
  const pos = at.position.clone().sub(new T.Vector3(...nodePoint(own)).applyQuaternion(rotation));
  return [
    ...parts,
    ...symmetricParts(
      parts,
      what,
      {pos, q: rotation, parent: parentId, attachment: {mode: 'node', parentNode, ownNode}},
      symmetry,
      'vab',
      axis,
      makeId
    )
  ];
}
/** Puts a part on the parent's surface where a ray from the side meets it. */
function onSkin(parts, what, parentId, y, theta, symmetry = '1') {
  const parent = parts.find(p => p.id === parentId),
    skin = bodySkin(parent.shape),
    q = partRotation(parent),
    pose = surfaceHitPose(
      what,
      {...parent, position: new T.Vector3(...parent.p), rotation: q},
      partPointToVessel(parent, skin.point(y, theta).toArray()),
      skin.normal(y, theta).applyQuaternion(q)
    );
  return [
    ...parts,
    ...symmetricParts(
      parts,
      what,
      {...pose, parent: parentId, attachment: {mode: 'surface'}},
      symmetry,
      'vab',
      'parent',
      makeId
    )
  ];
}
const root = (shape = body()) => [{...part('shapedBody'), id: makeId(), shape, p: [0, 5, 0]}];
const touch = p => partPointToVessel(p, definitionMount(spec(p)).point.toArray());
/** Every node joint holds, and everything on a body's skin is as far from it as `depth` says. */
function assertTogether(parts, before) {
  for (const p of parts) {
    if (p.attachment?.mode !== 'node') continue;
    const c = nodeConnection(parts, p);
    assert.ok(c, 'joint of ' + p.type);
    const gap = nodePose(
      parts.find(q => q.id === c.parent),
      c.parentNode
    ).position.distanceTo(nodePose(p, c.ownNode).position);
    assert.ok(gap < MM);
  }
  for (const p of parts) {
    const old = before.find(q => q.id === p.id),
      parent = parts.find(q => q.id === p.parent),
      was = before.find(q => q.id === p.parent);
    if (!old || p.attachment?.mode !== 'surface' || parent?.shape?.kind !== 'body') continue;
    const out = (q, on) => bodySkin(on.shape).locate(vesselPointToPart(on, touch(q)));
    const a = out(old, was),
      b = out(p, parent);
    assert.ok(Math.abs(a.out - b.out) < MM, `${p.type}: ${a.out} then ${b.out}`);
    assert.ok(Math.abs(a.t - b.t) < 1e-3 || p.shape, p.type + ' keeps its height');
  }
  for (const p of parts) {
    if (p.shape?.kind !== 'cut') continue;
    // A control surface's hinge lies on its wing's, and both skins meet there.
    const w = parts.find(q => q.id === p.parent),
      s = (p.shape.from + p.shape.to) / 2,
      x = 1 - p.shape.chord,
      a = partPointToVessel(w, wingSkin(w.shape).point(s, x, 1).toArray()),
      b = partPointToVessel(p, wingSkin(p.shape).point(s, x, 1).toArray());
    assert.ok(a.distanceTo(b) < MM);
  }
}
const groups = parts => {
  const sets = new Map();
  for (const p of parts)
    if (p.symmetryGroup) sets.set(p.symmetryGroup, [...(sets.get(p.symmetryGroup) ?? []), p.id]);
  return [...sets.values()];
};
function assertSymmetric(parts) {
  for (const ids of groups(parts))
    assert.equal(symmetryCounterparts(parts, ids[0]).length, ids.length, 'counterparts still match');
}

test('a longer body pushes what stands beyond it and keeps what it stands on', () => {
  let parts = root();
  const id = parts[0].id;
  parts = onNode(parts, held('shapedBody', body()), id, 1, 0);
  const middle = parts[1].id;
  parts = onNode(parts, held('engine'), middle, 1, 0);
  const next = reshape(parts, middle, body({length: 5}));
  assertTogether(next, parts);
  assert.deepEqual(next[0].p, parts[0].p, 'the parent stays');
  assert.ok(Math.abs(next[1].p[1] - (parts[1].p[1] - 1)) < 1e-9);
  assert.ok(Math.abs(next[2].p[1] - (parts[2].p[1] - 2)) < 1e-9);
  // Holding the far end instead, the same craft stands 2 m higher.
  const up = reshape(parts, middle, body({length: 5}), {hold: 'rear'});
  assertTogether(up, parts);
  assert.ok(Math.abs(up[2].p[1] - parts[2].p[1]) < 1e-9 && Math.abs(up[0].p[1] - parts[0].p[1] - 2) < 1e-9);
});

test('fins on a body that becomes a cone keep their height, come in with the skin and lean with it', () => {
  let parts = root();
  parts = onSkin(parts, held('fin'), parts[0].id, -0.75, Math.PI / 2, '4');
  const next = reshape(parts, parts[0].id, body({front: round(0.7), length: 4}));
  assertTogether(next, parts);
  assertSymmetric(next);
  const skin = bodySkin(next[0].shape);
  for (const p of next.slice(1)) {
    const at = vesselPointToPart(next[0], touch(p)),
      inward = new T.Vector3(-1, 0, 0)
        .applyQuaternion(partRotation(p))
        .applyQuaternion(partRotation(next[0]).invert());
    assert.ok(inward.dot(skin.normal(at.y, skin.theta(at))) < -1 + 1e-6);
  }
});

test('engines hung under an end face go with that end', () => {
  let parts = root(body({rear: round(2.5), front: round(2.5)}));
  const [base] = parts,
    engine = {...part('engine'), id: makeId(), parent: base.id, attachment: {mode: 'surface'}};
  engine.p = [0.6, base.p[1] - 1.5 - spec(engine).size[1] / 2, 0];
  parts = [...parts, engine];
  const next = reshape(parts, base.id, body({rear: round(3), front: round(2), length: 6}));
  assert.ok(Math.abs(next[1].p[1] - (engine.p[1] - 1.5)) < 1e-9);
  assert.ok(Math.abs(next[1].p[0] - 0.6) < 1e-9);
});

test('a wing makes, moves and takes away the control surfaces of its cuts, on both sides', () => {
  let parts = root(body({length: 10}));
  const id = parts[0].id;
  parts = onSkin(parts, held('shapedWing', wing()), id, 0, Math.PI / 2, 'mirror');
  const [right, left] = parts.slice(1).map(p => p.id);
  parts = reshape(parts, right, wing({cuts: [FLAP, AILERON]}), {makeId});
  assert.equal(parts.length, 7);
  assertTogether(parts, parts);
  assertSymmetric(parts);
  const cuts = parts.filter(p => p.shape?.kind === 'cut');
  assert.equal(groups(cuts).length, 2, 'a pair of flaps and a pair of ailerons');
  assert.equal(parts.find(p => p.id === left).shape.hand, -parts.find(p => p.id === right).shape.hand);
  // A new span and sweep: the same surfaces, in their new places; the settings of a surface stay.
  parts.find(p => p.shape?.key === 'a').controlLimit = 0.5;
  const swept = reshape(parts, left, {...parts.find(p => p.id === left).shape, span: 6, sweep: 0.6});
  assert.deepEqual(
    swept.map(p => p.id),
    parts.map(p => p.id)
  );
  assertTogether(swept, parts);
  assertSymmetric(swept);
  assert.equal(swept.find(p => p.shape?.key === 'a').controlLimit, 0.5);
  // Edited by itself, a surface is changed in its wing, and in the other wing.
  const flap = swept.find(p => p.shape?.key === 'f'),
    wide = reshape(swept, flap.id, {...flap.shape, to: 0.54});
  assert.deepEqual(
    wide.filter(p => p.shape?.kind === 'wing').map(p => p.shape.cuts[0].to),
    [0.54, 0.54]
  );
  const bare = reshape(wide, right, {...wide.find(p => p.id === right).shape, cuts: []});
  assert.equal(bare.length, 3);
});

test('the skins of two tapering bodies share one slope at their joint, and part with it', () => {
  let parts = root(body({front: round(1), rear: round(1.6), length: 2}));
  const top = parts[0].id;
  parts = onNode(
    parts,
    held('shapedBody', body({front: round(1.6), rear: round(2.5), length: 3})),
    top,
    1,
    0
  );
  const joined = blendJoints(parts),
    [a, b] = joined.map(p => bodySkin(p.shape));
  assert.ok(joined[0].shape.slope.rear.w < -0.29 && joined[0].shape.slope.rear.w > -0.31);
  assert.ok(Math.abs(a.slopes.rear.w - b.slopes.front.w) < 1e-4);
  for (const theta of [0, 1, 2.5]) assert.ok(a.normal(-1, theta).distanceTo(b.normal(1.5, theta)) < 2e-3);
  assert.equal(blendJoints([joined[0]])[0].shape.slope, undefined, 'alone again');
  const creased = blendJoints([{...parts[0], shape: {...parts[0].shape, crease: {rear: true}}}, parts[1]]);
  assert.equal(creased[1].shape.slope, undefined);
  const stepped = blendJoints(reshape(parts, top, body({front: round(1), rear: round(1.5), length: 2})));
  assert.equal(stepped[1].shape.slope, undefined, 'no common section, no common slope');
});

test('an upside-down neighbour shares the slope with the sign of its own axes', () => {
  let parts = root(body({front: round(1), rear: round(1.6), length: 2}));
  // Its front end (wide) is joined to the rear of the first: turned end for end.
  parts = onNode(
    parts,
    held('shapedBody', body({front: round(2.5), rear: round(1.6), length: 3})),
    parts[0].id,
    1,
    1
  );
  const [a, b] = blendJoints(parts).map(p => p.shape.slope);
  assert.ok(a.rear.w < 0 && b.rear.w > 0 && Math.abs(a.rear.w + b.rear.w) < 1e-4);
});

test('a wing turned over for its side has its upper side up', () => {
  const down = new T.Quaternion().setFromEuler(new T.Euler(Math.PI / 2, 0, 0));
  assert.equal(uprightShape(wing(), down, new T.Vector3(0, 1, 0)).hand, -1);
  assert.equal(uprightShape(wing({hand: -1}), new T.Quaternion(), new T.Vector3(0, 0, 1)).hand, 1);
});

test('a refused change says why, and leaves the craft as it was', () => {
  const parts = root(),
    copy = structuredClone(parts);
  assert.throws(() => reshape(parts, parts[0].id, body({length: 90})), /長さ/);
  assert.throws(() => reshape(parts, parts[0].id, wing()), /種類/);
  assert.throws(
    () => reshape([...parts, {...part('tank'), id: 't', parent: parts[0].id}], 't', body()),
    /形/
  );
  assert.deepEqual(parts, copy);
});

// --- Random craft -----------------------------------------------------------------------------------------------
/** A small seeded generator (mulberry32): a failure can be run again. */
const random = seed => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
function randomBody(r, turned, own = {}) {
  const between = (a, b) => a + (b - a) * r(),
    section = () =>
      turned
        ? round(between(0.8, 2.5))
        : {w: between(0.8, 2.5), h: between(0.8, 2.5), n: r() < 0.5 ? 2 : between(2, 6)};
  return body({
    length: between(1, 6),
    front: section(),
    rear: section(),
    ...(!turned && r() < 0.4 && {shift: [between(-0.3, 0.3), between(-0.3, 0.3)]}),
    ...own
  });
}
const randomWing = r =>
  wing({
    span: 1 + 5 * r(),
    root: 1 + 2 * r(),
    tip: 0.4 + 0.6 * r(),
    sweep: -0.2 + r(),
    cuts: r() < 0.5 ? [AILERON] : r() < 0.5 ? [FLAP, AILERON] : []
  });
function randomCraft(r, turned) {
  let parts = root(randomBody(r, turned));
  for (let i = 0; i < 9 && parts.length < 60; i++) {
    const bodies = parts.filter(p => p.shape?.kind === 'body'),
      on = bodies[Math.floor(r() * bodies.length)],
      kind = r();
    try {
      if (kind < 0.35) parts = onNode(parts, held('shapedBody', randomBody(r, turned)), on.id, 1, 0);
      else if (kind < 0.45) parts = onNode(parts, held('tank'), on.id, 1, 0);
      else {
        const what =
            kind < 0.65
              ? held('fin')
              : kind < 0.8
                ? held('shapedWing', randomWing(r))
                : kind < 0.9
                  ? held(
                      'shapedBody',
                      randomBody(r, turned, {length: 1, front: round(0.6), rear: round(0.6)})
                    )
                  : held('solar'),
          half = on.shape.length / 2;
        parts = onSkin(
          parts,
          what,
          on.id,
          (r() - 0.5) * 1.6 * half,
          r() * 6.28,
          ['1', '2', '3', '4'][Math.floor(r() * 4)]
        );
      }
    } catch (e) {
      // The node is taken: another part next time.
      if (!/使用済み|接続/.test(e.message)) throw e;
    }
  }
  return completeShapes(parts, makeId);
}
test('whatever hangs together still does after any change: 150 random craft', () => {
  let changed = 0;
  for (let seed = 1; seed <= 150; seed++) {
    const r = random(seed),
      // Every other craft is of round bodies: only there do parts set round the axis stay a symmetric set.
      turned = seed % 2 === 0,
      parts = randomCraft(r, turned),
      shaped = parts.filter(p => p.shape && p.shape.kind !== 'cut'),
      target = shaped[Math.floor(r() * shaped.length)],
      shape =
        target.shape.kind === 'body' ? randomBody(r, turned) : {...randomWing(r), hand: target.shape.hand},
      next = reshape(parts, target.id, shape, {makeId}),
      say = ` (seed ${seed})`;
    changed++;
    try {
      assertTogether(next, parts);
      if (turned) assertSymmetric(parts);
      if (turned) assertSymmetric(next);
      // The part's own joint, and so everything on the parent's side of it, has not moved.
      const parent = next.find(p => p.id === target.parent);
      if (parent && !symmetryCounterparts(parts, target.id)[1])
        assert.ok(
          new T.Vector3(...parent.p).distanceTo(new T.Vector3(...parts.find(p => p.id === parent.id).p)) < MM
        );
      assert.equal(
        next.filter(p => p.attachment?.mode === 'free').length,
        parts.filter(p => p.attachment?.mode === 'free').length,
        'no joint came loose'
      );
      // There and back again.
      const back = reshape(next, target.id, target.shape, {makeId});
      for (const p of back) {
        const was = parts.find(q => q.id === p.id);
        if (!was) continue;
        assert.ok(new T.Vector3(...p.p).distanceTo(new T.Vector3(...was.p)) < 2 * MM, p.type);
        assert.ok(partRotation(p).angleTo(partRotation(was)) < 1e-3, p.type);
        assert.ok(sameShape(p.shape, was.shape));
      }
    } catch (e) {
      e.message += say;
      throw e;
    }
  }
  assert.equal(changed, 150);
});

test('the engines of a cluster stay on the plate of their skirt when it moves', () => {
  const node = {mode: 'node', parentNode: 1, ownNode: 0},
    skirt = {
      kind: 'shell',
      form: 'skirt',
      length: 0.8,
      front: {w: 2.5, h: 2.5, n: 2},
      rear: {w: 2.5, h: 2.5, n: 2},
      inset: 0.35
    },
    base = {id: 's', type: 'shapedShell', p: [0, 5, 0], r: [0, 0, 0], parent: null, stage: 0, shape: skirt},
    top = nodes({type: 'engineSeaSmall', shape: undefined})[0][1],
    plate = nodes(base)[1][1],
    engine = (id, x, attachment) => ({
      id,
      type: 'engineSeaSmall',
      p: [x, 5 + plate - top, 0],
      r: [0, 0, 0],
      parent: 's',
      stage: 0,
      attachment
    }),
    parts = [
      base,
      engine('m', 0, node),
      engine('a', 0.9, {mode: 'surface'}),
      engine('b', -0.9, {mode: 'surface'})
    ],
    next = reshape(parts, 's', {...skirt, inset: 0.9, length: 1.3}),
    y = id => next.find(p => p.id === id).p[1];
  assert.ok(Math.abs(y('m') - parts[1].p[1]) > 0.05, 'the plate has moved');
  for (const id of ['a', 'b']) assert.ok(Math.abs(y(id) - y('m')) < 1e-3, id);
});
