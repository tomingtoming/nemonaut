// Driven with the real physics and the keys as the game reads them: W takes every car where its pilot looks, D to his
// right, whichever part commands, whichever way round the hull and the cabin lie and from whichever side the wheels were
// put on. (A tester's car drove backwards and turned left on D: its wheels were clicked on from the left.)
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {PARTS, spec} from '../dist/catalog.js';
import {examples} from '../dist/examples.js';
import {preset} from '../dist/catalog.js';
import {CraftBuilder, body, flat, oval} from '../dist/craft-builder.js';
import {bayRotation} from '../dist/bay-pose.js';
import {launchIntoFleet} from '../dist/launch-fleet.js';
import {onSteeredWheels} from '../dist/vessel-controls.js';
import {yawCommand} from '../dist/flight-keyboard.js';
import {presentAttitude} from '../dist/steered-attitude.js';
import {instrumentForward} from '../dist/command-frame.js';
import {surfaceRelativeVelocity} from '../dist/surface-frame.js';
import {
  crabWheels,
  readyToDrive,
  steerAngle,
  steerByFront,
  steerTurned,
  wayAhead,
  wheelsAhead
} from '../dist/wheel-steer.js';

const COMMANDS = Object.keys(PARTS).filter(type => PARTS[type].commandFrame),
  /** Half a turn about the upright. */
  about = ([x, y, z]) => {
    const e = new T.Euler().setFromQuaternion(
      new T.Quaternion()
        .setFromAxisAngle(new T.Vector3(0, 1, 0), Math.PI)
        .multiply(new T.Quaternion().setFromEuler(new T.Euler(x, y, z)))
    );
    return [e.x, e.y, e.z];
  };
/** A box on four driven wheels with the command part on its roof, put together as the hall does it. */
function car(
  command,
  {side = 1, hullBack = false, cabinBack = false, frontFirst = true, wheel = 'wheel'} = {}
) {
  const c = new CraftBuilder('sph'),
    ends = {front: flat(0.05), rear: flat(0.05)},
    hull = c.root(body(5, oval(1.6, 0.6, 8), oval(1.6, 0.6, 8), {caps: ends}), [0, 1.3, 0]);
  if (hullBack) hull.r = about(hull.r);
  let parts = c.parts;
  for (const z of frontFirst ? [2, -2] : [-2, 2]) {
    const made = c.mount(hull, wheel, [0.8 * side, 1.15, z], [side, 0, 0], {copies: 'mirror'});
    // (As place() in workshop-place.ts.)
    parts = [...wheelsAhead(c.parts)];
    parts =
      steerByFront(
        parts,
        made.map(p => p.id)
      ) ?? parts;
    c.parts.splice(0, c.parts.length, ...parts);
  }
  const {size} = spec({type: command}),
    q = bayRotation({type: command}, 'sph'),
    lies = Math.abs(new T.Vector3(0, 1, 0).applyQuaternion(q).z) > 0.5,
    e = new T.Euler().setFromQuaternion(q),
    [root] = parts;
  parts = [
    ...parts,
    {
      id: 'command',
      type: command,
      p: [0, 1.6 + (lies ? size[2] : size[1]) / 2, 0],
      r: cabinBack ? about([e.x, e.y, e.z]) : [e.x, e.y, e.z],
      parent: root.id,
      stage: 0,
      attachment: {mode: 'surface'}
    }
  ];
  const bare = parts.slice(0, -1);
  parts = [...wheelsAhead(parts)];
  return steerTurned(parts, bare) ?? parts;
}
/** What W, then D with W held, do: metres made good ahead of the pilot, and degrees turned to the right. */
function driven(parts) {
  const f = launchIntoFleet(null, {parts, environment: 'runway', name: 'Car'}),
    run = (seconds, held) => {
      const keys = new Set(held);
      for (let i = 0; i < seconds * 60; i++)
        f.step(1 / 60, {
          drive: keys.has('KeyW') ? 1 : 0,
          pitch: keys.has('KeyW') ? 1 : 0,
          yaw: yawCommand(keys, f.rocketAxes, onSteeredWheels(f))
        });
      most = f.telemetry.contacts;
    };
  let most = 0;
  try {
    f.brake = false;
    run(1, []);
    assert.equal(f.telemetry.contacts, f.parts.filter(p => spec(p).wheel).length, 'on all its wheels');
    run(2, ['KeyW']);
    const nose = instrumentForward(f.rocketAxes, f.instrumentRotation).applyQuaternion(f.q),
      ahead = surfaceRelativeVelocity(f.pos, f.vel, f.universalTime).dot(nose),
      before = presentAttitude(f).heading;
    run(1.5, ['KeyD']);
    return {
      ahead,
      right: ((presentAttitude(f).heading - before + 540) % 360) - 180,
      contacts: most
    };
  } finally {
    f.dispose();
  }
}
for (const command of COMMANDS)
  test('W is ahead and D is right: ' + command, () => {
    for (const side of [1, -1])
      for (const hullBack of [false, true])
        for (const cabinBack of [false, true]) {
          const how = {side, hullBack, cabinBack},
            went = driven(car(command, how)),
            told = JSON.stringify({...how, ...went});
          if (process.env.CAR_LOG) console.log(command, told);
          assert.ok(went.ahead > 1.5, told);
          assert.ok(went.right > 3, told);
        }
  });
