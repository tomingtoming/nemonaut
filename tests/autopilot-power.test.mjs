import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {
  angularAcceleration,
  attitudeAuthority,
  turnCharge,
  turnTime,
  turnTimeLeft
} from '../dist/attitude-authority.js';
import {readAttitude, sasStateText} from '../dist/attitude-state.js';
import {
  POWERLESS,
  powerTrouble,
  turnShortage,
  holdRunsOut,
  wheelsFallShort,
  waitForPower
} from '../dist/autopilot-power.js';
import {autopilotStatus, registerAutopilot, registerAutopilotTrouble} from '../dist/autopilot-status.js';
import {PARTS, preset} from '../dist/catalog.js';
import {Flight} from '../dist/core.js';
import {solarGeneration} from '../dist/power.js';
import {RealWarp} from '../dist/real-warp.js';
import {burningStageFuel, separationFuelLevels} from '../dist/stage-fuel.js';
const DEG = 180 / Math.PI,
  idle = {manual: false, rails: false},
  rails = {manual: false, rails: true};
function craft(kind, {stages = 0, share = 1, charge} = {}) {
  const f = new Flight(preset(kind), 'orbit');
  for (let i = 0; i < stages; i++) f.stageNext();
  for (const [id, v] of f.fuel) f.fuel.set(id, v * share);
  if (charge !== undefined) setCharge(f, charge);
  f.step(1 / 60, {});
  return f;
}
function setCharge(f, total) {
  let left = total;
  for (const p of f.parts)
    if (f.charge.has(p.id)) {
      const put = Math.min(left, PARTS[p.type].battery);
      f.charge.set(p.id, put);
      left -= put;
    }
}
const torqueOf = f => f.parts.reduce((s, p) => s + (PARTS[p.type].reactionTorque ?? 0), 0);
/** Turns `f` by `angle` degrees about its slowest axis. */
function turnBy(f, angle) {
  const a = angularAcceleration(attitudeAuthority(f.parts, {fuel: f.fuel})),
    weakest = Math.min(a.x, a.y, a.z),
    axis = new T.Vector3().setComponent(a.toArray().indexOf(weakest), 1);
  f.sas = true;
  f.sasMode = 'hold';
  f.holdQ = f.q.clone().multiply(new T.Quaternion().setFromAxisAngle(axis, angle / DEG));
  return weakest;
}
test('the electricity told for a turn is the one the wheels use', () => {
  for (const [kind, options] of [
    ['twin', {stages: 1}],
    ['asparagus', {}],
    ['asparagus', {stages: 2, share: 0.5}],
    ['lunar-expedition', {stages: 1}],
    ['launcher', {stages: 1}],
    ['tug-launcher', {stages: 1}]
  ])
    for (const angle of [30, 90, 170]) {
      const f = craft(kind, options);
      try {
        const told = turnCharge(angle, turnBy(f, angle), torqueOf(f));
        let used = 0;
        for (let i = 0; i < 160 * 60; i++) {
          f.step(1 / 60, {});
          used += f.telemetry.power.consumption / 60;
          if (f.omega.length() * DEG < 0.1 && f.q.angleTo(f.holdQ) * DEG < 1) break;
        }
        assert.ok(told > used * 0.85 && told < used * 1.35, `${kind} ${angle}: ${told} against ${used}`);
      } finally {
        f.dispose();
      }
    }
});
test('the time left of a turn counts down to its end', () => {
  assert.ok(Math.abs(turnTimeLeft(90, 0, 0.3) - turnTime(0.3)) < 1e-6);
  const f = craft('asparagus', {stages: 2, share: 0.6});
  try {
    turnBy(f, 166);
    const told = [];
    let end = null;
    for (let i = 0; i < 120 * 60 && end === null; i++) {
      f.step(1 / 60, {});
      if (i % 15) continue;
      const r = readAttitude(f, idle);
      if (r.sas === 'holding') end = i / 60;
      else if (r.arrival !== null) told.push([i / 60, r.arrival]);
      if (i === 600) assert.match(sasStateText(r), /^回頭中 \d+\.\d° · あと \d+秒$/);
    }
    assert.ok(end > 50 && end < 90, String(end));
    for (const [at, left] of told)
      assert.ok(Math.abs(at + left - end) < 12, `at ${at} s: ${left} s left, ended at ${end} s`);
  } finally {
    f.dispose();
  }
});
test('the time the battery lasts does not jump about during a turn', () => {
  const f = craft('asparagus', {stages: 2, share: 0.6, charge: 157});
  try {
    turnBy(f, 166);
    const told = [];
    let changes = 0,
      low = false;
    for (let i = 0; i < 60 * 60; i++) {
      f.step(1 / 60, {});
      if (i % 15) continue;
      const {battery} = readAttitude(f, idle);
      if (i > 15 * 60 && battery.left) told.push(battery.left);
      if (battery.low !== low) changes++;
      low = battery.low;
    }
    assert.ok(changes <= 2, 'the colour changed ' + changes + ' times');
    const steps = told.slice(4).map((v, i) => Math.abs(v - told[i]));
    assert.ok(Math.max(...steps) < 30, 'within a second: ' + Math.max(...steps));
  } finally {
    f.dispose();
  }
});
test('a burn warns when the turn costs more than there is, and only then', () => {
  for (const [charge, short] of [
    [0, true],
    [20, true],
    [200, false]
  ]) {
    const f = craft('asparagus', {stages: 2, share: 0.6, charge});
    try {
      const behind = new T.Vector3(0, -1, 0.1).applyQuaternion(f.q),
        text = turnShortage(f, behind, 600);
      assert.equal(!!text, short, charge + ' EC: ' + text);
      if (short) assert.match(text, /^電力が足りない見込み：回頭と保持に約\d+ EC・残り\d+ EC$/);
      assert.equal(turnShortage(f, new T.Vector3(0, 1, 0).applyQuaternion(f.q)), '', 'it points there');
      // Panels that go on charging until the ignition count.
      f.telemetry.power.generation = 1;
      assert.equal(turnShortage(f, behind, 600), '');
    } finally {
      f.dispose();
    }
  }
});
const phase = {
  key: 'burn',
  event: '点火まで',
  eventIn: 1500,
  coast: 1400,
  rails: '姿勢合わせ中',
  physical: 0,
  hold: '姿勢合わせ中'
};
test('without electricity the autopilot says so with what helps, and its warp waits', () => {
  const f = craft('asparagus', {stages: 2, share: 0.6, charge: 0});
  registerAutopilot(() => ({id: 'burn', name: '自動噴射', phase: '姿勢合わせ', next: '', stop() {}}));
  registerAutopilotTrouble(() => powerTrouble(f, false));
  try {
    turnBy(f, 120);
    f.step(1 / 60, {});
    readAttitude(f, idle);
    const {phase: doing, next, warn} = autopilotStatus();
    assert.deepEqual([doing, warn], [POWERLESS, true]);
    assert.match(next, /弱い噴射（\d+%・約\d+ m\/s）で回せる/);
    const held = waitForPower(f, phase);
    assert.deepEqual([held.coast, held.physical, held.hold], [0, 0, '電力切れ']);
    // On its way with some charge again: the autopilot's own words, and the warp as ever.
    setCharge(f, 100);
    f.step(1 / 60, {});
    readAttitude(f, idle);
    assert.equal(autopilotStatus().phase, '姿勢合わせ');
    assert.equal(waitForPower(f, phase), phase);
  } finally {
    registerAutopilotTrouble(() => null);
    f.dispose();
  }
});
test('panels in the sun: a strong craft goes on turning, a weak one charges on rails until the turn is paid for', () => {
  const light = (kind, options) => {
    const f = craft(kind, options);
    let best = [0, f.q.clone()];
    for (let i = 0; i < 300; i++) {
      const q = new T.Quaternion(
          Math.sin(i),
          Math.cos(i * 1.7),
          Math.sin(i * 2.3),
          Math.cos(i * 0.6)
        ).normalize(),
        made = solarGeneration(f.parts, f.pos, q, f.universalTime);
      if (made > best[0]) best = [made, q];
    }
    assert.ok(best[0] > 0.3, kind + ' has the sun: ' + best[0]);
    f.q.copy(best[1]);
    f.omega.set(0, 0, 0);
    turnBy(f, 120);
    f.step(1 / 60, {});
    readAttitude(f, idle);
    return f;
  };
  const strong = light('lunar-expedition', {stages: 1, charge: 0});
  try {
    assert.equal(powerTrouble(strong, false), null);
    assert.equal(waitForPower(strong, phase), phase);
    // Behind the planet nothing comes in.
    strong.telemetry.power.generation = 0;
    strong.telemetry.power.eclipse = true;
    readAttitude(strong, idle);
    assert.match(powerTrouble(strong, false).next, /日なたに出るまで/);
    assert.equal(waitForPower(strong, phase).coast, 0);
  } finally {
    strong.dispose();
  }
  const weak = light('atlas', {charge: 0});
  try {
    assert.equal(powerTrouble(weak, false).phase, POWERLESS);
    const charging = waitForPower(weak, phase);
    assert.deepEqual([charging.coast, charging.rails, charging.hold], [1400, '', '']);
    readAttitude(weak, rails);
    assert.match(powerTrouble(weak, false).next, /^充電を待っています/);
    setCharge(weak, 1e6);
    assert.equal(waitForPower(weak, phase), phase);
  } finally {
    weak.dispose();
  }
});
test('the fuel beside the altitude is that of the tanks that run dry next', () => {
  const f = new Flight(preset('asparagus'), 'land'),
    now = () => burningStageFuel(f.parts, f.fuel, f.active, f.stage);
  try {
    assert.equal(now().outer, null, 'on the pad: the whole stage');
    f.stageNext();
    const outer = separationFuelLevels(f.parts, f.fuel).get(1);
    assert.deepEqual([now().outer, now().stage, now().remaining], [1, 0, outer.remaining]);
    while (separationFuelLevels(f.parts, f.fuel).get(1).remaining > 1) {
      const before = now().remaining;
      for (const g of f.networks.groups) for (const t of g.tanks) f.fuel.set(t.id, f.fuel.get(t.id) * 0.5);
      assert.ok(now().remaining < before);
    }
    assert.ok(now().remaining / now().capacity < 0.01, 'empty when they can go');
    f.stageNext();
    assert.equal(now().outer, null);
  } finally {
    f.dispose();
  }
});
test('the shortage told covers what a turn to the ignition really takes, and spares a craft with plenty', () => {
  // Trident as it circles, with 41 m/s to burn far ahead: the wheels turn it, settle it and hold it.
  for (const angle of [45, 90, 138, 170]) {
    const f = craft('asparagus', {stages: 2, share: 0.95});
    let used = 0;
    try {
      turnBy(f, angle);
      for (let i = 0; i < 400 * 60; i++) {
        f.step(1 / 60, {});
        used += f.telemetry.power.consumption / 60;
      }
      const g = craft('asparagus', {stages: 2, share: 0.95});
      const least = [...Array(200).keys()].find(ec => {
        setCharge(g, ec);
        return !wheelsFallShort(g, angle, 400);
      });
      g.dispose();
      assert.ok(least > used && least < used * 1.35 + 3, `${angle}°: ${least} EC asked, ${used} used`);
      assert.ok(least < 90, 'no alarm with 90 EC and more');
    } finally {
      f.dispose();
    }
  }
});
test('a pointed craft whose charge is all but gone does not count as held until the burn is over', () => {
  for (const [charge, out] of [
    [0, true],
    [1.5, true],
    [60, false]
  ]) {
    const f = craft('asparagus', {stages: 2, share: 0.9, charge});
    try {
      assert.equal(holdRunsOut(f, 600, false), out, charge + ' EC');
    } finally {
      f.dispose();
    }
  }
});
test('the speed that time warp really reaches is told while it stays behind, whatever else the line says', () => {
  const real = new RealWarp(),
    f = {universalTime: 0},
    run = (level, rate, seconds, from) => {
      let note = '';
      for (let t = 0; t <= seconds * 1000; t += 50) {
        f.universalTime += (rate * 50) / 1000;
        note = real.note(from + t, f, level);
      }
      return note;
    };
  assert.equal(run(50, 49, 4, 0), '');
  assert.equal(run(50, 6, 4, 4050), ' · 実際は約6倍（端末の処理待ち）');
  assert.equal(run(50, 48, 4, 8100), '');
  assert.equal(run(1, 1, 4, 12150), '');
  // After a pause nothing is said until it is measured again.
  assert.equal(real.note(90000, f, 50), '');
});
