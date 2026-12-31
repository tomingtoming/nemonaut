// The SAS of craft that are heavy for their wheels (src/sas-gain.ts): it turns, stops and holds without
// swinging, on the way a player or an autopilot uses it, and leaves light craft and aircraft alone.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {Flight} from '../dist/core.js';
import '../dist/sample-craft.js';
import {preset} from '../dist/catalog.js';
import {AscentPrototype} from '../dist/ascent-prototype.js';
import {createManeuverNode} from '../dist/maneuver-node.js';
import {maneuverPreview} from '../dist/maneuver.js';
import {ManeuverSession} from '../dist/maneuver-session.js';
import {loadFlight, saveFlight} from '../dist/flight-save.js';
import {
  COAST_FROM,
  COAST_FULL,
  STRONG_FROM,
  WEAK_FROM,
  WEAK_FULL,
  controlAcceleration,
  heavyCommand,
  topRate,
  weakness
} from '../dist/sas-gain.js';
const DEG = 180 / Math.PI,
  DT = 1 / 60;
const rate = f => f.omega.length() * DEG,
  error = f => f.q.angleTo(f.holdQ) * DEG;
/** The nose's angle (°) about the craft's x axis from the attitude `from`. */
const pitched = (from, f) => {
  const d = from.clone().invert().multiply(f.q);
  return 2 * Math.atan2(d.x, d.w) * DEG;
};
function step(f, seconds, input = {}, each = () => {}) {
  for (let i = 0; i < seconds * 60; i++) {
    f.step(DT, input);
    each();
  }
}
test('strong axes and axes without torque keep the plain command, and the share grows without a jump', () => {
  assert.equal(weakness(0, false), 0);
  assert.equal(weakness(WEAK_FROM, false), 0);
  assert.equal(weakness(WEAK_FULL, false), 1);
  assert.ok(Math.abs(weakness((WEAK_FROM + WEAK_FULL) / 2, false) - 0.5) < 1e-9);
  assert.equal(topRate(WEAK_FROM, false), Infinity);
  // Coasting it goes on further up, and leaves the heaviest as they are.
  assert.equal(weakness(0, true), 0);
  assert.equal(weakness(WEAK_FULL, true), 1);
  assert.equal(topRate(WEAK_FULL, true), Infinity);
  assert.ok(weakness(WEAK_FROM, true) === weakness(COAST_FULL, true) && weakness(WEAK_FROM, true) > 0.5);
  for (const alpha of [COAST_FROM, STRONG_FROM]) assert.equal(weakness(alpha, true), 0);
  // Far away it asks for full torque towards the target; too fast for the way left, it brakes.
  const alpha = 0.01;
  assert.ok(heavyCommand(1, 0, alpha, DT) > 1);
  assert.ok(heavyCommand(0.5, 0.1, alpha, DT) < 0);
  assert.ok(Math.abs(heavyCommand(0, 0, alpha, DT)) < 1e-12);
});
test('a heavy stack turns 90° without passing its target, and rests there', () => {
  const f = new Flight(preset('lunar-expedition'), 'orbit');
  try {
    f.step(DT, {});
    const from = f.q.clone();
    f.holdQ = from.clone().multiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(1, 0, 0), Math.PI / 2));
    let peak = 0;
    step(f, 60, {}, () => (peak = Math.max(peak, pitched(from, f))));
    assert.ok(peak < 90.5, `overshoot ${peak}`);
    assert.ok(error(f) < 0.1 && rate(f) < 0.01, `${error(f)}° ${rate(f)}°/s`);
  } finally {
    f.dispose();
  }
});
test('coasting, a craft of 20 to 100°/s² turns without a swing; with its engine burning it keeps the plain command', () => {
  for (const [kind, seconds] of [
    ['first-rocket', 9],
    ['moon-lander', 9],
    ['orbiter', 8],
    ['crew-ship', 7]
  ]) {
    const f = new Flight(preset(kind), 'orbit');
    try {
      f.step(DT, {});
      const from = f.q.clone();
      f.holdQ = from
        .clone()
        .multiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(1, 0, 0), Math.PI / 2));
      let peak = 0;
      step(f, seconds, {}, () => (peak = Math.max(peak, pitched(from, f))));
      assert.ok(peak < 91, `${kind} overshoots to ${peak}`);
      assert.ok(error(f) < 1 && rate(f) < 0.1, `${kind}: ${error(f)}° ${rate(f)}°/s`);
    } finally {
      f.dispose();
    }
  }
  const state = {
    parts: [],
    com: new T.Vector3(),
    wheels: 1,
    thrusters: [],
    shrouded: new Set(),
    principal: new T.Vector3(1, 1, 1),
    frame: new T.Quaternion()
  };
  const between = (WEAK_FROM + COAST_FULL) / 2;
  for (const [thrust, dynamicPressure, coasting] of [
    [[], 0, true],
    [[['engine', 0]], 0, true],
    [[['engine', 5000]], 0, false],
    [[], 200, false]
  ]) {
    controlAcceleration({...state, thrust: new Map(thrust), dynamicPressure});
    assert.equal(weakness(between) > 0, coasting, JSON.stringify({thrust, dynamicPressure}));
  }
});
test('let go of the key, a heavy craft in space stops where it is instead of swinging back', () => {
  for (const kind of ['launcher', 'lunar-expedition', 'cargo-lab']) {
    const f = new Flight(preset(kind), 'orbit');
    try {
      f.step(DT, {});
      const from = f.q.clone();
      while (rate(f) < 3) f.step(DT, {pitch: 1});
      let peak = 0;
      step(f, 40, {}, () => (peak = Math.max(peak, pitched(from, f))));
      assert.ok(peak - pitched(from, f) < 0.5, `${kind} came back ${peak - pitched(from, f)}°`);
      assert.ok(rate(f) < 0.05 && error(f) < 0.2, `${kind}: ${rate(f)}°/s ${error(f)}°`);
    } finally {
      f.dispose();
    }
  }
});
test('in moving air the attitude is held from the moment the key is let go: Atlas does not turn over', () => {
  const f = new Flight(preset('atlas'), 'land'),
    pilot = new AscentPrototype({altitude: 90000});
  try {
    do {
      pilot.update(f);
      f.step(1 / 120);
    } while (f.orbit.altitude < 3000);
    step(f, 3);
    const from = f.q.clone();
    step(f, 1, {pitch: 1});
    let peak = 0;
    step(f, 20, {}, () => (peak = Math.max(peak, Math.abs(pitched(from, f)))));
    assert.ok(peak < 45, `swung ${peak}°`);
    assert.equal(f.crashed, false);
    assert.ok(error(f) < 5, `${error(f)}°`);
  } finally {
    f.dispose();
  }
});
test('following prograde round the orbit, a heavy craft does not trail behind it', () => {
  const f = new Flight(preset('lunar-surface-expedition'), 'orbit');
  try {
    f.sasMode = 'prograde';
    step(f, 120);
    let worst = 0;
    step(f, 120, {}, () => (worst = Math.max(worst, error(f))));
    assert.ok(worst < 0.1, `${worst}°`);
  } finally {
    f.dispose();
  }
});
test('the automatic burn of a stack with its first stage still attached starts on time', () => {
  const f = new Flight(preset('tug-launcher'), 'orbit'),
    s = new ManeuverSession();
  try {
    f.stageNext();
    f.step(DT, {});
    f.maneuver = createManeuverNode(
      maneuverPreview(
        f.pos.clone().add(f.stats.com.clone().applyQuaternion(f.q)),
        f.vel,
        {universalTime: f.universalTime + 200},
        -60,
        f.universalTime
      ),
      f.time
    );
    s.start(f);
    const planned = s.plan.startTime;
    let first = null;
    for (let i = 0; i < 400 * 60 && s.owner; i++) {
      s.step(f, DT);
      if (f.throttle > 0) first ??= f.universalTime;
      f.step(DT);
    }
    assert.equal(s.state, 'complete', s.message);
    assert.ok(first >= planned && first < planned + 0.05);
    assert.ok(Math.hypot(...f.maneuver.remaining) < 0.5);
  } finally {
    f.dispose();
  }
});
test('a game saved in the middle of a turn, or just after the key was let go, settles when loaded', () => {
  for (const [name, turn] of [
    [
      'turning to an attitude',
      f => {
        f.step(DT, {});
        f.holdQ = f.q
          .clone()
          .multiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(1, 0, 0), Math.PI / 2));
        step(f, 10);
      }
    ],
    [
      'key let go',
      f => {
        step(f, 4, {pitch: 1});
        step(f, 0.5);
      }
    ]
  ]) {
    const f = new Flight(preset('lunar-expedition'), 'orbit');
    let restored;
    try {
      turn(f);
      assert.ok(rate(f) > 1, name);
      restored = loadFlight(structuredClone(saveFlight(f)));
      step(restored, 60);
      assert.ok(
        rate(restored) < 0.05 && error(restored) < 0.2,
        `${name}: ${rate(restored)} ${error(restored)}`
      );
    } finally {
      f.dispose();
      restored?.dispose();
    }
  }
});
