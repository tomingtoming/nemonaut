// How a craft stands on the launch pad: a rocket with its right side to the east, so that D leans it there and
// W to the north; what drives, floats or takes off from a runway, and what an older save holds, as before.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {AscentSession} from '../dist/ascent-session.js';
import {PRIMARY, bodyAltitude, bodyUp} from '../dist/celestial.js';
import {part, preset} from '../dist/catalog.js';
import {Flight} from '../dist/core.js';
import {beginnerRocket} from '../dist/beginner-craft.js';
import {keyAxis, pitchKeys, yawCommand} from '../dist/flight-keyboard.js';
import {loadFlight, saveFlight} from '../dist/flight-save.js';
import {launchIntoFleet} from '../dist/launch-fleet.js';
import {compassFrame, compassHeading} from '../dist/navigation.js';
import {PRIMARY_ROTATION_PERIOD} from '../dist/surface-frame.js';

const nose = f => new T.Vector3(0, 1, 0).applyQuaternion(f.q),
  tilt = f => (nose(f).angleTo(bodyUp(f.pos, f.universalTime)) * 180) / Math.PI,
  right = f => new T.Vector3(-1, 0, 0).applyQuaternion(f.q);
/** A departure as the game makes it: launched into the world, saved, and loaded for the flight. */
function depart(parts, environment = 'land', universalTime = 0) {
  const launched = launchIntoFleet(null, {parts, environment, name: 'x', universalTime});
  try {
    return loadFlight(saveFlight(launched));
  } finally {
    launched.dispose();
  }
}
const rest = (f, seconds = 5) => {
  for (let i = 0; i < seconds * 120; i++) f.step(1 / 120);
};

test('off the pad D leans a rocket to the east, W to the north, A to the west and S to the south', () => {
  for (const name of ['launcher', 'asparagus'])
    for (const [code, course] of [
      ['KeyD', 90],
      ['KeyW', 0],
      ['KeyA', 270],
      ['KeyS', 180]
    ]) {
      const f = depart(preset(name)),
        keys = new Set([code]);
      try {
        f.throttle = 1;
        f.stageNext();
        rest(f, 6);
        for (let i = 0; i < 180; i++)
          f.step(1 / 120, {pitch: keyAxis(keys, pitchKeys), yaw: yawCommand(keys, f.rocketAxes)});
        const off = Math.abs(((compassHeading(nose(f), f.pos, f.universalTime) - course + 540) % 360) - 180);
        assert.ok(tilt(f) > 5 && off < 3, `${name} ${code}: ${off}° off ${course}, leaning ${tilt(f)}`);
      } finally {
        f.dispose();
      }
    }
});
test('every rocket stands still on the pad with its right side to the east, at any time of day', () => {
  for (const [name, parts] of [
    ['beginner', beginnerRocket()],
    ...[
      'rocket',
      'launcher',
      'atlas',
      'asparagus',
      'returner',
      'tug-launcher',
      'orbiter',
      'hopper',
      'lunar-expedition',
      'lunar-surface-expedition'
    ].map(n => [n, preset(n)])
  ])
    for (const time of name === 'launcher' ? [0, 0.3, 0.5, 0.75] : [0.3]) {
      const f = depart(parts, 'land', time * PRIMARY_ROTATION_PERIOD);
      try {
        const start = bodyAltitude(f.pos, f.universalTime, PRIMARY);
        rest(f);
        const {east} = compassFrame(f.pos, f.universalTime);
        assert.ok(right(f).angleTo(east) < 0.01, `${name}: right side ${right(f).angleTo(east)} off east`);
        assert.ok(tilt(f) < 0.2 && f.landed && !f.crashed, `${name}: ${tilt(f)}`);
        assert.ok(Math.abs(bodyAltitude(f.pos, f.universalTime, PRIMARY) - start) < 0.3, name);
        assert.ok(f.telemetry.surfaceSpeed < 0.01, `${name}: ${f.telemetry.surfaceSpeed} m/s`);
      } finally {
        f.dispose();
      }
    }
});
test('aircraft, rovers, boats and practice starts stand as they did', () => {
  const lying = preset('launcher'),
    turn = new T.Quaternion().setFromAxisAngle(new T.Vector3(1, 0, 0), Math.PI / 2);
  for (const p of lying) {
    p.p = new T.Vector3(...p.p).applyQuaternion(turn).toArray();
    const e = new T.Euler().setFromQuaternion(
      turn.clone().multiply(new T.Quaternion().setFromEuler(new T.Euler(...p.r)))
    );
    p.r = [e.x, e.y, e.z];
  }
  // A probe core flies along its stack as soon as an engine is aboard: on wheels it drives all the same.
  const rover = preset('rover').map(p => (p.type === 'cockpit' ? {...p, type: 'probe'} : p)),
    driven = [...rover, part('engine', [0, 3, 0], [0, 0, 0], rover[0].id, 0)];
  for (const [parts, environment] of [
    [preset('plane'), 'runway'],
    [preset('plane'), 'land'],
    [preset('rover'), 'land'],
    [preset('courier'), 'land'],
    [driven, 'land'],
    [lying, 'land'],
    [preset('boat'), 'water'],
    [preset('launcher'), 'runway'],
    [preset('launcher'), 'orbit'],
    [preset('recovery'), 'drop'],
    [preset('moonlander'), 'moon-surface']
  ]) {
    const f = depart(parts, environment, 1000),
      plain = new Flight(parts, environment, 1000);
    try {
      assert.ok(f.q.angleTo(plain.q) < 1e-6, environment + ' ' + parts[0].type);
      assert.ok(f.vel.distanceTo(plain.vel) < 1e-6);
    } finally {
      f.dispose();
      plain.dispose();
    }
  }
});
test('a craft that stands on the pad in an older save keeps its attitude and does not move', () => {
  const old = new Flight(preset('atlas'), 'land', 700);
  let f = null;
  try {
    rest(old);
    const saved = saveFlight(old);
    f = loadFlight(saved);
    rest(f);
    const {north} = compassFrame(f.pos, f.universalTime);
    assert.ok(right(f).angleTo(north.clone().negate()) < 0.01);
    assert.ok(tilt(f) < 0.2 && f.landed && !f.crashed);
  } finally {
    old.dispose();
    f?.dispose();
  }
});
test('the automatic ascent keeps the roll the craft stood in', () => {
  for (const time of [0, PRIMARY_ROTATION_PERIOD / 2]) {
    const f = depart(preset('launcher'), 'land', time),
      session = new AscentSession();
    let rolled = 0;
    try {
      rest(f, 1);
      session.start(f, {altitude: 100000});
      for (let i = 0; i < 60 * 120; i++) {
        session.step(f, 1 / 120);
        f.step(1 / 120);
        rolled += f.omega.clone().applyQuaternion(f.q.clone().invert()).y / 120;
      }
      assert.ok(Math.abs(rolled) < 0.03, `${rolled} rad`);
      // Heading east with the right side down: the top still points south.
      const {north} = compassFrame(f.pos, f.universalTime);
      assert.ok(tilt(f) > 10);
      assert.ok(new T.Vector3(0, 0, -1).applyQuaternion(f.q).angleTo(north.clone().negate()) < 0.05);
    } finally {
      f.dispose();
    }
  }
});
