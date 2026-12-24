import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {CraftBuilder, body, cap, interstage, oval, round} from '../dist/craft-builder.js';
import {preset} from '../dist/catalog.js';
import '../dist/sample-craft.js';
import {edgeOf, outlineOf, pullEdge} from '../dist/outline.js';
import {reshape} from '../dist/reshape.js';

const SIDE = new T.Vector3(1, 0, 0),
  TOP = new T.Vector3(0, 1, 0);
function fuselage() {
  const c = new CraftBuilder('sph'),
    nose = c.root(body(3, round(1.2), oval(1.6, 1.4), {use: 'cabin', caps: {front: cap(1.2)}}), [0, 2, 4]),
    middle = c.join(
      nose,
      body(4, oval(1.6, 1.4), oval(1.6, 1.4), {sections: [{at: 0.5, ...oval(1.5, 1.7)}]})
    ),
    tail = c.join(middle, body(3, oval(1.6, 1.4), round(1.25), {shift: [0, -0.1]}));
  c.join(tail, 'jet');
  return c.done();
}
/** Every edge of the row, by the place of its section. */
const edges = (parts, eye) => {
  const o = outlineOf(parts, parts[1].id, eye);
  return o.knots.map(k => [k.along, ...[-1, 1].map(s => edgeOf(k, o, s).dot(o.across))]);
};
const pull = (parts, eye, i, change) => {
  const o = outlineOf(parts, parts[1].id, eye),
    {id, shape, also, hold, carried} = pullEdge(parts, o, {knot: o.knots[i], ...change});
  return reshape(parts, id, shape, {also, hold, carried});
};
const near = (a, b, what) => assert.ok(Math.abs(a - b) < 3e-3, `${what}: ${a} is not ${b}`);

test('a row is one outline: joints once, from the tail to the nose, the end at the engine left alone', () => {
  const parts = fuselage(),
    o = outlineOf(parts, parts[0].id, SIDE);
  assert.equal(o.bodies.length, 3);
  assert.equal(o.knots.length, 5, 'tail end, joint, middle section, joint, nose');
  assert.deepEqual(
    o.knots.map(k => k.fixed),
    [true, false, false, false, false]
  );
  assert.ok(o.across.y > 0.99);
  assert.equal(outlineOf(preset('crew-launcher'), 'none', SIDE), null);
});
test('a pulled edge moves alone, at a joint, between two and at the nose, from the side and from above', () => {
  for (const eye of [SIDE, TOP])
    for (const [i, side] of [
      [1, 1],
      [2, -1],
      [3, 1],
      [3, -1],
      [4, 1]
    ]) {
      const parts = fuselage(),
        was = edges(parts, eye),
        now = edges(pull(parts, eye, i, {side, by: 0.12}), eye);
      for (const [k, row] of was.entries())
        for (const e of [0, 1, 2])
          near(
            now[k][e],
            row[e] + (k === i && e === (side > 0 ? 2 : 1) ? 0.12 : 0),
            `eye ${eye.y} knot ${i} at ${k} ${e}`
          );
    }
});
test('with Shift both edges go apart, softly the neighbours come along, less the farther off', () => {
  const parts = fuselage(),
    was = edges(parts, SIDE),
    both = edges(pull(parts, SIDE, 2, {side: 1, by: 0.1, both: true}), SIDE);
  near(both[2][2] - was[2][2], 0.1, 'up');
  near(both[2][1] - was[2][1], -0.1, 'down');
  const soft = edges(pull(parts, SIDE, 2, {side: 1, by: 0.2, soft: 2}), SIDE),
    moved = soft.map((row, i) => row[2] - was[i][2]);
  assert.ok(moved[2] > moved[3] && moved[3] > moved[4] - 1e-3 && moved[3] > 0.03, moved.join(' '));
  assert.ok(Math.abs(moved[0]) < 2e-3, 'the end at the engine keeps its size: ' + moved[0]);
});
test('through a stage’s shell the row goes on', () => {
  const c = new CraftBuilder('vab'),
    top = c.root(body(2, round(1.2), round(1.6), {use: 'tank'}), [0, 9, 0]),
    ring = c.join(top, interstage(1, round(1.6), round(1.8), 0.5));
  c.join(ring, body(4, round(1.8), round(1.8), {use: 'tank'}));
  const o = outlineOf(c.done(), top.id, SIDE);
  assert.equal(o.bodies.length, 2);
  assert.deepEqual(
    o.knots.map(k => k.fixed),
    [false, true, false, false]
  );
});
