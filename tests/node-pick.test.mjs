import test from 'node:test';
import assert from 'node:assert/strict';
import {pickEnd, endScore, isStackEnd, stackHold, endInward} from '../dist/node-pick.js';
import {PARTS, nodes} from '../dist/catalog.js';

// A stack end seen from the side: the axis runs up the screen, 40 px of its own body and 100 px beyond it count.
const end = (y, up = true, more = {}) => ({
  x: 0,
  y,
  inward: {x: 0, y: y + (up ? 40 : -40)},
  outward: {x: 0, y: y + (up ? -100 : 100)},
  radius: 50,
  open: 0,
  away: false,
  covered: false,
  matched: false,
  ...more
});
test('an end is meant by its dot, its rim, the body just before it and the place beyond it', () => {
  const o = end(0);
  for (const p of [
    {x: 0, y: 0},
    {x: 45, y: 2},
    {x: 10, y: 35},
    {x: 0, y: -80}
  ])
    assert.equal(pickEnd([o], p), o, JSON.stringify(p));
  for (const p of [
    {x: 0, y: 60},
    {x: 90, y: 0},
    {x: 0, y: -140}
  ])
    assert.equal(pickEnd([o], p), null, JSON.stringify(p));
});
test('on the body of the part itself only the stretch before the end counts', () => {
  assert.equal(endScore(end(0, true, {body: 2.5}), {x: 0, y: 38}), null);
  assert.ok(endScore(end(0, true, {body: 0.5}), {x: 0, y: 38}) < 0.5);
});
test('the end that faces the viewer and the one that fits come first; a covered one needs its dot', () => {
  const near = end(0),
    far = end(0, true, {away: true}),
    fits = end(0, true, {matched: true}),
    covered = end(0, true, {covered: true});
  assert.equal(pickEnd([far, near], {x: 20, y: 0}), near);
  assert.equal(pickEnd([near, fits], {x: 20, y: 0}), fits);
  assert.equal(pickEnd([covered], {x: 0, y: -40}), null);
  assert.equal(pickEnd([covered], {x: 3, y: 0}), covered);
});
test('the dot of a side node wins only right under the pointer, away from the end', () => {
  assert.equal(pickEnd([end(0)], {x: 45, y: 30}, 4), null);
  assert.equal(pickEnd([end(0)], {x: 5, y: 3}, 4)?.y, 0);
});
test('the ends of every stack part are ends, its side nodes are not', () => {
  for (const type of ['tank', 'decoupler', 'capsule', 'engine', 'adapterLarge', 'fuselageLarge']) {
    assert.deepEqual(
      nodes(type)
        .map((_, i) => i)
        .filter(i => isStackEnd({type}, i)),
      [0, 1],
      type
    );
  }
  assert.equal(
    nodes('radialDecoupler').some((_, i) => isStackEnd({type: 'radialDecoupler'}, i)),
    false
  );
});
const tank = {type: 'tank'};
test('stack parts take to the ends, wings and gear never, small things only to the face', () => {
  for (const held of ['capsule', 'tank', 'engine', 'decoupler', 'nose', 'parachute', 'heatShieldSmall'])
    assert.equal(stackHold({type: held}, tank, 0), 'stack', held);
  for (const held of ['wing', 'fin', 'solar', 'landingLeg', 'fairingHalfSmall', 'radialDecoupler'])
    assert.equal(stackHold({type: held}, tank, 0), 'none', held);
  assert.equal(stackHold({type: 'rcs'}, tank, 0), 'face');
  assert.ok(endInward('face', tank) < endInward('stack', tank));
  assert.equal(endInward('stack', {type: 'decoupler'}), PARTS.decoupler.size[1], 'a ring is all end');
});
