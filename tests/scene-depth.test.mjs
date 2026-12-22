import test from 'node:test';
import assert from 'node:assert/strict';
import {
  viewDepth,
  bufferDepth,
  depthRange,
  VIEW_DEPTH_GLSL,
  mainDepthEncoding,
  setMainDepthEncoding
} from '../dist/scene-depth.js';

// The main view's camera and the space centre's.
const CAMERAS = [
  {near: 0.05, far: 50000000, logarithmic: true},
  {near: 1, far: 2500, logarithmic: false}
];

test('a depth value decodes to the distance it was written for, on both kinds of depth buffer', () => {
  for (const {near, far, logarithmic} of CAMERAS)
    for (const distance of [near * 1.5, 2, 13.7, 80, 600, far * 0.4]) {
      if (distance > far) continue;
      const depth = bufferDepth(distance, near, far, logarithmic);
      assert.ok(depth > 0 && depth < 1);
      assert.ok(Math.abs(viewDepth(depth, near, far, logarithmic) / distance - 1) < 1e-9);
    }
});

test('the logarithmic buffer is what three.js writes: log2(1 + w) * (2 / log2(far + 1)) * 0.5', () => {
  const far = 50000000,
    logDepthBufFC = 2 / (Math.log(far + 1) / Math.LN2);
  for (const w of [0.05, 1, 25, 4000, 9000000])
    assert.ok(Math.abs(bufferDepth(w, 0.05, far, true) - Math.log2(1 + w) * logDepthBufFC * 0.5) < 1e-12);
  assert.equal(viewDepth(1, 0.05, far, true), far);
  assert.equal(viewDepth(0, 0.05, far, true), 0);
});

test('a 24-bit depth step is far below a millimetre near the craft, with logarithmic depth', () => {
  const {near, far} = CAMERAS[0],
    step = 2 ** -24;
  for (const distance of [2, 20, 80]) {
    const depth = bufferDepth(distance, near, far, true);
    assert.ok(viewDepth(depth + step, near, far, true) - distance < 0.0002);
  }
});

test('the uniform carries log2(far + 1) only for a logarithmic buffer, and the GLSL reads it', () => {
  assert.deepEqual(depthRange(1, 2500, false), [1, 2500, 0]);
  const [near, far, log] = depthRange(0.05, 50000000, true);
  assert.deepEqual([near, far], [0.05, 50000000]);
  // exp2(d * log) - 1 in the shader is viewDepth here.
  for (const d of [0.1, 0.5, 0.9])
    assert.ok(Math.abs((2 ** (d * log) - 1) / viewDepth(d, near, far, true) - 1) < 1e-9);
  assert.match(VIEW_DEPTH_GLSL, /uniform vec3 depthRange;/);
  assert.match(VIEW_DEPTH_GLSL, /float viewDepth\(float d\)/);
});

test('the reversed float buffer puts near at 1 and far at 0 and decodes to the distance it was written for', () => {
  const near = 0.05,
    far = 50000000;
  assert.ok(Math.abs(bufferDepth(near, near, far, 'reversed') - 1) < 1e-12);
  assert.equal(bufferDepth(far, near, far, 'reversed'), 0);
  assert.equal(viewDepth(0, near, far, 'reversed'), far);
  for (const distance of [0.08, 2, 13.7, 600, 40000, 9000000]) {
    const depth = bufferDepth(distance, near, far, 'reversed');
    assert.ok(depth > 0 && depth < 1);
    assert.ok(Math.abs(viewDepth(depth, near, far, 'reversed') / distance - 1) < 1e-9);
    // One step of a 32-bit float at that depth moves the decoded distance by well under a part in a million.
    const step = Math.fround(depth) * 2 ** -23;
    assert.ok(Math.abs(viewDepth(depth + step, near, far, 'reversed') / distance - 1) < 1e-6);
  }
  assert.deepEqual(depthRange(near, far, 'reversed'), [near, far, -1]);
  assert.match(VIEW_DEPTH_GLSL, /bool depthEmpty\(float d\)/);
});

test('the main view names its encoding once, and `true` then means that encoding', () => {
  assert.equal(mainDepthEncoding(), 'log');
  setMainDepthEncoding('reversed');
  assert.deepEqual(depthRange(0.05, 1000, true), [0.05, 1000, -1]);
  assert.deepEqual(depthRange(1, 2500, false), [1, 2500, 0]);
  setMainDepthEncoding('log');
  assert.equal(depthRange(0.05, 1000, true)[2], Math.log2(1001));
});
