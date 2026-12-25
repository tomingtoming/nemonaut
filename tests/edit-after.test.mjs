// Changing a craft that stands already: a tank thicker as a whole, a part put between two others, what a short pull on a wing
// means, and the marks of a shape that go with their part.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import * as T from 'three';
import ts from 'typescript';
import {CraftBuilder, body, oval, round} from '../dist/craft-builder.js';
import {preset, spec} from '../dist/catalog.js';
import {examples} from '../dist/examples.js';
import {nodeConnection, nodePose} from '../dist/attachment-nodes.js';
import {evenOut, girthFollowers, newSteps, withGirth} from '../dist/girth.js';
import {
  adapterFor,
  closeJoint,
  insertBetween,
  jointAt,
  openJoint,
  poseOnJoint
} from '../dist/insert-between.js';
import {neighbourAt} from '../dist/shape-neighbours.js';
import {reshape} from '../dist/reshape.js';
import {isShape, normalizeShape} from '../dist/shape.js';
import {SHAPE_CARDS} from '../dist/shape-cards.js';
import {slides, slideWay, steady} from '../dist/slide-way.js';
import {moveLinkedBranch, placeSymmetricBranch} from '../dist/symmetric-branch.js';

const tank = (length, d) => body(length, round(d), round(d), {use: 'tank'});
/** A capsule, two tanks, an engine: the upper tank is the first part. */
function stack() {
  const c = new CraftBuilder('vab'),
    upper = c.root(tank(2, 1.25), [0, 10, 0]),
    lower = c.join(upper, tank(3, 1.25)),
    engine = c.join(lower, 'engine');
  return {parts: c.done(), upper: upper.id, lower: lower.id, engine: engine.id};
}
const find = (parts, id) => parts.find(p => p.id === id),
  thicker = (parts, id, k) => {
    const shape = normalizeShape(withGirth(find(parts, id).shape, k));
    return reshape(parts, id, shape, {also: girthFollowers(parts, id, shape)});
  };
/** Every joint of a craft holds: nothing that hung on an end hangs in the air. */
const holds = parts => parts.filter(p => p.attachment?.mode === 'node').every(p => nodeConnection(parts, p));

