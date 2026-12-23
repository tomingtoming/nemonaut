import test from 'node:test';
import assert from 'node:assert/strict';
import {insertStage, stageIcons, stagePlan} from '../dist/staging.js';
import {stageDrop} from '../dist/stage-drag.js';

const part = (id, type, stage, symmetryGroup) => ({id, type, stage, parent: 'root', symmetryGroup}),
  craft = () => [
    part('root', 'capsule', 0),
    part('core', 'engine', 0),
    ...['a', 'b', 'c', 'd'].map(id => part('e' + id, 'engineSeaSmall', 0, 'engines')),
    ...['a', 'b', 'c', 'd'].map(id => part('s' + id, 'radialDecoupler', 1, 'rings')),
    part('chute', 'parachute', 2)
  ],
  stages = parts => Object.fromEntries(parts.map(p => [p.id, p.stage]));

test('a symmetric set that acts in one stage is one icon', () => {
  const parts = craft(),
    [first, second] = stagePlan(parts).map(s => stageIcons(s.actions, parts));
  assert.deepEqual(
    first.map(i => i.ids.length),
    [1, 4]
  );
  assert.deepEqual(second[0].ids, ['sa', 'sb', 'sc', 'sd']);
});
test('a new stage opens between two, the later ones move up', () => {
  const s = stages(insertStage(craft(), new Set(['core']), 1));
  assert.deepEqual([s.ea, s.core, s.sa, s.chute], [0, 1, 2, 3]);
});
test('the stage that is left empty closes', () => {
  const s = stages(insertStage(craft(), new Set(['sa', 'sb', 'sc', 'sd']), 3));
  assert.deepEqual([s.core, s.chute, s.sa], [0, 1, 2]);
  const down = stages(insertStage(craft(), new Set(['chute']), 0));
  assert.deepEqual([down.chute, down.core, down.sa], [0, 1, 2]);
  const same = stages(insertStage(craft(), new Set(['chute']), 3));
  assert.deepEqual(same, stages(craft()));
});
test('ten stages are the limit', () => {
  const full = Array.from({length: 10}, (_, i) => part('p' + i, 'engine', i));
  assert.throws(() => insertStage([...full, part('x', 'engine', 0)], new Set(['x']), 4), /段/);
});
test('the middle of a row is its stage, an edge a new one there', () => {
  const rows = [
    {stage: 1, top: 0, bottom: 60},
    {stage: 0, top: 66, bottom: 126}
  ];
  assert.deepEqual(stageDrop(rows, 3), {between: 2});
  assert.deepEqual(stageDrop(rows, 30), {into: 1});
  assert.deepEqual(stageDrop(rows, 62), {between: 1});
  assert.deepEqual(stageDrop(rows, 70), {between: 1});
  assert.deepEqual(stageDrop(rows, 100), {into: 0});
  assert.deepEqual(stageDrop(rows, 140), {between: 0});
});
