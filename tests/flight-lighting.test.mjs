import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {fillWanted, flightLook, glide, withFill} from '../dist/flight-lighting.js';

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

test('the fill of the dark side comes and goes without a step, on every body, and knows of no engine', () => {
  const near = (a, b, why) => assert.ok(Math.abs(a - b) < 0.03, `${why}: ${a} to ${b}`);
  for (const home of [true, false])
    for (const thin of [true, false])
      for (const height of [2, 2500, 9000, 1e5]) {
        for (let sun = 0; sun < 0.2; sun += 0.001)
          near(
            fillWanted(sun, 0, 0, thin, height, home),
            fillWanted(sun + 0.001, 0, 0, thin, height, home),
            `sun ${sun}`
          );
        for (let turn = -1; turn < 1; turn += 0.01)
          near(
            fillWanted(1, 0, turn, thin, height, home),
            fillWanted(1, 0, turn + 0.01, thin, height, home),
            `against ${turn}`
          );
      }
  for (const home of [true, false])
    for (let height = 0; height < 20000; height += 20)
      near(
        fillWanted(0, 0, 1, true, height, home),
        fillWanted(0, 0, 1, true, height + 20, home),
        `at ${height} m`
      );
  // The floor is that of the body one is at: on the ground of a moon a craft in the dark is seen, at home the lamps do it.
  assert.equal(fillWanted(0, 0, 0, true, 5, false), 1);
  assert.equal(fillWanted(0, 0, 0, false, 5, true), 0);
  assert.equal(fillWanted(0, 0, 0, true, 1e5, true), 1);
  assert.equal(fillWanted(1, 0, 1, true, 5, false), 0);
});

test('a change of the fill takes about a second, however long the pictures are', () => {
  let a = 0,
    b = 0;
  for (let i = 0; i < 60; i++) {
    const next = glide(a, 1, 1 / 60);
    assert.ok(next - a < 0.05);
    a = next;
  }
  for (let i = 0; i < 10; i++) b = glide(b, 1, 0.1);
  assert.ok(a > 0.9 && a < 1 && Math.abs(a - b) < 1e-9);
  assert.equal(glide(0.4, 1, 0), 0.4);
});

test('the hemisphere light with the fill in it gives what the two lights would give', () => {
  const up = new T.Vector3(0.2, 0.9, -0.3).normalize(),
    from = new T.Vector3(-0.7, 0.1, 0.6).normalize(),
    fill = new T.Color(0.8, 0.8, 0.8),
    at = (light, along, n) => {
      const w = 0.5 * n.dot(along) + 0.5;
      return light.intensity * (light.groundColor.g * (1 - w) + light.color.g * w);
    },
    own = () => new T.HemisphereLight(new T.Color(0.3, 0.3, 0.3), new T.Color(0.1, 0.1, 0.1), 0.7),
    alone = own(),
    second = new T.HemisphereLight(fill, 0x000000, 0.5),
    both = own();
  withFill(both, up, from, fill, 0.5);
  for (const n of [up, from, new T.Vector3(1, 0, 0), new T.Vector3(0, -1, 0), new T.Vector3(0, 0, -1)])
    assert.ok(Math.abs(at(both, both.position, n) - at(alone, up, n) - at(second, from, n)) < 1e-6);
  const none = own();
  withFill(none, up, from, fill, 0);
  assert.ok(Math.abs(none.position.dot(up) - 1) < 1e-9 && none.intensity === 0.7);
});
