// Wheels in front and behind that turn the same way: found, mended with one press, and not made in the first place.
import test from 'node:test';
import assert from 'node:assert/strict';
import '../dist/sample-craft.js';
import {preset} from '../dist/catalog.js';
import {Flight} from '../dist/core.js';
import {presentAttitude} from '../dist/steered-attitude.js';
import {crabWheels, heldStraight, steerAngle, steerByFront} from '../dist/wheel-steer.js';

const rover = change => preset('rover').map(p => (p.type === 'wheel' ? {...p, ...change(p)} : p)),
  allSteer = () => rover(() => ({})).map(({steeringEnabled, ...p}) => (void steeringEnabled, p)),
  wheels = parts => parts.filter(p => p.type === 'wheel'),
  rear = parts => {
    const z = Math.min(...wheels(parts).map(p => p.p[2]));
    return wheels(parts)
      .filter(p => p.p[2] === z)
      .map(p => p.id)
      .sort();
  };
test('the rear wheels are found when all steer alike, not when they are off or turn against the front', () => {
  const parts = allSteer();
  assert.deepEqual(crabWheels(parts).sort(), rear(parts));
  assert.deepEqual(crabWheels(heldStraight(parts, rear(parts))), []);
  assert.deepEqual(
    crabWheels(parts.map(p => (rear(parts).includes(p.id) ? {...p, steeringReverse: true} : p))),
    []
  );
  for (const name of ['rover', 'scout-rover', 'sport-jet', 'transport', 'plane', 'courier'])
    assert.deepEqual(crabWheels(preset(name)), [], name);
});
test('it is so on the road: the car slides sideways, and turns once only the front steers', () => {
  const turned = parts => {
    const f = new Flight(parts, 'land');
    try {
      for (let i = 0; i < 240; i++) f.step(1 / 120);
      f.stageNext();
      f.brake = false;
      f.throttle = 0.5;
      for (let i = 0; i < 480; i++) f.step(1 / 120);
      const before = presentAttitude(f).heading;
      for (let i = 0; i < 180; i++) f.step(1 / 120, {yaw: 1});
      return Math.abs(((presentAttitude(f).heading - before + 540) % 360) - 180);
    } finally {
      f.dispose();
    }
  };
  const crab = turned(allSteer()),
    parts = allSteer(),
    good = turned(heldStraight(parts, rear(parts)));
  assert.ok(good > 8 && good > 2.5 * crab, `${crab}° and ${good}°`);
});
test('placed in front and behind only the front ones steer, in either order, and a choice of the player stands', () => {
  const parts = allSteer(),
    back = rear(parts),
    front = wheels(parts)
      .map(p => p.id)
      .filter(id => !back.includes(id));
  for (const placed of [back, front]) {
    const next = steerByFront(parts, placed);
    assert.deepEqual(
      wheels(next)
        .filter(p => steerAngle(p) === 0)
        .map(p => p.id)
        .sort(),
      back
    );
  }
  assert.equal(
    steerByFront(
      parts.filter(p => !front.includes(p.id)),
      back
    ),
    null,
    'nothing in front yet'
  );
  assert.equal(steerByFront(parts, [parts.find(p => p.type !== 'wheel').id]), null);
  const chosen = parts.map(p => (back.includes(p.id) ? {...p, steeringEnabled: true} : p));
  assert.equal(steerByFront(chosen, front), null);
});
