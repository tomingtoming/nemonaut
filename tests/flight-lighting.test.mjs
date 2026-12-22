import test from 'node:test';
import assert from 'node:assert/strict';
import {flightLook} from '../dist/flight-lighting.js';

test('noon on the ground and open space leave the light as flight-scenery made it', () => {
  assert.deepEqual(flightLook(0.9, 1, 0), {exposure: 1, sun: 1, fill: 1, environment: 1});
  const space = flightLook(0.9, 0, 0);
  assert.ok(space.exposure > 0.85 && space.exposure < 1);
  assert.equal(space.sun, 1);
});

test('toward a low sun the exposure goes down and the sun and sky fill go up by more', () => {
  const noon = flightLook(0.9, 1, 0),
    low = flightLook(0.06, 1, 0);
  assert.ok(low.exposure < 0.8);
  // The ground must not get darker than at noon for the same physical light.
  assert.ok(low.exposure * low.sun >= noon.exposure * noon.sun);
  assert.ok(low.exposure * low.fill >= noon.exposure * noon.fill);
});

test('the look changes smoothly with the sun: no step a player could see between two frames', () => {
  let last = flightLook(-0.5, 1, 0);
  for (let mu = -0.5; mu <= 1; mu += 0.002) {
    const look = flightLook(mu, 1, 0);
    for (const key of ['exposure', 'sun', 'fill', 'environment'])
      assert.ok(Math.abs(look[key] - last[key]) < 0.02, `${key} at ${mu}`);
    last = look;
  }
});

test('on the Moon the exposure is stopped down and the fill is cut, whatever the sun does', () => {
  for (const mu of [-0.2, 0.1, 0.8]) {
    const look = flightLook(mu, 0, 1);
    assert.ok(look.exposure < 0.8);
    assert.ok(look.fill < 0.6);
  }
  // Half a radius up it is halfway back to the look of open space.
  const half = flightLook(0.5, 0, 0.5);
  assert.ok(half.exposure > 0.78 && half.exposure < 0.88);
});
