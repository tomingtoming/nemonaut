// The attitude by numbers (steered-attitude.ts): the conventions, how well it is held while the horizon turns
// under the craft, what interrupts and what ends it, and its place in the flight record.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {Flight} from '../dist/core.js';
import {preset} from '../dist/catalog.js';
import {loadFlight, saveFlight} from '../dist/flight-save.js';
import {
  endSteering,
  presentAttitude,
  steer,
  steeredDirection,
  steering,
  steeringError,
  steeringOf,
  steeringRefusal,
  stepSteering
} from '../dist/steered-attitude.js';
import {attitudeTarget} from '../dist/navigation.js';
import {readAttitude, steeredStateText, steeringName} from '../dist/attitude-state.js';
import {surfaceRelativeVelocity} from '../dist/surface-frame.js';
const DT = 1 / 120;
const near = (a, b, within, what) => assert.ok(Math.abs(a - b) < within, `${what}: ${a}, wanted ${b}`);
function fly(f, seconds, {input = {}, flown = false, each = () => {}} = {}) {
  const manual = Object.keys(input).length > 0;
  for (let i = 0; i < seconds * 120; i++) {
    stepSteering(f, DT, manual, flown);
    f.step(DT, input);
    each(i * DT);
  }
}
const surface = (heading, pitch, roll = null) => ({mode: 'surface', heading, pitch, roll});
test('numbers are brought into their ranges', () => {
  assert.deepEqual(steeringOf(surface(-10, 120, 270)), surface(350, 90, -90));
  assert.deepEqual(steeringOf(surface(360, -120)), surface(0, -90));
  assert.throws(() => steeringOf(surface(NaN, 0)));
  assert.equal(steeringName(surface(90, 45, 0)), 'HDG 090° PIT +45° ROL 0°');
  assert.equal(steeringName(surface(359.7, -5)), 'HDG 000° PIT −5°');
});
test('heading, pitch and roll are reached and stay over the horizon, on the launcher for half a turn of the orbit', t => {
  for (const [kind, stages, seconds, target] of [
    ['launcher', 3, 880, surface(90, 45, 0)],
    ['lunar-expedition', 1, 90, surface(210, -20, 30)]
  ]) {
    const f = new Flight(preset(kind), 'orbit');
    try {
      for (let i = 0; i < stages; i++) f.stageNext();
      steer(f, target);
      fly(f, 60);
      let worst = 0;
      fly(f, seconds, {each: () => (worst = Math.max(worst, steeringError(f)))});
      const now = presentAttitude(f);
      t.diagnostic(`${kind}: worst ${worst.toFixed(2)}°`);
      assert.ok(worst < 1, `${kind}: ${worst}`);
      near(now.heading, target.heading, 1, 'heading');
      near(now.pitch, target.pitch, 1, 'pitch');
      near(now.roll, target.roll, 1, 'roll');
    } finally {
      f.dispose();
    }
  }
});
test('E rolls to the positive side', () => {
  const f = new Flight(preset('launcher'), 'orbit');
  try {
    for (let i = 0; i < 3; i++) f.stageNext();
    // The roll key's command (flight-keyboard.ts rollCommand): E is +1.
    f.sas = false;
    for (let i = 0; i < 60; i++) f.step(DT, {roll: 1});
    assert.ok(presentAttitude(f).roll > 1, String(presentAttitude(f).roll));
  } finally {
    f.dispose();
  }
});
test('a key interrupts it, an autopilot, the SAS switch or another direction end it', () => {
  const f = new Flight(preset('launcher'), 'orbit');
  try {
    for (let i = 0; i < 3; i++) f.stageNext();
    steer(f, surface(90, 30));
    fly(f, 15);
    assert.ok(steeringError(f) < 1);
    fly(f, 1.5, {input: {pitch: 1}});
    assert.equal(steeredStateText(f, readAttitude(f, {manual: true, rails: false})), '手動（離すと戻る）');
    assert.ok(steeringError(f) > 10, 'the player flew it away');
    fly(f, 25);
    assert.ok(steeringError(f) < 1, 'and it came back');
    fly(f, DT, {flown: true});
    assert.equal(steering(f), null);
    steer(f, surface(90, 30));
    f.sas = false;
    fly(f, DT);
    assert.equal(steering(f), null);
    steer(f, surface(90, 30));
    assert.equal(f.sas, true);
    f.sasMode = 'prograde';
    fly(f, DT);
    assert.equal(steering(f), null);
  } finally {
    f.dispose();
  }
});
test('against the air of a climb it holds nearer than the SAS alone, without swinging', t => {
  const climb = numbers => {
    const f = new Flight(preset('launcher'), 'land');
    try {
      f.stageNext();
      f.throttle = 1;
      steer(f, surface(90, 90));
      fly(f, 18);
      const at = surface(90, 78);
      steer(f, at);
      if (!numbers) {
        fly(f, DT);
        const {nose} = steeredDirection(f, at);
        endSteering(f);
        f.holdQ = attitudeTarget(f.q, new T.Vector3(0, 1, 0), nose);
      }
      fly(f, 25);
      let least = Infinity,
        most = 0;
      fly(f, 15, {
        each: () => {
          const off = Math.abs(presentAttitude(f).pitch - 78);
          least = Math.min(least, off);
          most = Math.max(most, off);
        }
      });
      return {least, most};
    } finally {
      f.dispose();
    }
  };
  const alone = climb(false),
    numbers = climb(true);
  t.diagnostic(JSON.stringify({alone, numbers}));
  assert.ok(numbers.most < alone.most / 3);
});
test('on the ground it waits, and it does not tip a rocket off its pad', () => {
  const f = new Flight(preset('launcher'), 'land');
  try {
    steer(f, surface(90, 45));
    fly(f, 10);
    assert.ok(presentAttitude(f).pitch > 89);
    assert.equal(steeredStateText(f, readAttitude(f, {manual: false, rails: false})), '離れたら向ける');
  } finally {
    f.dispose();
  }
});
test('against the horizontal speed over the Moon, and away from and along the speed to a target', () => {
  const f = new Flight(preset('lander'), 'moon-orbit');
  try {
    steer(f, {mode: 'horizontal', heading: 0, pitch: 0, roll: null});
    fly(f, 60);
    assert.ok(steeringError(f) < 1);
    near(presentAttitude(f).pitch, 0, 1, 'level');
    assert.match(steeringRefusal(f, 'antitarget'), /目標がありません/);
  } finally {
    f.dispose();
  }
});
test('an aircraft banks into its turn, does not slide, and keeps to the numbers only', t => {
  const f = new Flight(preset('plane'), 'runway');
  try {
    f.stageNext();
    f.gearDeployed = false;
    f.pos.y += 1000;
    f.vel.z += 120;
    f.throttle = 0.6;
    f.step(DT);
    assert.match(steeringRefusal(f, 'horizontal'), /失速/);
    steer(f, surface(150, 4));
    let slip = 0,
      bank = 0;
    fly(f, 90, {
      each: () => {
        const v = surfaceRelativeVelocity(f.pos, f.vel, f.universalTime).applyQuaternion(
          f.q.clone().invert()
        );
        slip = Math.max(slip, Math.abs(Math.atan2(v.x, v.z)) * T.MathUtils.RAD2DEG);
        bank = Math.max(bank, presentAttitude(f).roll);
      }
    });
    t.diagnostic(`slip ${slip.toFixed(1)}° bank ${bank.toFixed(1)}°`);
    assert.ok(slip < 5 && bank > 15 && bank < 30);
    near(presentAttitude(f).heading, 150, 3, 'heading');
    assert.equal(f.crashed, false);
  } finally {
    f.dispose();
  }
});
test('it is saved with the flight and goes on after loading; older and damaged records', () => {
  const f = new Flight(preset('launcher'), 'orbit');
  try {
    for (let i = 0; i < 3; i++) f.stageNext();
    assert.equal('steeredAttitude' in saveFlight(f), false);
    steer(f, surface(45, 20, 10));
    fly(f, 5);
    const record = JSON.parse(JSON.stringify(saveFlight(f)));
    assert.deepEqual(record.steeredAttitude, surface(45, 20, 10));
    // What a reader that does not know the field does: it holds the attitude of the save.
    assert.equal(record.sasMode, 'hold');
    const back = loadFlight(record);
    try {
      fly(back, 25);
      assert.ok(steeringError(back) < 1);
      near(presentAttitude(back).heading, 45, 1, 'heading');
    } finally {
      back.dispose();
    }
    for (const bad of [
      {...record.steeredAttitude, mode: 'x'},
      {...record.steeredAttitude, pitch: 95},
      {...record.steeredAttitude, heading: '4'},
      7
    ])
      assert.throws(() => loadFlight({...record, steeredAttitude: bad}));
    endSteering(f);
    assert.equal(steering(f), null);
  } finally {
    f.dispose();
  }
});
