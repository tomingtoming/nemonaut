// Reaction wheels as parts of their own: what they weigh and give, that they turn a craft as those of the capsules do, what the
// hall says of them, and the wheel one sees turning.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {PARTS, spec} from '../dist/catalog.js';
import '../dist/sample-craft.js';
import {CraftBuilder, body, round} from '../dist/craft-builder.js';
import {completeShapes} from '../dist/reshape.js';
import {Flight} from '../dist/core.js';
import {
  TURN_LIMIT,
  WHEEL_PARTS,
  angularAcceleration,
  attitudeAuthority,
  weakestStage
} from '../dist/attitude-authority.js';
import {attitudeHelp, readAttitude, sasCaption} from '../dist/attitude-state.js';
import {powerReport} from '../dist/power-report.js';
import {partOperations} from '../dist/action-groups.js';
import {onShelves, searchText} from '../dist/library-plan.js';
import {finds} from '../dist/part-search.js';
import {COAST_FROM, STRONG_FROM, STRONG_FULL, weakness} from '../dist/sas-gain.js';
import {FULL, IDLE, fitWheel, rotorSpeed, updateWheel, wheelShare} from '../dist/reaction-wheels.js';

const DEG = 180 / Math.PI,
  craft = list => {
    const c = new CraftBuilder('vab');
    let last = null;
    for (const x of list) last = last ? c.join(last, x) : c.root(x, [0, 20, 0]);
    return completeShapes(c.done());
  },
  tank = (long, wide = 2.5) => body(long, round(wide), round(wide), {use: 'tank'}),
  cone = body(1, round(1.25), round(2.5)),
  /** A ship of 33 t with its tanks full, and the same with the large wheel under the capsule or at the engine. */
  plain = craft(['capsule', cone, tank(8), 'engineVacLarge']),
  high = craft(['capsule', cone, 'reactionWheelLarge', tank(8), 'engineVacLarge']),
  low = craft(['capsule', cone, tank(8), 'reactionWheelLarge', 'engineVacLarge']);
/** Turns a craft in space about its slowest axis by the SAS: seconds to rest, and how it stands at the end. */
function turn(parts, {angle = 90, seconds = 60, prepare = () => {}} = {}) {
  const f = new Flight(parts, 'orbit');
  try {
    prepare(f);
    const a = angularAcceleration(attitudeAuthority(f.parts, {fuel: f.fuel})).toArray(),
      axis = new T.Vector3().setComponent(a.indexOf(Math.min(...a)), 1);
    f.step(1 / 60, {});
    f.holdQ = f.q.clone().multiply(new T.Quaternion().setFromAxisAngle(axis, angle / DEG));
    let rest = null,
      swing = 0,
      over = 0;
    for (let i = 0; i < seconds * 60; i++) {
      f.step(1 / 60, {});
      const rate = f.omega.length() * DEG;
      rest = rate < 0.1 && f.q.angleTo(f.holdQ) * DEG < 1 ? (rest ?? i / 60) : null;
      const to = f.q.clone().invert().multiply(f.holdQ);
      over = Math.max(over, -2 * Math.asin(axis.dot(to) * Math.sign(to.w)) * DEG);
      if (i > (seconds - 10) * 60) swing = Math.max(swing, rate);
    }
    return {rest, swing, over, off: f.q.angleTo(f.holdQ) * DEG, mass: f.stats.mass};
  } finally {
    f.dispose();
  }
}

