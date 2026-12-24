// The blocks that lie about on moons (broken-stone.ts): closed, convex, their faces turned outward.
import test from 'node:test';
import assert from 'node:assert/strict';
import {brokenBlock} from '../dist/broken-stone.js';
import {ICE_PERIOD, iceGLSL, iceParsGLSL, iceWavesGLSL} from '../dist/ice-ground.js';

test('A broken block is closed and convex, with flat faces that look outward', () => {
  let state = 5;
  const random = () => (state = (state * 16807) % 2147483647) / 2147483647;
  for (const half of [
    [0.95, 0.72, 0.8],
    [1, 0.42, 0.78],
    [1.1, 0.5, 0.48]
  ])
    for (const cuts of [0, 3, 5, 9]) {
      const faces = brokenBlock(random, cuts, half),
        points = faces.flat();
      assert.ok(faces.length > 5 && faces.length <= 6 + cuts);
      let volume = 0;
      for (const face of faces) {
        const n = face[1].clone().sub(face[0]).cross(face[2].clone().sub(face[0])).normalize(),
          d = n.dot(face[0]);
        assert.ok(d > 0, 'outward');
        for (const p of face) assert.ok(Math.abs(n.dot(p) - d) < 1e-5, 'flat');
        for (const p of points) assert.ok(n.dot(p) < d + 1e-5, 'convex');
        for (let i = 1; i + 1 < face.length; i++)
          volume += face[0].dot(face[i].clone().cross(face[i + 1])) / 6;
      }
      const slab = 8 * half[0] * half[1] * half[2];
      assert.ok(volume > 0.3 * slab && volume < slab + 1e-6);
    }
});
test('The stones lie along the very cracks the ground draws', () => {
  assert.ok(iceParsGLSL.includes(iceWavesGLSL));
  assert.match(iceGLSL, /seamPair\(p,6\.4,1\.,s1,s0\)/);
  assert.equal(ICE_PERIOD, 3200);
});
