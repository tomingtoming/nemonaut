import test from 'node:test';
import assert from 'node:assert/strict';
import {usableThumbnail} from '../dist/thumbnail-cache.js';

// The first 24 bytes of a PNG: signature, IHDR length and type, width and height.
function png(width, height, rest = new Uint8Array(40)) {
  const head = new Uint8Array(24),
    view = new DataView(head.buffer);
  head.set([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return new Blob([head, rest], {type: 'image/png'});
}
const decodes = (width, height) => async () => ({width, height, close() {}});
const fails = async () => {
  throw Error('The source image could not be decoded.');
};

test('a cached thumbnail is used only if it is a decodable PNG of the rendered size', async () => {
  assert.equal(await usableThumbnail(png(360, 240), 360, 240, decodes(360, 240)), true);
  assert.equal(await usableThumbnail(png(360, 240), 360, 240, undefined), true);
  // A damaged or foreign value stored under the right key is rendered again.
  assert.equal(
    await usableThumbnail(new Blob(['not a png'], {type: 'image/png'}), 360, 240, decodes(360, 240)),
    false
  );
  assert.equal(await usableThumbnail(new Blob([]), 360, 240, decodes(360, 240)), false);
  assert.equal(await usableThumbnail(png(360, 240), 360, 240, fails), false);
  assert.equal(await usableThumbnail(png(180, 120), 360, 240, decodes(180, 120)), false);
  assert.equal(await usableThumbnail(png(360, 240), 360, 240, decodes(10, 10)), false);
  const jpeg = new Blob([await png(360, 240).arrayBuffer()], {type: 'image/jpeg'});
  assert.equal(await usableThumbnail(jpeg, 360, 240, decodes(360, 240)), false);
});
