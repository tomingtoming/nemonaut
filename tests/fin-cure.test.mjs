import test from 'node:test';
import assert from 'node:assert/strict';
import {CraftBuilder, body, cap, round} from '../dist/craft-builder.js';
import {preset} from '../dist/catalog.js';
import '../dist/sample-craft.js';
import {climbStability, DESIGN_LIMIT} from '../dist/aero-stability.js';
import {cureOf, withCure} from '../dist/fin-cure.js';
import {exchange} from '../dist/craft-exchange.js';
import {reshape} from '../dist/reshape.js';
import {stagePerformance} from '../dist/resources.js';
import {follow} from './support/hall-craft.mjs';
import {steersInWater, waterlineOf, weightOf} from '../dist/craft-figures.js';

const run = parts => {
  const search = cureOf(parts);
  for (let i = 0; i < 30; i++) {
    const next = search.next();
    if (next.done) return next.value;
  }
  throw Error('It does not end');
};
/** A wide nose on a slender rocket: the air turns it over. */
function topHeavy(finned) {
  const c = new CraftBuilder('vab'),
    nose = c.root(body(4, round(2.4), round(2.4), {caps: {front: cap(1.4)}}), [0, 14, 0]),
    pod = c.join(nose, 'probe'),
    tank = c.join(pod, body(7, round(1.25), round(1.25), {use: 'tank', fill: 0.95}));
  c.join(tank, 'engineSeaMedium');
  return {parts: c.done(), tank, finned};
}
/** The rocket the hall proposes, its tank three times as long and the largest engine under it. */
function overpowered() {
  const plain = follow('rocket'),
    tank = plain.find(p => p.shape?.kind === 'body'),
    long = reshape(plain, tank.id, {...tank.shape, length: 3 * tank.shape.length}),
    {id} = long.find(p => p.type === 'engine');
  return {parts: exchange(long, id, {type: 'engineSeaLarge', shape: undefined}).parts, strong: id};
}
test('a rocket the air turns over is told a cure, and it is one', () => {
  const {parts, tank} = topHeavy(),
    before = climbStability(parts);
  assert.ok(before && before.worst.share > DESIGN_LIMIT, String(before?.worst.share));
  const cure = run(parts);
  assert.notEqual(cure.kind, 'larger');
  // What is offered has been flown: it holds.
  const made = withCure(parts, cure);
  assert.equal(cure.kind === 'none', made === null);
  if (made) assert.ok(climbStability(made).worst.share <= DESIGN_LIMIT, JSON.stringify(cure));
  if (cure.kind === 'four') assert.equal(cure.at, tank.id);
});
test('an engine too strong for any fin: a weaker one that still lifts it is the cure', () => {
  const {parts, strong} = overpowered(),
    cure = run(parts);
  assert.equal(cure.kind, 'weaker');
  assert.equal(cure.engine, strong);
  const made = withCure(parts, cure);
  assert.ok(climbStability(made).worst.share <= DESIGN_LIMIT);
  assert.ok(stagePerformance(made, undefined, null)[0].seaTwr > 1.2);
});
test('the rocket the hall proposes, before its fins: four are the cure, though the largest are none', () => {
  const bare = follow('rocket').filter(p => p.shape?.kind !== 'wing'),
    cure = run(bare);
  assert.equal(cure.kind, 'four');
  assert.ok(climbStability(withCure(bare, cure)).worst.share <= DESIGN_LIMIT);
});
test('fins on the boosters leave with them: the core is told to wear its own', () => {
  // Triton with a long neck, and fins on its boosters alone.
  const parts = preset('booster-launcher')
      .filter(p => p.shape?.kind !== 'wing' || Math.abs(p.p[0]) > 2)
      .map(p => structuredClone(p)),
    neck = parts.find(p => p.shape?.kind === 'body' && p.shape.use !== 'tank');
  for (const p of parts) if (p.p[1] > neck.p[1]) p.p[1] += 3;
  neck.shape.length += 3;
  neck.p[1] += 1.5;
  const {worst} = climbStability(parts);
  assert.ok(worst.share > DESIGN_LIMIT && worst.stage > 0, JSON.stringify(worst));
  const cure = run(parts);
  assert.equal(cure.kind, 'four');
  assert.ok(Math.abs(parts.find(p => p.id === cure.at).p[0]) < 0.3);
});
test('a ship with a screw and no rudder is known not to steer', () => {
  const made = preset('research-ship'),
    parts = made.parts ?? made,
    steers = list => {
      const weight = weightOf(list);
      return steersInWater(list, weight, waterlineOf(list, weight));
    };
  assert.equal(steers(parts), true);
  assert.equal(steers(parts.filter(p => !/rudder|sternPlane/i.test(p.type))), false);
});

test('fins that would not do are exchanged, not doubled: no more parts than before, and it flies as far', () => {
  // The newcomer's third rocket: with the four fins of the hall, its tank made longer and a larger engine under it.
  const bare = follow('rocket').filter(p => p.shape?.kind !== 'wing' && p.type !== 'parachute'),
    finned = withCure(bare, run(bare)),
    tank = finned.find(p => p.shape?.kind === 'body'),
    long = reshape(finned, tank.id, {...tank.shape, length: 2.5 * tank.shape.length}),
    {id} = long.find(p => p.type === 'engine'),
    small = exchange(long, id, {type: 'engineSeaMedium', shape: undefined}).parts,
    cure = run(small);
  assert.equal(cure.kind, 'four');
  assert.equal(cure.instead.length, 4);
  const made = withCure(small, cure);
  assert.equal(made.length, small.length);
  assert.equal(made.filter(p => p.shape?.kind === 'wing').length, 4);
  assert.ok(climbStability(made).worst.share <= DESIGN_LIMIT);
});
