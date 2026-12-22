// The key the ascent hint names must be the one that moves the nose there, however the craft is rolled.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {Flight} from '../dist/core.js';
import {preset} from '../dist/catalog.js';
import {climbSteering, steerKey, steerKeyName} from '../dist/steer-key.js';
import {instrumentForward} from '../dist/command-frame.js';
import {compassFrame} from '../dist/navigation.js';
import {bodyUp} from '../dist/celestial.js';
import {guidePrompt} from '../dist/flight-guide.js';

const INPUT = {KeyW: {pitch: 1}, KeyS: {pitch: -1}, KeyA: {yaw: 1}, KeyD: {yaw: -1}};
test('the named key turns the nose east at every roll, flown with the real physics', () => {
  for (const name of ['launcher', 'lunar-expedition'])
    for (const roll of [0, 80, 170, 260]) {
      const f = new Flight(preset(name), 'orbit');
      try {
        f.sas = false;
        const up = bodyUp(f.pos, f.universalTime),
          {east} = compassFrame(f.pos, f.universalTime),
          nose = () => instrumentForward(f.rocketAxes, f.instrumentRotation).applyQuaternion(f.q);
        f.q
          .setFromAxisAngle(up, (roll * Math.PI) / 180)
          .multiply(
            new T.Quaternion().setFromUnitVectors(instrumentForward(f.rocketAxes, f.instrumentRotation), up)
          );
        const wanted = up.clone().multiplyScalar(0.9).addScaledVector(east, 0.436).normalize(),
          before = nose().angleTo(wanted),
          key = steerKey(f, wanted);
        for (let i = 0; i < 120; i++) f.step(1 / 60, INPUT[key]);
        assert.ok(
          nose().angleTo(wanted) < before - 1e-4,
          `${name} ${roll} ${key}: ${before} → ${nose().angleTo(wanted)}`
        );
      } finally {
        f.dispose();
      }
    }
  assert.equal(steerKeyName('KeyW', false), 'W');
  assert.equal(steerKeyName('KeyD', true), '姿勢 →');
});
test('the ascent hint names the key, measures the lean toward the east and corrects a wrong heading', () => {
  const climb = {
    rocket: true,
    aircraft: false,
    fromHome: true,
    backHome: false,
    started: true,
    onGround: false,
    crashed: false,
    controllable: true,
    piloted: false,
    altitude: 15000,
    vertical: 300,
    speed: 330,
    thrusting: true,
    throttled: false,
    engineReady: true,
    aborted: false,
    tilt: 14,
    eastTilt: 14,
    heading: 92,
    leanKey: 'W',
    headingKey: 'S',
    apoapsis: 20000,
    periapsis: -600000,
    nextStage: [],
    chute: 'none',
    planned: false,
    maxAltitude: 15000,
    touch: false
  };
  assert.deepEqual(
    [guidePrompt(climb).key, /目標 25° · いま 14°/.test(guidePrompt(climb).text)],
    ['W', true]
  );
  // The tester's flight: 19° of lean, but toward 043°.
  const off = guidePrompt({...climb, tilt: 19, eastTilt: 13, heading: 43});
  assert.equal(off.key, 'S');
  assert.match(off.text, /043°.*090°/);
  assert.match(
    guidePrompt({...climb, tilt: 3, eastTilt: 1, heading: 300}).text,
    /目標 25°/,
    'upright: no heading yet'
  );
  assert.match(guidePrompt({...climb, altitude: 1500, tilt: 1, eastTilt: 1}).text, /使うのは W/);
});
test('a climb flown by the named keys alone stays on course, also after a wrong key turned it north-east', () => {
  const f = new Flight(preset('launcher'), 'land');
  try {
    f.throttle = 1;
    f.stageNext();
    f.step(1 / 60);
    let press = '',
      until = 0,
      next = 0,
      worst = 0;
    for (let t = 0; f.orbit.altitude < 33000; t += 1 / 60) {
      const steering = climbSteering(f, false),
        nose = new T.Vector3(0, 1, 0).applyQuaternion(f.q),
        tilt = (nose.angleTo(bodyUp(f.pos, f.universalTime)) * 180) / Math.PI,
        hint = guidePrompt({
          ...{rocket: true, fromHome: true, started: true, controllable: true, thrusting: true},
          ...{
            onGround: f.orbit.altitude < 60,
            crashed: f.crashed,
            engineReady: true,
            nextStage: [],
            chute: 'none'
          },
          ...{altitude: f.orbit.altitude, vertical: f.orbit.vertical, apoapsis: f.orbit.apoapsis},
          ...{periapsis: f.orbit.periapsis, tilt, ...steering}
        });
      if (t >= next && INPUT['Key' + hint?.key]) {
        press = 'Key' + hint.key;
        until = t + 0.5;
        next = t + 3;
      }
      const wrong = t > 50 && t < 52.5;
      if (![...f.active].some(id => f.networks.network.get(id)?.tanks.some(x => f.fuel.get(x.id) > 0)))
        f.stageNext();
      f.step(1 / 60, wrong ? INPUT.KeyD : t < until ? INPUT[press] : {});
      if (t > 50) worst = Math.max(worst, Math.abs((steering.heading ?? 90) - 90));
      assert.ok(t < 200 && !f.crashed);
    }
    const end = climbSteering(f, false);
    assert.ok(worst > 20, `the wrong key was felt: ${worst}`);
    assert.ok(Math.abs(end.heading - 90) < 15 && end.eastTilt > 45, JSON.stringify(end));
  } finally {
    f.dispose();
  }
});
