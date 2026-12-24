import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {CraftBuilder, body, round} from '../dist/craft-builder.js';
import {nodes, spec} from '../dist/catalog.js';
import {validateCraft} from '../dist/core.js';
import {normalizeSymmetry} from '../dist/symmetry.js';
import {symmetricParts} from '../dist/symmetry-placement.js';
import {coverEngine} from '../dist/engine-cover.js';

const ids = () => {
  let n = 0;
  return () => 'new' + ++n;
};
const rocket = (width, engine) => {
  const c = new CraftBuilder('vab'),
    pod = c.root('capsule', [0, 8, 0]),
    tank = c.join(pod, body(3, round(1.25), round(width), {use: 'tank', fill: 0.9})),
    motor = c.join(tank, engine);
  return {parts: c.done(), tank, motor};
};
test('a skirt goes between a wide stage and its narrower engine, which moves down onto the plate', () => {
  const {parts, tank, motor} = rocket(2.5, 'engine'),
    cover = coverEngine(parts, motor.id, ids());
  assert.equal(cover.skirts.length, 1);
  const [skirt] = cover.skirts,
    after = cover.parts.find(p => p.id === motor.id),
    {shape} = skirt;
  assert.equal(skirt.parent, tank.id);
  assert.equal(after.parent, skirt.id);
  assert.ok(
    Math.abs(shape.front.w - 2.5) < 1e-6 && shape.rear.w <= 2.5 && shape.rear.w > spec(motor).size[0]
  );
  // The engine's head stands on the plate, and its bell looks out below.
  const plate = skirt.p[1] + nodes(skirt)[1][1],
    foot = skirt.p[1] - shape.length / 2;
  assert.ok(Math.abs(after.p[1] + nodes(after)[0][1] - plate) < 1e-6);
  assert.ok(after.p[1] - spec(after).size[1] / 2 < foot - 0.1);
  // Every joint holds, and nothing else has moved.
  const checked = validateCraft({version: 1, parts: structuredClone(cover.parts)});
  assert.equal(checked.length, parts.length + 1);
  for (const p of parts) if (p.id !== motor.id) assert.deepEqual(cover.parts.find(q => q.id === p.id).p, p.p);
  // It is offered once.
  assert.equal(coverEngine(cover.parts, motor.id, ids()), null);
});
test('none is offered where the engine fills its stage, or is no engine', () => {
  const {parts, tank, motor} = rocket(1.25, 'engine');
  assert.equal(coverEngine(parts, tank.id, ids()), null);
  const wide = Math.max(spec(motor).size[0], spec(motor).stackDiameters?.[0] ?? 0);
  if (wide > 0.86 * 1.25) assert.equal(coverEngine(parts, motor.id, ids()), null);
});

/** Every symmetric set still maps onto itself: normalizing it changes nothing. */
const settled = parts => {
  const checked = validateCraft({version: 1, parts: structuredClone(parts)}),
    again = normalizeSymmetry(structuredClone(checked));
  for (const p of parts) assert.equal(again.find(q => q.id === p.id).symmetryGroup, p.symmetryGroup, p.type);
  return checked;
};
const headOf = p => p.p[1] + nodes(p)[0][1];
const plateOf = s => s.p[1] + nodes(s)[1][1];
test('a cluster goes down onto one plate together, whichever engine is selected', () => {
  const c = new CraftBuilder('vab'),
    tank = c.root(body(3, round(3.75), round(3.75), {use: 'tank', fill: 0.9}), [0, 8, 0]),
    middle = c.join(tank, 'engine'),
    ring = c.place(tank, 'engine', [1.2, middle.p[1], 0], {copies: '4'}),
    parts = c.done();
  assert.equal(ring.length, 4);
  for (const id of [middle.id, ring[2].id]) {
    const cover = coverEngine(parts, id, ids());
    assert.equal(cover.skirts.length, 1);
    const [skirt] = cover.skirts,
      engines = cover.parts.filter(p => spec(p).thrust);
    assert.equal(engines.length, 5);
    for (const e of engines) {
      const was = parts.find(p => p.id === e.id);
      assert.equal(e.parent, skirt.id);
      assert.ok(Math.abs(headOf(e) - plateOf(skirt)) < 1e-6);
      assert.ok(Math.hypot(e.p[0] - was.p[0], e.p[2] - was.p[2]) < 1e-6);
      // Inside the wall at its foot.
      assert.ok(Math.hypot(e.p[0], e.p[2]) + spec(e).size[0] / 2 <= skirt.shape.rear.w / 2 + 1e-6);
    }
    settled(cover.parts);
  }
});
test('symmetric boosters get a skirt each, one set of their own', () => {
  const c = new CraftBuilder('vab'),
    core = c.root(body(6, round(2.5), round(2.5), {use: 'tank', fill: 0.9}), [0, 10, 0]),
    first = c.place(core, body(4, round(2), round(2), {use: 'tank', fill: 0.9}), [2.6, 9, 0], {copies: '4'});
  // The engines as symmetric placing leaves them: one group, each under its own booster.
  const made = symmetricParts(
    c.parts,
    {type: 'engine', shape: undefined},
    {
      pos: new T.Vector3(2.6, 7 - nodes({type: 'engine'})[0][1], 0),
      q: new T.Quaternion(),
      parent: first[0].id,
      attachment: {mode: 'node', parentNode: 1, ownNode: 0}
    },
    '4',
    'vab'
  );
  c.parts.push(...made);
  const parts = c.done(),
    engines = parts.filter(p => spec(p).thrust);
  assert.equal(engines.length, 4);
  assert.equal(new Set(engines.map(e => e.parent)).size, 4);
  const cover = coverEngine(parts, engines[1].id, ids());
  assert.equal(cover.skirts.length, 4);
  assert.equal(new Set(cover.skirts.map(s => s.symmetryGroup)).size, 1);
  assert.ok(cover.skirts[0].symmetryGroup);
  assert.equal(new Set(cover.parts.map(p => p.id)).size, cover.parts.length);
  for (const e of cover.parts.filter(p => spec(p).thrust)) {
    const skirt = cover.skirts.find(s => s.id === e.parent);
    assert.ok(skirt && Math.abs(headOf(e) - plateOf(skirt)) < 1e-6);
    assert.ok(Math.hypot(e.p[0] - skirt.p[0], e.p[2] - skirt.p[2]) < 1e-6);
  }
  settled(cover.parts);
});
