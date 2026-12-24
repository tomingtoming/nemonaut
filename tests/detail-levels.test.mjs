import test from 'node:test';
import assert from 'node:assert/strict';
import {chooseDetail} from '../dist/detail-levels.js';

const seen = (pixels, triangles, fine = false) => ({pixels, triangles, fine});

test('one large engine is always detailed near by, a far one never', () => {
  assert.deepEqual([...chooseDetail([seen(600, 200000)])], [0], 'over the budget by itself');
  assert.deepEqual([...chooseDetail([seen(60, 45000)])], []);
});
test('of a cluster only as many as the budget holds are detailed, the largest in the picture first', () => {
  const cluster = [300, 500, 400, 350, 310].map(px => seen(px, 45000));
  assert.deepEqual([...chooseDetail(cluster, 140000)], [1, 2, 3]);
});
test('a small part still fits beside a large one that filled most of the budget', () => {
  assert.deepEqual(
    [...chooseDetail([seen(500, 100000), seen(400, 60000), seen(300, 30000)], 140000)],
    [0, 2]
  );
});
test('levels do not flicker: what is detailed keeps its place against an equal, and down to a smaller size', () => {
  const pair = [seen(300, 100000, true), seen(310, 100000)];
  assert.deepEqual([...chooseDetail(pair, 140000)], [0]);
  assert.deepEqual([...chooseDetail([seen(300, 100000, true), seen(400, 100000)], 140000)], [1]);
  assert.deepEqual([...chooseDetail([seen(200, 45000, true)])], [0]);
  assert.deepEqual([...chooseDetail([seen(200, 45000)])], []);
});
