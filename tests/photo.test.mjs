import test from 'node:test';
import assert from 'node:assert/strict';
import {flightPictureName} from '../dist/photo.js';
import {pictureFile} from '../dist/save-picture.js';

test('a picture of a flight is named after the craft and its time, and a series sorts itself', () => {
  assert.equal(pictureFile(flightPictureName('Meridian / 41', 632.9, false)), 'Meridian_41_T+00-10-32.png');
  assert.equal(pictureFile(flightPictureName('白鷺', 3 * 3600 + 5, true)), '白鷺_T+03-00-05_map.png');
  const names = [59, 61, 3599, 3601, 36000].map(t => flightPictureName('A', t, false));
  assert.deepEqual([...names].sort(), names);
  assert.equal(pictureFile(' // '), 'Nemonaut.png');
});
