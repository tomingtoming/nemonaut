import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {
  TURN_LIMIT,
  angularAcceleration,
  attitudeAuthority,
  tooWeak,
  turnTime,
  weakestStage
} from '../dist/attitude-authority.js';
import {
  attitudeHelp,
  batteryRateText,
  readAttitude,
  sasCaption,
  sasDirectionName,
  sasStateText
} from '../dist/attitude-state.js';
import {PARTS, preset} from '../dist/catalog.js';
import {examples} from '../dist/examples.js';
import {Flight} from '../dist/core.js';
import {spendsPlan} from '../dist/node-timing.js';
import {setSolarWings} from '../dist/solar-wings.js';
import {formatDistance} from '../dist/orbit-readout.js';
const DEG = 180 / Math.PI,
  idle = {manual: false, rails: false},
  sorted = v => [...v].sort((a, b) => a - b);
/** The craft in orbit with its first stage burnt down to a tenth, and full batteries. */
function burntOut(kind, share = 0.1) {
  const f = new Flight(preset(kind), 'orbit');
  for (const g of f.networks.groups)
    if (g.engines.some(p => p.stage === 0))
      for (const tank of g.tanks) f.fuel.set(tank.id, f.fuel.get(tank.id) * share);
  return f;
}
const recharge = f => {
  for (const p of f.parts) if (f.charge.has(p.id)) f.charge.set(p.id, PARTS[p.type].battery);
};
test('the moments of inertia are those the physics uses', () => {
  for (const kind of ['atlas', 'lunar-surface-expedition', 'asparagus', 'docking', 'cargo-lab']) {
    const f = new Flight(preset(kind), 'orbit');
    try {
      f.step(1 / 60, {});
      const solver = f.body.principalInertia(),
        ours = attitudeAuthority(f.parts, {fuel: f.fuel}).inertia.toArray();
      for (const [i, v] of sorted([solver.x, solver.y, solver.z]).entries())
        assert.ok(Math.abs(sorted(ours)[i] - v) < v * 0.01, `${kind}: ${sorted(ours)[i]} against ${v}`);
    } finally {
      f.dispose();
    }
  }
});
test('the turning time told is the one flown, and the limit parts the craft that turn on their battery from those that do not', () => {
  // `flown`: 90° about the weakest axis to rest within 1°, on the craft's own battery.
  for (const [kind, share, holds] of [
    ['launcher', 0.1, true],
    ['lunar-expedition', 0.1, true],
    ['tug-launcher', 1, true],
    ['twin', 0.1, true],
    ['orbiter', 1, true],
    ['asparagus', 1, true],
    ['atlas', 0.1, false],
    ['atlas', 1, false]
  ]) {
    const f = burntOut(kind, share);
    try {
      const a = angularAcceleration(attitudeAuthority(f.parts, {fuel: f.fuel})),
        weakest = Math.min(a.x, a.y, a.z),
        axis = new T.Vector3().setComponent(a.toArray().indexOf(weakest), 1),
        told = turnTime(weakest),
        name = kind + ' ' + share;
      assert.equal(!tooWeak(weakest), holds, name + ' ' + told);
      f.step(1 / 60, {});
      f.holdQ = f.q.clone().multiply(new T.Quaternion().setFromAxisAngle(axis, Math.PI / 2));
      let flown = null;
      for (let i = 0; i < TURN_LIMIT * 60; i++) {
        f.step(1 / 60, {});
        const still = f.omega.length() * DEG < 0.1 && f.q.angleTo(f.holdQ) * DEG < 1;
        flown = still ? (flown ?? i / 60) : null;
      }
      assert.equal(flown !== null, holds, `${name} after ${TURN_LIMIT} s: ${flown}`);
      // Between the two commands (10 to 20°/s²) the time told is up to a third too long.
      const margin = weakest > 10 ? 0.35 : 0.1;
      if (holds) assert.ok(Math.abs(flown - told) < told * margin, `${name}: ${flown} s against ${told} s`);
    } finally {
      f.dispose();
    }
  }
});
test('the workshop warns of a stage too heavy for its wheels in orbit; no example has one', () => {
  const weak = Object.keys(examples).filter(kind => {
    const s = weakestStage(preset(kind), examples[kind][3] === 'land');
    return s && Math.min(s.turn, s.turnRcs ?? Infinity) > TURN_LIMIT;
  });
  assert.deepEqual(weak, []);
  assert.ok(weakestStage(preset('atlas'), true).turn > TURN_LIMIT);
  assert.equal(weakestStage(preset('plane'), true), null, 'no rocket stage');
});
test('the SAS says why it cannot hold the full Atlas: torque, then electricity, and what helps', () => {
  const f = burntOut('atlas');
  // (Its solar wings folded: open they follow the sun and carry the wheels.)
  setSolarWings(f, false);
  try {
    f.stageNext();
    f.step(1 / 60, {});
    f.omega.set(5 / DEG, 0, 0).applyQuaternion(f.q);
    let reading;
    for (let i = 0; i < 6 * 60; i++) {
      f.step(1 / 60, {});
      if (i % 15 === 0) reading = readAttitude(f, idle);
    }
    assert.equal(reading.sas, 'weak');
    assert.equal(sasCaption(f), 'SAS トルク不足');
    assert.ok(Math.abs(reading.rate - 5) < 0.3, String(reading.rate));
    assert.match(sasStateText(reading), /^トルク不足 \d+\.\d°$/);
    assert.ok(reading.battery.rate < -0.5 && reading.battery.left > 60, JSON.stringify(reading.battery));
    assert.equal(attitudeHelp(f, false).key, 'Shift', 'its engine is lit and swivels');
    for (const id of f.charge.keys()) f.charge.set(id, 0);
    f.step(1 / 60, {});
    reading = readAttitude(f, idle);
    assert.equal(reading.sas, 'power');
    assert.equal(sasCaption(f), 'SAS 電力不足');
    assert.equal(batteryRateText(reading.battery), '残量なし');
    // A push turns it, but in space it moves the orbit as well: said, and with a plan waiting no key names it.
    assert.match(attitudeHelp(f, false).text, /弱い噴射.*軌道も少し変わる/);
    // For a plan its time matters: long before the ignition the push would move the orbit under it.
    f.maneuver = {
      complete: false,
      universalTime: f.universalTime + 600,
      impulse: [100, 0, 0],
      remaining: [100, 0, 0]
    };
    assert.match(
      attitudeHelp(f, false).text,
      /点火の直前（60秒前から）に弱い噴射（\d+%・約\d+ m\/s）で回せる/
    );
    assert.equal(attitudeHelp(f, false).key, '');
    f.maneuver = null;
    // With the engine pushing, its gimbal steers without electricity.
    f.throttle = 0.2;
    for (let i = 0; i < 30; i++) f.step(1 / 60, {});
    reading = readAttitude(f, idle);
    assert.equal(reading.sas, 'thrust');
    assert.match(sasStateText(reading), /^噴射で操舵中/);
    assert.equal(sasCaption(f), 'SAS ON');
    assert.equal(attitudeHelp(f, false), null);
    f.sas = false;
    assert.equal(sasCaption(f), 'SAS OFF');
  } finally {
    f.dispose();
  }
});
test('the light upper stage of the same rocket holds, and only the craft with RCS is told to use it', () => {
  const tug = new Flight(preset('rcs'), 'orbit');
  try {
    tug.omega.set(0.08, 0, 0);
    for (let i = 0; i < 5 * 60; i++) {
      tug.step(1 / 60, {});
      if (i % 15 === 0) readAttitude(tug, idle);
    }
    assert.equal(readAttitude(tug, idle).sas, 'weak');
    assert.equal(attitudeHelp(tug, false).key, 'R');
    tug.rcsEnabled = true;
    for (let i = 0; i < 10 * 60; i++) tug.step(1 / 60, {});
    assert.equal(readAttitude(tug, idle).sas, 'holding');
    assert.equal(readAttitude(tug, {manual: true, rails: false}).sas, 'manual');
    assert.equal(readAttitude(tug, {manual: false, rails: true}).sas, 'rails');
  } finally {
    tug.dispose();
  }
});
test('thrust counts as the burn of a plan only along it and near its time', () => {
  const node = {direction: new T.Vector3(0, 0, 1), onAlignment: false},
    along = new T.Vector3(0, 0.1, 5000),
    across = new T.Vector3(5000, 0, 0);
  assert.equal(spendsPlan(node, along, 900), false, '15 minutes early');
  assert.equal(spendsPlan(node, along, 5), true);
  assert.equal(spendsPlan(node, along, -40), true, 'late');
  assert.equal(spendsPlan(node, across, 0), false);
  assert.equal(spendsPlan({...node, onAlignment: true}, along, 900), true);
});
test('distances between craft read in one form, and an SAS direction names its frame in target mode', () => {
  assert.equal(formatDistance(1814351.1), '1814.4 km');
  assert.equal(formatDistance(4321.4), '4321 m');
  assert.equal(formatDistance(12.34), '12.3 m');
  assert.equal(sasDirectionName('prograde', 'orbit'), '順行');
  assert.equal(sasDirectionName('prograde', 'target', 'orbit'), '軌道順行');
  assert.equal(sasDirectionName('retrograde', 'target', 'surface'), '対地逆行');
  assert.equal(sasDirectionName('hold', 'target'), '保持');
});
