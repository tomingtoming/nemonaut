import test from 'node:test';
import assert from 'node:assert/strict';
import {craterTable} from '../dist/sky-noise.js';
import {DETAIL_PERIOD} from '../dist/surface-shaders.js';
test('Every crater keeps a quarter cell off its cell’s walls, and hardly two of the table are alike', () => {
  const {data, width, height, depth} = craterTable().image;
  assert.deepEqual([width, height, depth], [16, 16, 16]);
  const seen = new Set();
  for (let i = 0; i < data.length; i += 4) {
    for (let k = 0; k < 3; k++) assert.ok(Math.abs(data[i + k] / 255 - 0.5) <= 0.2521);
    seen.add(data.slice(i, i + 4).join());
  }
  assert.ok(seen.size > 4090);
});
test('The scales laid out on the wrapped detail coordinate repeat with the crater table', () => {
  for (const scale of [0.01, 0.025, 0.08, 0.2, 0.64, 0.8, 1.6, 3.2]) {
    const cells = DETAIL_PERIOD * scale;
    assert.ok(Math.abs(cells / 16 - Math.round(cells / 16)) < 1e-9, `${scale}`);
  }
});
