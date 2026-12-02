import test from 'node:test';
import assert from 'node:assert/strict';
import {PARTS} from '../dist/catalog.js';
import {thumbnailEye, thumbnailScale, THUMBNAIL_ASPECT, THUMBNAIL_THICKNESS} from '../dist/thumbnail-view.js';

test('ordinary parts are drawn to scale; long and thin ones are shortened and thickened', () => {
  for (const type of ['tank', 'capsule', 'engine', 'wing', 'truss', 'solar'])
    assert.deepEqual(thumbnailScale(PARTS[type].size), [1, 1, 1], type);
  for (const type of ['boom4', 'whipAntenna', 'keel']) {
    const size = PARTS[type].size,
      drawn = thumbnailScale(size).map((s, i) => s * size[i]),
      sorted = [...drawn].sort((a, b) => b - a);
    assert.ok(sorted[0] <= sorted[1] * THUMBNAIL_ASPECT + 1e-9, type + ' aspect');
    assert.ok(sorted[2] >= sorted[0] * THUMBNAIL_THICKNESS - 1e-9, type + ' thickness');
    assert.ok(sorted[0] < Math.max(...size), type + ' shortened');
  }
  for (const [type, d] of Object.entries(PARTS))
    for (const s of thumbnailScale(d.size)) assert.ok(Number.isFinite(s) && s > 0, type);
});

test('thumbnail eye: engines from below, heat shields at their rim, hinted parts from their own side', () => {
  assert.ok(thumbnailEye('engine', true)[1] < 0);
  assert.ok(thumbnailEye('tank', false)[1] > 0);
  assert.ok(thumbnailEye('heatShield', false)[1] < 0 && thumbnailEye('heatShield', false)[1] > -0.5);
  assert.notDeepEqual(thumbnailEye('lightCabin', false), thumbnailEye('tank', false));
  const eye = thumbnailEye('lightCabin', false);
  eye[0] = 99;
  assert.notEqual(thumbnailEye('lightCabin', false)[0], 99, 'a copy is returned');
});
