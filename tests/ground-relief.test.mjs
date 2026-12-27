import test from 'node:test';
import assert from 'node:assert/strict';
import {groundTextures, RELIEF_SLOPE_RANGE} from '../dist/ground-texture.js';

const SIZE = 512;
/** Slope along u and v that is painted in a tile, against the rise of the height painted beside it: 1 the same way. */
function agreement(data) {
  let xy = 0,
    xx = 0,
    yy = 0;
  const at = (x, y, c) => data[(((y + SIZE) % SIZE) * SIZE + ((x + SIZE) % SIZE)) * 4 + c];
  for (let y = 0; y < SIZE; y += 3)
    for (let x = 0; x < SIZE; x += 3)
      for (const [c, dx, dy] of [
        [1, 1, 0],
        [2, 0, 1]
      ]) {
        const slope = (at(x, y, c) - 127.5) * RELIEF_SLOPE_RANGE,
          rise = at(x + dx, y + dy, 3) - at(x - dx, y - dy, 3);
        xy += slope * rise;
        xx += slope * slope;
        yy += rise * rise;
      }
  return xy / Math.sqrt(xx * yy);
}

test('the slopes in the ground tiles are those of the heights in them, so the light falls on the right side', () => {
  const {earth, regolith, chips} = groundTextures();
  for (const [name, tile] of Object.entries({earth, regolith, chips}))
    assert.ok(agreement(tile.image.data) > 0.85, `${name}: ${agreement(tile.image.data)}`);
});

test('regolith goes down in pits and does not stand up in mounds: at 80 m to the tile those pass for craters', () => {
  const {data} = groundTextures().regolith.image,
    heights = Array.from({length: SIZE * SIZE}, (_, i) => data[i * 4 + 3]),
    mean = heights.reduce((s, h) => s + h, 0) / heights.length,
    third = heights.reduce((s, h) => s + (h - mean) ** 3, 0);
  assert.ok(third < 0, `skew ${third}`);
});
