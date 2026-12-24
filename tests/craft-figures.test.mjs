import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {Flight} from '../dist/core.js';
import {bodyDrag, createBodyAerodynamics} from '../dist/body-drag.js';
import {bodyUp} from '../dist/celestial.js';
import {preset, spec} from '../dist/catalog.js';
import {
  crookedWheels,
  stanceOf,
  liftOffOf,
  strengthOf,
  waterlineOf,
  weightOf,
  yawHoldOf
} from '../dist/craft-figures.js';
import '../dist/sample-craft.js';

const liftOff = parts => {
  const weight = weightOf(parts),
    body = createBodyAerodynamics(parts, true);
  try {
    return liftOffOf(parts, weight, (flow, density, sound) =>
      bodyDrag(body, new T.Quaternion(), flow, density, sound, weight.com)
    );
  } finally {
    body.dispose();
  }
};
test('the take-off speed told in the workshop is the one flown, within a sixth', () => {
  for (const name of ['sport-jet', 'plane', 'regional-twin']) {
    const parts = preset(name),
      told = liftOff(parts),
      f = new Flight(structuredClone(parts), 'runway', 0);
    try {
      f.throttle = 1;
      f.brake = false;
      f.stageNext();
      const start = f.vel.clone();
      let flown = null;
      for (let i = 0; i < 120 * 60 && flown === null; i++) {
        f.step(1 / 120, {pitch: -1});
        if (i > 60 && f.telemetry.contacts === 0) flown = f.vel.clone().sub(start).length();
      }
      assert.ok(flown, name + ' takes off');
      assert.ok(Math.abs(told.speed / flown - 1) < 1 / 6, `${name}: told ${told.speed}, flown ${flown}`);
    } finally {
      f.dispose();
    }
  }
});
test('an aircraft without a tail does not raise its nose, one without wheels has no take-off', () => {
  const parts = preset('sport-jet'),
    tailless = parts.filter(p => p.shape?.moves !== 'all');
  assert.ok(liftOff(tailless) === 'none' || liftOff(tailless).speed > 1.5 * liftOff(parts).speed);
  assert.equal(liftOff(parts.filter(p => !spec(p).wheel)), null);
});
test('the speed at which a full pull breaks the craft goes with the root of its strength', () => {
  const parts = preset('sport-jet'),
    weight = weightOf(parts),
    whole = strengthOf(parts, weight),
    weak = parts.find(p => p.id === whole.weakest);
  assert.ok(weak && spec(weak).wing);
  // A thinner wing breaks at a lower speed.
  const thin = parts.map(p =>
    p.shape?.kind === 'wing' ? {...p, shape: {...p.shape, thick: [0.04, 0.04]}} : p
  );
  assert.ok(strengthOf(thin, weight).speed < 0.9 * whole.speed);
});
test('a ship lies in the water as the flight lets it lie', () => {
  for (const name of ['boat-large', 'sub-large']) {
    const parts = preset(name),
      told = waterlineOf(parts, weightOf(parts)),
      f = new Flight(structuredClone(parts), 'water', 0);
    try {
      for (let i = 0; i < 120 * 40; i++) f.step(1 / 120, {});
      const up = bodyUp(f.pos, f.universalTime).applyQuaternion(f.q.clone().invert());
      assert.ok(up.angleTo(told.up) < 0.035, `${name} ${up.toArray()} ${told.up.toArray()}`);
    } finally {
      f.dispose();
    }
  }
  const stones = [{id: 'a', type: 'keel', p: [0, 0, 0], r: [0, 0, 0], parent: null, stage: 0}];
  assert.equal(waterlineOf(stones, weightOf(stones)), 'sinks');
});
/** Greatest turn (degrees) off the runway's line in a take-off run with the stick held back, until it flies. */
function runOut(parts) {
  const f = new Flight(structuredClone(parts), 'runway', 0);
  try {
    f.throttle = 1;
    f.brake = false;
    f.stageNext();
    const ahead = () => {
        const up = bodyUp(f.pos, f.universalTime),
          nose = new T.Vector3(0, 0, 1).applyQuaternion(f.q);
        return nose.addScaledVector(up, -nose.dot(up)).normalize();
      },
      start = ahead();
    let worst = 0;
    for (let i = 0; i < 120 * 25 && (i < 60 || f.telemetry.contacts); i++) {
      f.step(1 / 120, {pitch: -1});
      worst = Math.max(worst, (ahead().angleTo(start) * 180) / Math.PI);
    }
    return worst;
  } finally {
    f.dispose();
  }
}
const yaw = (p, degrees) => {
  const e = new T.Euler().setFromQuaternion(
    new T.Quaternion()
      .setFromAxisAngle(new T.Vector3(0, 1, 0), (degrees * Math.PI) / 180)
      .multiply(new T.Quaternion().setFromEuler(new T.Euler(...p.r)))
  );
  return {...p, r: [e.x, e.y, e.z]};
};
test('what the workshop calls crooked spins on the runway, what it calls straight does not', () => {
  const jet = preset('sport-jet'),
    toed = jet.map(p => (spec(p).wheel && !spec(p).steer ? yaw(p, Math.sign(p.p[0]) * 4) : p));
  assert.deepEqual(crookedWheels(jet), []);
  assert.equal(crookedWheels(toed).length, 2);
  assert.ok(Math.abs((Math.abs(crookedWheels(toed)[0].angle) * 180) / Math.PI - 4) < 0.01);
  assert.ok(runOut(jet) < 10, 'straight ' + runOut(jet));
  assert.ok(runOut(toed) > runOut(jet) + 12, 'crooked ' + runOut(toed));
});
test('an aircraft holds its nose in the wind with its fin, not without', () => {
  const hold = parts => {
    const weight = weightOf(parts),
      body = createBodyAerodynamics(parts, true);
    try {
      return yawHoldOf(parts, weight, (flow, density, sound) =>
        bodyDrag(body, new T.Quaternion(), flow, density, sound, weight.com)
      );
    } finally {
      body.dispose();
    }
  };
  for (const name of ['sport-jet', 'regional-twin', 'plane']) assert.ok(hold(preset(name)) > 1, name);
  const upright = p => Math.abs(new T.Vector3(0, 0, 1).applyEuler(new T.Euler(...p.r)).y) < 0.5;
  assert.ok(hold(preset('sport-jet').filter(p => !(spec(p).wing && upright(p)))) < 0.8);
});
test('how far a craft leans on its wheels before it falls', () => {
  const lean = parts => stanceOf(parts, weightOf(parts)),
    deg = v => (v * 180) / Math.PI;
  for (const name of ['sport-jet', 'regional-twin', 'heavy-lifter', 'plane', 'scout-rover']) {
    const s = lean(preset(name));
    assert.ok(deg(s.side) > 16 && deg(Math.min(s.back, s.fore)) > 3, name + ' ' + JSON.stringify(s));
  }
  const jet = preset('sport-jet'),
    narrow = jet.map(p => (p.type === 'gearMainLight' ? {...p, p: [p.p[0] * 0.3, p.p[1], p.p[2]]} : p)),
    early = jet.map(p => (p.type === 'gearMainLight' ? {...p, p: [p.p[0], p.p[1], p.p[2] + 1.5]} : p));
  assert.ok(deg(lean(narrow).side) < 16);
  assert.ok(lean(early).back < 0, 'its weight lies behind the wheels');
  assert.equal(lean(jet.filter(p => !spec(p).wheel)), null);
});
