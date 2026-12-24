// The map of the surroundings must not be poisoned by one broken pixel (place-environment.ts): the guard is put behind
// a line of three.js's own shader, which has to be there.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {CUBE_READ} from '../dist/place-environment.js';

test('the generator of three.js still reads its cube the way the guard against broken pixels expects', () => {
  const source = readFileSync(
    new URL('../node_modules/three/src/extras/PMREMGenerator.js', import.meta.url),
    'utf8'
  );
  assert.equal(source.split(CUBE_READ).length, 2);
  assert.ok(source.includes('this._cubemapMaterial = _getCubemapMaterial()'));
});
