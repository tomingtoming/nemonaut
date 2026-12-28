// What the hall foresees for a craft, and that what it offers beside it does help. The craft is the one a newcomer built
// with parts of his own choice: the nose of a fighter, a tank and two delta wings.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {preset} from '../dist/catalog.js';
import {fly, follow, putOn} from './support/hall-craft.mjs';
import {bodyDrag, createBodyAerodynamics} from '../dist/body-drag.js';
import {liftOffOf, weightOf, yawHoldOf} from '../dist/craft-figures.js';
import {finAside, foresee, missingSide, oneSided, settledOffer, tellsAhead} from '../dist/foresight.js';
import {settle} from '../dist/plane-ails.js';
import {nextPart, partOf} from '../dist/first-craft.js';
import {reshape} from '../dist/reshape.js';
import {shapeCard} from '../dist/shape-cards.js';
import {presentAttitude} from '../dist/steered-attitude.js';

const NOSE = {
  id: 'root',
  type: 'cockpitFighter',
  p: [0, 5, 0],
  r: [Math.PI / 2, Math.PI, 0],
  parent: null,
  stage: 0,
  attachment: {mode: 'free'}
};
const begun = (copies = 'mirror') => {
  let parts = [NOSE];
  parts = putOn(parts, nextPart('plane', parts), 'sph');
  const {type, shape} = shapeCard('delta');
  return putOn(parts, {...partOf('plane', 'wing', parts), type, shape, copies}, 'sph');
};
const newcomers = follow('plane', begun());
const figures = parts => {
  const weight = weightOf(parts),
    body = createBodyAerodynamics([...parts], true),
    air = (flow, density, sound) => bodyDrag(body, new T.Quaternion(), flow, density, sound, weight.com);
  try {
    return {off: liftOffOf(parts, weight, air), yaw: yawHoldOf(parts, weight, air)};
  } finally {
    body.dispose();
  }
};
const offered = (id, parts, kind = 'plane') => foresee({id, text: '', grave: 50}, kind, parts).offer;
/** Whether it leaves the runway by the stick alone within half a minute. */
const leaves = parts =>
  fly(parts, 'runway', f => {
    f.throttle = 1;
    f.stageNext();
    f.brake = false;
    for (let t = 0; t < 30; t += 1 / 60) {
      const v = f.telemetry.surfaceSpeed ?? 0;
      f.step(1 / 60, {pitch: v > 45 && presentAttitude(f).pitch < 9 ? -1 : 0});
      if (f.orbit.altitude > 20) return true;
    }
    return false;
  });
const isWing = p => p.shape?.kind === 'wing',
  middle = p => Math.abs(p.p[0]) < 0.01,
  scaled = (parts, {id, shape}, by) =>
    reshape(parts, id, {...shape, span: shape.span * by, root: shape.root * by, tip: shape.tip * by});

test('for what the hall proposes itself it foresees no trouble', () => {
  const parts = follow('plane'),
    {off, yaw} = figures(parts);
  assert.ok(off.speed < 110, String(off.speed));
  assert.ok(yaw >= 1);
  assert.ok(leaves(parts));
  assert.equal(finAside(parts), null);
  assert.equal(missingSide(parts), null);
});
test('the place for the fin is on the back of the body, not on a wing that holds fuel', () => {
  const {at, out} = partOf('plane', 'fin', begun());
  assert.ok(Math.abs(at.x) < 1e-6);
  assert.ok(at.y > 5.4 && out.y === 1);
  assert.ok(at.z < -2.65, String(at.z));
});
test('a nose that comes up late is foreseen, and the tail that is offered lifts it', () => {
  const {off} = figures(newcomers);
  assert.ok(off.limit === 'nose' && off.speed > 110);
  assert.ok(!leaves(newcomers), 'it runs on to the end');
  const offer = offered('late', newcomers);
  assert.equal(offer.kind, 'part');
  assert.equal(offer.part.card, 'tailplane');
  const helped = putOn(newcomers, offer.part, 'sph');
  assert.ok(figures(helped).off.speed < 105);
  assert.ok(leaves(helped));
  // One that is too small is made larger.
  const tail = helped.find(p => isWing(p) && p.p[0] > 0.5 && p.p[2] < -4),
    small = scaled(helped, tail, 0.5),
    more = offered('late', small);
  assert.equal(more.kind, 'change');
  assert.ok(figures(more.make()).off.speed < figures(small).off.speed);
});
test('without a fin one is offered; one that is too small grows until it holds', () => {
  const fin = newcomers.find(p => isWing(p) && middle(p)),
    bare = newcomers.filter(p => p !== fin && p.parent !== fin.id);
  assert.ok(figures(bare).yaw < 1);
  assert.equal(offered('yaw', bare).part.id, 'fin');
  const less = scaled(newcomers, fin, 0.75);
  assert.ok(figures(less).yaw < 1, String(figures(less).yaw));
  assert.ok(figures(offered('yaw', less).make()).yaw >= 1);
});
test('where a tail is all it lacks, it is given into the hand, and not put on unasked', () => {
  const search = settle(newcomers);
  let step = search.next();
  while (!step.done) step = search.next();
  assert.deepEqual(step.value.changes, ['newTail']);
  assert.deepEqual(step.value.left, []);
  const offer = settledOffer(step.value, newcomers);
  assert.deepEqual([offer.kind, offer.part.card], ['part', 'tailplane']);
});
test('a single fin out on a wing is seen, though it holds the nose, and belongs on the middle', () => {
  assert.equal(finAside(newcomers), null);
  const wing = newcomers.find(p => isWing(p) && p.p[0] > 0.5),
    fin = newcomers.find(p => isWing(p) && middle(p)),
    aside = newcomers.map(p => (p === fin ? {...p, p: [2.2, 6, -3.3], parent: wing.id} : p));
  assert.ok(figures(aside).yaw > 1, 'the reckoning of the nose alone is content');
  assert.equal(finAside(aside)?.id, fin.id);
  const offer = offered('finAside', aside);
  assert.deepEqual([offer.kind, offer.id, Math.abs(offer.at.x) < 1e-6], ['move', fin.id, true]);
  // One on each side belongs there.
  assert.equal(finAside([...aside, {...fin, id: 'other', p: [-2.2, 6, -3.3]}]), null);
});
test('a wing on one side only: the other is offered, and comes with one press', () => {
  const one = begun('1');
  assert.ok(oneSided(one));
  assert.equal(oneSided(begun()), false);
  const both = missingSide(one).make(),
    sides = both.filter(isWing).map(p => p.p[0]);
  assert.equal(sides.length, 2);
  assert.ok(Math.abs(sides[0] + sides[1]) < 1e-6);
  assert.equal(missingSide(both), null);
});
test('a sample is not spoken of, and a detail is not told ahead', () => {
  assert.equal(finAside(preset('sport-jet')), null);
  assert.equal(missingSide(preset('sport-jet')), null);
  assert.ok(tellsAhead({id: 'yaw', text: '', grave: 45}));
  assert.ok(!tellsAhead({id: 'yaw', text: '', grave: 30}));
  assert.ok(!tellsAhead({text: '', grave: 100}));
});
