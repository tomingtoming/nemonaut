import test from 'node:test';
import assert from 'node:assert/strict';
import {Tone, fromHalf} from '../dist/second-view-tone.js';

test('half floats are read as they are written', () => {
  for (const [bits, value] of [
    [0x0000, 0],
    [0x3c00, 1],
    [0x3800, 0.5],
    [0xc000, -2],
    [0x7bff, 65504]
  ])
    assert.equal(fromHalf(bits), value);
});
test('brighter light gives a brighter pixel, never less; the lowest row of a target is the last of a picture', () => {
  const tone = new Tone(1),
    image = {width: 1, height: 2, data: new Uint8ClampedArray(8)};
  tone.paint(new Uint16Array([0x3c00, 0x3800, 0, 0x3c00, 0x7c00, 0x8001, 0xbc00, 0]), image);
  const [r, g, b, a] = image.data.slice(4);
  assert.ok(r > g && g > b && b === 0 && a === 255);
  assert.deepEqual(
    [...image.data.slice(0, 4)],
    [255, 0, 0, 255],
    'too bright is white, less than nothing black'
  );
});
