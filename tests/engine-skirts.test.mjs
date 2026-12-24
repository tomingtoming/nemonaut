import test from 'node:test';
import assert from 'node:assert/strict';
import {part, preset} from '../dist/catalog.js';
import {wearsSkirt} from '../dist/engine-skirts.js';

test('a single engine ends its stage with its own skirt; under a wider body or in a cluster it is bare', () => {
  const tank = part('tank'),
    engine = part('engineSeaMedium', [0, -1.7, 0], [0, 0, 0], tank.id);
  assert.equal(wearsSkirt(engine, [tank, engine]), true);
  assert.equal(wearsSkirt(engine, [tank, engine], new Set([engine.id])), false, 'inside a base skirt');
  const wide = part('tankLarge'),
    below = part('engineSeaMedium', [0, -2.7, 0], [0, 0, 0], wide.id),
    beside = part('engineSeaMedium', [0.6, -2.7, 0], [0, 0, 0], wide.id);
  assert.equal(wearsSkirt(below, [wide, below]), false, 'a wider body');
  assert.equal(wearsSkirt(beside, [wide, beside]), false, 'off the axis');
  assert.equal(wearsSkirt(engine, [engine]), true, 'on its own');
});
test('the skirt carries on a shaped body of the same section', () => {
  const round = {w: 1.25, h: 1.25, n: 2},
    body = {
      ...part('shapedBody'),
      shape: {kind: 'body', length: 2, front: round, rear: {...round, w: 1.25}, use: 'tank'}
    },
    engine = part('engineSeaMedium', [0, -1.7, 0], [0, 0, 0], body.id);
  assert.equal(wearsSkirt(engine, [body, engine]), true);
});
test('the four engines of the launcher stand bare under their adapter', () => {
  const parts = preset('launcher'),
    cluster = parts.filter(p => p.type === 'engine' && Math.hypot(p.p[0], p.p[2]) > 0.3);
  for (const engine of cluster) assert.equal(wearsSkirt(engine, parts), false);
});