test('so it is with the wheels on arms, and with the rear ones put on first', () => {
  for (const wheel of ['wheel', 'roverWheel'])
    for (const frontFirst of [true, false])
      for (const cabinBack of [false, true]) {
        const parts = car('lightCabin', {wheel, frontFirst, cabinBack, side: -1}),
          ahead = wayAhead(parts).z,
          steers = parts.filter(p => spec(p).wheel && steerAngle(p));
        assert.equal(steers.length, 2);
        assert.ok(
          steers.every(p => p.p[2] * ahead > 0),
          'those in front of the pilot steer'
        );
        assert.deepEqual(crabWheels(parts), []);
        const went = driven(parts);
        assert.ok(
          went.ahead > 1.5 && went.right > 1,
          JSON.stringify({wheel, frontFirst, cabinBack, ...went})
        );
      }
});
test('a wheel put on half turned round or on its head, also in an older craft, is set right at the start', () => {
  const good = car('lightCabin'),
    turned = turn =>
      good.map(p => {
        if (!spec(p).wheel) return p;
        const e = new T.Euler().setFromQuaternion(
          new T.Quaternion().setFromEuler(new T.Euler(...p.r)).multiply(turn)
        );
        return {...p, r: [e.x, e.y, e.z]};
      });
  for (const axis of [new T.Vector3(0, 1, 0), new T.Vector3(1, 0, 0), new T.Vector3(0, 0, 1)]) {
    const went = driven(turned(new T.Quaternion().setFromAxisAngle(axis, Math.PI)));
    assert.ok(went.ahead > 1.5 && went.right > 1, JSON.stringify({axis, ...went}));
  }
});
test('so it is with a cabin that is the hull itself, put down either way round', () => {
  for (const side of [1, -1])
    for (const back of [false, true]) {
      const c = new CraftBuilder('sph'),
        hull = c.root(
          body(5, oval(1.6, 1.2, 4), oval(1.6, 1.2, 4), {
            use: 'cabin',
            caps: {front: {length: 0.8, blunt: 1, droop: 0}}
          }),
          [0, 1.5, 0]
        );
      assert.equal(spec(hull).commandFrame, 'forward');
      if (back) hull.r = about(hull.r);
      let {parts} = c;
      for (const z of [2, -2]) {
        const made = c.mount(hull, 'wheel', [0.8 * side, 1.15, z], [side, 0, 0], {copies: 'mirror'});
        parts = [...wheelsAhead(c.parts)];
        parts =
          steerByFront(
            parts,
            made.map(p => p.id)
          ) ?? parts;
        c.parts.splice(0, c.parts.length, ...parts);
      }
      const went = driven(parts);
      assert.ok(went.ahead > 1.5 && went.right > 3, JSON.stringify({side, back, ...went}));
    }
});
test('a car that steers behind goes to the right on D as well', () => {
  for (const cabinBack of [false, true]) {
    const parts = car('lightCabin', {cabinBack}),
      changed = parts.map(p => {
        if (!spec(p).wheel) return p;
        const {steeringEnabled, ...free} = p;
        return steeringEnabled === false ? free : {...p, steeringEnabled: false};
      }),
      went = driven(changed);
    assert.ok(went.ahead > 1.5 && went.right > 1, JSON.stringify(went));
  }
});
test('the sample craft keep their wheels as they were', () => {
  for (const name of [...Object.keys(examples), 'rover']) {
    const parts = preset(name);
    assert.equal(readyToDrive(parts), parts, name);
  }
});