test('three sizes; the stronger the more a kilogram gives, and none better than the capsules have them', () => {
  assert.deepEqual(
    WHEEL_PARTS.map(type => [PARTS[type].size[0], PARTS[type].reactionTorque]),
    [
      [0.625, 2000],
      [1.25, 8000],
      [2.5, 30000]
    ]
  );
  const each = WHEEL_PARTS.map(type => PARTS[type].mass / (PARTS[type].reactionTorque / 1000));
  assert.ok(each[0] > each[1] && each[1] > each[2], each.join());
  // A sixth of the capsule for its 7 kN·m is 15 kg for each.
  assert.ok(each.every(kg => kg > 12 && kg <= 20));
  for (const type of WHEEL_PARTS) {
    const d = PARTS[type];
    assert.ok(!d.hidden && d.size[1] <= 0.35 * d.size[0], type + ' is low');
    assert.deepEqual(d.stackDiameters, [d.size[0], d.size[0]]);
    assert.ok(
      partOperations({type}).some(o => /リアクションホイール/.test(o.label ?? o.name ?? JSON.stringify(o))),
      'it is switched for each part'
    );
  }
});
test('found by every word for it, beside the thrusters that turn a craft as well', () => {
  for (const word of ['リアクションホイール', 'ホイール', '姿勢', 'SAS', 'reaction wheel', 'りあくしょん'])
    for (const type of WHEEL_PARTS) assert.ok(finds(searchText(type), word), word + ' ' + type);
  const [row] = onShelves([...WHEEL_PARTS, 'rcs'].map(type => [type, PARTS[type]]));
  assert.equal(row.heading, '姿勢制御');
  assert.equal(row.entries.length, 4);
});
test('from 5 to 60 t no ship turns slower for a wheel, and none passes its target by a degree', () => {
  const small = (l, wheel) =>
    craft(['capsule', ...wheel, body(l, round(1.25), round(1.25), {use: 'tank'}), 'engine']);
  const ships = [
    ...[3.8, 6].map(l => [small(l, []), small(l, ['reactionWheel'])]),
    ...[1, 2, 3, 4, 5, 6, 8, 11, 15].map(l => [
      craft(['capsule', cone, tank(l), 'engineVacLarge']),
      craft(['capsule', cone, 'reactionWheelLarge', tank(l), 'engineVacLarge'])
    ])
  ];
  for (const pair of ships) {
    const [without, with_] = pair.map(parts => turn(parts));
    assert.ok(
      with_.rest < without.rest,
      `${with_.mass} kg: ${without.rest} s, with the wheel ${with_.rest} s`
    );
    for (const t of [without, with_]) assert.ok(t.over < 1, `${t.mass} kg passes its target by ${t.over}°`);
  }
});
test('a ship of 33 t turns twice as quickly with the large one, wherever it stands, and rests without a swing', () => {
  const without = turn(plain),
    above = turn(high),
    below = turn(low);
  assert.ok(without.mass > 30000, String(without.mass));
  assert.ok(above.rest < 0.6 * without.rest, `${above.rest} s against ${without.rest} s`);
  for (const t of [above, below]) assert.ok(t.swing < 0.01 && t.off < 0.05, JSON.stringify(t));
  assert.ok(Math.abs(above.rest - below.rest) < 0.05 * above.rest, `${above.rest} s and ${below.rest} s`);
});
test('switched off, for the craft or for the part, it is dead weight', () => {
  const wheel = high.find(p => p.type === 'reactionWheelLarge'),
    off = turn(high.map(p => (p === wheel ? {...p, reactionEnabled: false} : p))),
    without = turn(plain);
  assert.ok(Math.abs(off.rest - without.rest) < 1.5, `${off.rest} s and ${without.rest} s`);
  const f = new Flight(high, 'orbit');
  try {
    f.step(1 / 60, {pitch: 1});
    const {uses} = powerReport(f),
      line = uses.find(u => u.name === PARTS.reactionWheelLarge.name);
    // One EC a second for each kN·m and axis.
    assert.ok(Math.abs(line.rate - 30) < 1e-6, JSON.stringify(uses));
    f.reactionEnabled = false;
    f.step(1 / 60, {pitch: 1});
    assert.ok(!powerReport(f).uses.some(u => u.name === PARTS.reactionWheelLarge.name));
  } finally {
    f.dispose();
  }
});
test('with an empty battery it does nothing, and the game says why', () => {
  const f = new Flight(high, 'orbit');
  try {
    f.stageNext();
    f.step(1 / 60, {});
    for (const id of f.charge.keys()) f.charge.set(id, 0);
    f.omega.set(3 / DEG, 0, 0).applyQuaternion(f.q);
    for (let i = 0; i < 300; i++) f.step(1 / 60, {});
    assert.ok(Math.abs(f.omega.length() * DEG - 3) < 0.05, 'it turns on as it did');
    assert.equal(readAttitude(f, {manual: false, rails: false}).sas, 'power');
    assert.equal(sasCaption(f), 'SAS 電力不足');
    assert.match(attitudeHelp(f, false).text, /^電力切れでSASが効かない/);
    const wheel = f.parts.find(p => p.type === 'reactionWheelLarge');
    assert.equal(wheelShare(f, wheel), 0);
  } finally {
    f.dispose();
  }
});
test('a craft far too light for its wheels comes to rest and does not shiver', () => {
  const adapter = wide => body(0.3, round(1.25), round(wide));
  for (const [name, list] of [
    ['the probe alone', ['probe']],
    ['with the small one', ['probe', adapter(0.625), 'reactionWheelSmall']],
    ['with the large one', ['probe', adapter(2.5), 'reactionWheelLarge']],
    ['with three', ['probe', 'reactionWheel', 'reactionWheel', 'reactionWheel']]
  ])
    for (const angle of [5, 90]) {
      const t = turn(craft(list), {angle, seconds: 25});
      assert.ok(t.rest !== null && t.rest < 6 && t.swing < 0.05, `${name}, ${angle}°: ${JSON.stringify(t)}`);
    }
  // Between the two bounds everything flies as it did.
  assert.equal(weakness(COAST_FROM, true), 0);
  assert.equal(weakness(STRONG_FROM), 0);
  assert.equal(weakness(STRONG_FULL), 1);
});
test('the hall reckons what a wheel brings, and proposes the least that is enough', () => {
  const ship = (...wheel) => craft(['probe', cone, ...wheel, tank(20), tank(20), tank(20), 'engineVacLarge']),
    slow = weakestStage(ship(), false);
  assert.ok(slow.turn > TURN_LIMIT, String(slow.turn));
  assert.equal(slow.without, null);
  assert.ok(slow.helps && slow.helps.turn <= TURN_LIMIT, JSON.stringify(slow.helps));
  const made = weakestStage(ship('reactionWheelLarge'), false);
  assert.ok(made.turn <= slow.helps.turn * 1.05, JSON.stringify(made));
  assert.ok(Math.abs(made.without - slow.turn) < 0.1 * slow.turn);
  assert.equal(made.helps, null);
  // None is proposed that is wider than the craft.
  const thin = weakestStage(
    craft(['probe', tank(20, 1.25), tank(20, 1.25), tank(20, 1.25), 'engine']),
    false
  );
  assert.ok(!thin.helps || thin.helps.type !== 'reactionWheelLarge');
});
test('the wheel one sees gathers speed while it turns the craft, and idles otherwise', () => {
  const visual = new T.Group(),
    rotor = new T.Group(),
    o = new T.Group(),
    p = {type: 'reactionWheel'};
  rotor.name = 'Rotor';
  visual.add(rotor);
  fitWheel(o, visual);
  const f = {
      universalTime: 0,
      crashed: false,
      reactionEnabled: true,
      telemetry: {commands: {pitch: 0, yaw: 0, roll: 0}, power: {ratio: 1, stored: 100, generation: 0}}
    },
    run = seconds => {
      for (let i = 0; i < seconds * 60; i++) {
        f.universalTime += 1 / 60;
        updateWheel(o, f, p);
      }
      return rotorSpeed(o);
    };
  assert.ok(Math.abs(run(6) - IDLE) < 0.1);
  f.telemetry.commands.yaw = -1;
  assert.ok(run(3) > 0.95 * FULL);
  f.telemetry.commands.yaw = 0;
  assert.ok(run(2) < 0.6 * FULL && rotorSpeed(o) > IDLE);
  f.telemetry.power = {ratio: 0, stored: 0, generation: 0};
  run(20);
  const stands = rotor.rotation.y;
  run(1);
  assert.ok(Math.abs(rotor.rotation.y - stands) < 0.01, 'without electricity it stands');
  assert.equal(wheelShare({...f, reactionEnabled: false}, p), 0);
  assert.equal(spec(p).control, undefined);
});