test('a tank is made thicker by both ends at once; its long neighbour stays a tank, and the step is known', () => {
  const {parts, upper, lower} = stack(),
    made = thicker(parts, lower, 1.5),
    s = find(made, lower).shape;
  assert.equal(s.front.w, 1.875);
  assert.equal(s.rear.w, 1.875);
  assert.equal(s.length, 3);
  assert.deepEqual(find(made, upper).shape.rear, find(parts, upper).shape.rear);
  assert.ok(holds(made));
  // (Not at the engine, which stands on the flat foot of a stage as it is.)
  assert.deepEqual(newSteps(parts, made, lower), [{end: 'front', next: upper, even: true}]);
  assert.deepEqual(newSteps(parts, parts, lower), []);
});
test('a waist, a cone and a rounded nose keep their form', () => {
  for (const shape of [
    body(4, round(1), round(2)),
    body(3, oval(1.2, 0.8, 3), oval(1.2, 0.8, 3), {
      sections: [{at: 0.5, w: 0.8, h: 0.6, n: 2.5, shift: [0, 0.1]}]
    }),
    body(3, round(1.25), round(1.25), {caps: {front: {length: 1, blunt: 0.6, droop: 0.1}}})
  ]) {
    const k = 1.3,
      made = normalizeShape(withGirth(shape, k));
    assert.ok(isShape(made));
    const near = (a, b) => assert.ok(Math.abs(a - b) < 2e-3, `${a} ${b}`);
    near(made.front.w, shape.front.w * k);
    near(made.rear.h, shape.rear.h * k);
    for (const [i, q] of (shape.sections ?? []).entries()) {
      near(made.sections[i].w, q.w * k);
      near(made.sections[i].at, q.at);
    }
    if (shape.caps) {
      near(made.caps.front.length, k);
      // The barrel is as long as before.
      near(made.length - made.caps.front.length, shape.length - shape.caps.front.length);
    } else near(made.length, shape.length);
  }
});
test('a nose goes along whole, an adapter by the end that meets the tank', () => {
  const c = new CraftBuilder('vab'),
    t = c.root(tank(3, 1.25), [0, 10, 0]),
    nose = c.join(
      t,
      body(1.5, round(1.25), round(1.25), {caps: {front: {length: 1.1, blunt: 0.6, droop: 0}}}),
      {},
      0
    ),
    cone = c.join(t, body(0.8, round(1.25), round(1.875)));
  const parts = c.done(),
    made = thicker(parts, t.id, 1.2);
  assert.equal(find(made, nose.id).shape.rear.w, 1.5);
  assert.equal(find(made, nose.id).shape.front.w, 1.5);
  assert.equal(find(made, cone.id).shape.front.w, 1.5);
  assert.equal(find(made, cone.id).shape.rear.w, 1.875);
  assert.ok(holds(made));
  assert.deepEqual(newSteps(parts, made, t.id), []);
});
test('the step is closed by an adapter that fits both sides, or by the row beyond made as thick', () => {
  const {parts, upper, lower, engine} = stack(),
    made = thicker(parts, lower, 1.5),
    card = SHAPE_CARDS.find(c => c.id === 'adapter'),
    joint = jointAt(made, lower, 0),
    adapter = adapterFor(made, joint, card.shape, card.type),
    {parts: closed, ids} = insertBetween(made, joint, adapter);
  assert.equal(ids.length, 1);
  const put = find(closed, ids[0]);
  assert.equal(put.shape.front.w, 1.25);
  assert.equal(put.shape.rear.w, 1.875);
  assert.equal(put.parent, upper);
  assert.equal(find(closed, lower).parent, put.id);
  assert.ok(holds(closed));
  // Everything below has gone down by its length, and by nothing else.
  for (const id of [lower, engine])
    assert.ok(Math.abs(find(made, id).p[1] - find(closed, id).p[1] - put.shape.length) < 1e-6);
  const even = evenOut(made, lower, 'front');
  assert.equal(find(even, upper).shape.rear.w, 1.875);
  assert.equal(find(even, upper).shape.front.w, 1.875);
  assert.ok(holds(even));
});
test('a part goes into any joint of a stack, from above and from below, and into both of a pair of boosters', () => {
  const {parts, upper, lower} = stack();
  for (const joint of [jointAt(parts, upper, 1), jointAt(parts, lower, 0)]) {
    const q = new T.Quaternion(),
      held = {type: 'decoupler'},
      pos = poseOnJoint(parts, joint, held, 0, q),
      made = insertBetween(parts, joint, {...held, pos, q, own: 0});
    assert.equal(made.parts.length, parts.length + 1);
    assert.ok(holds(made.parts));
    assert.equal(neighbourAt(made.parts, find(made.parts, lower), 'front').part.id, made.ids[0]);
  }
  const twins = new CraftBuilder('vab'),
    core = twins.root(tank(8, 2), [0, 12, 0]),
    booster = twins.place(core, tank(3, 1.25), [2, 12, 0], {copies: '2'}),
    [first] = booster;
  for (const b of booster) twins.join(b, 'engine');
  const both = twins.done(),
    joint = jointAt(both, first.id, 1),
    q = new T.Quaternion(),
    held = {type: 'decoupler'},
    made = insertBetween(both, joint, {...held, pos: poseOnJoint(both, joint, held, 0, q), q, own: 0});
  assert.equal(made.ids.length, 2);
  assert.ok(holds(made.parts));
  const [a, b] = made.ids.map(id => find(made.parts, id));
  assert.equal(a.symmetryGroup, b.symmetryGroup);
  assert.ok(Math.abs(a.p[0] + b.p[0]) < 1e-6);
});
test('a piece that was laid aside goes into a joint as well', () => {
  const {parts, upper, lower} = stack(),
    joint = jointAt(parts, lower, 0),
    piece = new CraftBuilder('vab'),
    root = piece.root(tank(1, 1.25), [5, 3, 0]),
    branch = {rootId: root.id, parts: piece.done()},
    q = new T.Quaternion(),
    put = placeSymmetricBranch(
      openJoint(parts, joint),
      branch,
      {
        pos: poseOnJoint(parts, joint, branch.parts[0], 0, q),
        q,
        parent: upper,
        attachment: {mode: 'node', parentNode: 1, ownNode: 0}
      },
      '1',
      'vab'
    ),
    made = closeJoint(put.parts, joint, put.rootId);
  assert.ok(holds(made));
  assert.equal(find(made, lower).parent, put.rootId);
  assert.ok(Math.abs(find(parts, lower).p[1] - find(made, lower).p[1] - 1) < 1e-6);
  assert.ok(nodePose(find(made, put.rootId), 0));
});
test('a pull on the screen is a way along the body, a way round it, and what is left over is a way off', () => {
  // Seen from above: the body lies across the picture, the way round it goes into the picture.
  const flat = slideWay({x: 60, y: 4}, {x: 50, y: 0}, {x: 0, y: 1});
  assert.ok(Math.abs(flat.along - 1.2) < 0.08);
  assert.ok(Math.abs(flat.about) < 0.2);
  assert.ok(flat.left < 8);
  // Straight away from the body nothing explains it: the part comes off there.
  assert.ok(slideWay({x: 0, y: 150}, {x: 50, y: 0}, {x: 0, y: 1}).left > 140);
  // From the side both ways are seen, and nothing is left.
  assert.ok(slideWay({x: 40, y: 70}, {x: 50, y: 0}, {x: 0, y: 50}).left < 8);
  // A trembling hand moves nothing; a step is five centimetres.
  assert.equal(steady(0.1, 50, {free: false, fine: false}), 0);
  assert.equal(steady(0.32, 50, {free: false, fine: false}).toFixed(3), '0.300');
  assert.equal(steady(0.1, 50, {free: true, fine: false}), 0.1);
});
test('wings, wheels and fins slide, with their counterparts; what stands in a joint and what is cut from a wing do not', () => {
  for (const id of ['sport-jet', 'regional-twin', 'heavy-lifter', 'first-rocket']) {
    const made = preset(id),
      parts = made.parts ?? made;
    for (const p of parts.filter(q => spec(q).wing || spec(q).wheel)) {
      if (p.shape?.kind === 'cut') {
        assert.ok(!slides(p));
        continue;
      }
      if (!slides(p) || !p.symmetryGroup) continue;
      const parent = find(parts, p.parent),
        along = new T.Vector3(0, 0.1, 0).applyEuler(new T.Euler(...parent.r)),
        moved = moveLinkedBranch(
          parts,
          p.id,
          {
            position: new T.Vector3(...p.p).add(along).toArray(),
            rotation: [...p.r],
            parent: p.parent,
            attachment: {mode: 'surface'}
          },
          true
        );
      assert.equal(moved.alone, false, `${id}: ${p.type}`);
      assert.equal(moved.parts.length, parts.length);
      for (const q of parts.filter(q => q.symmetryGroup === p.symmetryGroup))
        assert.ok(
          Math.abs(new T.Vector3(...find(moved.parts, q.id).p).distanceTo(new T.Vector3(...q.p)) - 0.1) < 1e-6
        );
    }
  }
  assert.ok(Object.keys(examples).length > 10);
});
test('the marks of a shape go when its part is no longer selected, also in the frame in which they were to be drawn anew', async () => {
  const source = await readFile(new URL('../dist/shape-handles.js', import.meta.url), 'utf8'),
    {outputText} = ts.transpileModule(source, {
      compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022}
    }),
    drawn = [],
    three = T,
    stub = new Proxy(
      {},
      {
        get: (_, name) =>
          name === 'state'
            ? {parts: [], selected: null, mode: 'select', flight: null, atCenter: false, placing: null}
            : name === 'drawHandles'
              ? list => drawn.push(list.length)
              : name === 'painting' || name === 'sliding' || name === 'outlining'
                ? () => false
                : name === 'storageKey'
                  ? String
                  : name === 'SHAPE_LIMITS'
                    ? {}
                    : () => undefined
      }
    ),
    context = vm.createContext({
      exports: {},
      require: name => (name === 'three' ? three : stub),
      localStorage: {getItem: () => '1'},
      document: {},
      console
    });
  vm.runInContext(outputText, context);
  // Nothing has been noted as shown, and yet whatever is on the screen is put away.
  context.exports.updateShapeHandles();
  assert.deepEqual(drawn, [0]);
});
