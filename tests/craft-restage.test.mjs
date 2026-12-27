// The order of the stages after two halves of a craft have come together again.
import test from 'node:test';
import assert from 'node:assert/strict';
import {examples} from '../dist/examples.js';
import {preset} from '../dist/catalog.js';
import '../dist/sample-craft.js';
import {CraftBuilder, body, round} from '../dist/craft-builder.js';
import {
  earlyFires,
  lateFires,
  letStage,
  renamedByHand,
  restage,
  stagedByHand
} from '../dist/craft-restage.js';

/** Two stages in the order a craft has that was built from the top: ring and first engine 00/01, upper engine with the ring. */
const twoStages = (upperStage = 1) => {
  const c = new CraftBuilder('vab'),
    pod = c.root('capsuleEarly', [0, 9, 0]),
    upper = c.join(pod, body(1.5, round(1.25), round(1.25), {use: 'tank'})),
    light = c.join(upper, 'engine'),
    ring = c.join(light, 'decoupler'),
    lower = c.join(ring, body(3, round(1.25), round(1.25), {use: 'tank'})),
    first = c.join(lower, 'engine');
  const at = new Map([
    [light.id, upperStage],
    [ring.id, 1],
    [first.id, 0]
  ]);
  return {
    parts: c.done().map(p => ({...p, stage: at.get(p.id) ?? p.stage})),
    light,
    ring,
    first,
    pod
  };
};
const stage = (parts, p) => parts.find(q => q.id === p.id).stage;

test('no sample lights an engine with a lower stage under it', () => {
  for (const key of Object.keys(examples)) assert.deepEqual(earlyFires(preset(key)), [], key);
});
test('an upper engine left in stage 00 with the lower one lights as the ring lets go', () => {
  const {parts, light, ring, first} = twoStages(0);
  assert.deepEqual(earlyFires(parts), [{engines: [light.id], ring: ring.id, stage: 1}]);
  const {parts: next, moved} = restage(parts, [[], []]);
  assert.equal(moved.length, 1);
  assert.equal(stage(next, light), stage(next, ring));
  assert.ok(stage(next, first) < stage(next, ring));
  assert.deepEqual(earlyFires(next), []);
  // In order already: nothing is touched.
  const good = twoStages(1);
  assert.deepEqual(earlyFires(good.parts), []);
  assert.deepEqual(restage(good.parts, [[]]), {parts: good.parts, moved: []});
});
test('a stage chosen by hand stays, and one press puts it right', () => {
  const {parts, light, ring} = twoStages(0);
  stagedByHand([light.id]);
  assert.equal(stage(restage(parts, [[], []]).parts, light), 0);
  assert.equal(earlyFires(parts).length, 1, 'the list still tells of it');
  const {parts: next} = lateFires(parts);
  assert.equal(stage(next, light), stage(next, ring));
  letStage([light.id]);
  assert.equal(restage(parts, [[], []]).moved.length, 1);
  // It stays chosen when the part gets a new name.
  stagedByHand([light.id]);
  const renamed = parts.map(p => ({
    ...p,
    id: 'n' + p.id,
    parent: p.parent && 'n' + p.parent
  }));
  renamedByHand(new Map(parts.map(p => [p.id, 'n' + p.id])));
  assert.equal(restage(renamed, [[], []]).moved.length, 0);
  letStage([light.id, 'n' + light.id]);
});
test('an order that was wrong before the halves met is not touched', () => {
  const {parts, light} = twoStages(0);
  assert.equal(stage(restage(parts, [parts]).parts, light), 0);
});
