// The detailed settings of the automatic ascent (ascent-options.ts): the defaults change nothing, each limit
// holds, the path and the staging are the player's where they say so, a launch into a target's plane arrives in
// it, and the books of its Δv balance. And the automatic burn that goes on to the next stage.
import test from 'node:test';
import assert from 'node:assert/strict';
import {Flight} from '../dist/core.js';
import {preset, PARTS} from '../dist/catalog.js';
import {AscentSession} from '../dist/ascent-session.js';
import {ascentForecast} from '../dist/ascent-estimate.js';
import {ascentOptions, defaultAscentOptions, plannedPath, turnPitch} from '../dist/ascent-options.js';
import {ascentLoads} from '../dist/ascent-record.js';
import {ascentReadout} from '../dist/ascent-status.js';
import {burnStages} from '../dist/burn-estimate.js';
import {launchPhase} from '../dist/auto-warp.js';
import {countdown, planeLaunch} from '../dist/launch-window.js';
import {orbitalAscentSettings} from '../dist/orbital-ascent-settings.js';
import {loadFlight, saveFlight} from '../dist/flight-save.js';
import {createManeuverNode} from '../dist/maneuver-node.js';
import {maneuverPreview} from '../dist/maneuver.js';
import {ManeuverSession} from '../dist/maneuver-session.js';
import {safeStaging} from '../dist/safe-staging.js';
import {centerOfMass} from '../dist/center-of-mass.js';
import {presentAttitude} from '../dist/steered-attitude.js';
const DT = 1 / 120,
  on = value => ({on: true, value});
/** Flies an ascent to its end; `each` sees every step. */
function ascend(kind, options, {altitude = 120000, each = () => {}, limit = 1500, f} = {}) {
  f ??= new Flight(preset(kind), 'land');
  const s = new AscentSession();
  s.start(f, {altitude, options});
  const {pilot} = s;
  for (let i = 0; i < limit * 120 && s.owner; i++) {
    s.step(f, DT);
    if (s.owner && each(f, s, pilot) === false) break;
    f.step(DT);
  }
  return {f, s, pilot};
}
test('what is missing in the settings is the default, numbers out of range are refused with the reason', () => {
  assert.deepEqual(ascentOptions(undefined), defaultAscentOptions());
  assert.deepEqual(ascentOptions({throttle: on(70)}).throttle, on(70));
  for (const [bad, reason] of [
    [{dynamicPressure: on(1)}, /動圧の上限：5〜200/],
    [{acceleration: on(1)}, /加速度の上限：1.2〜20/],
    [{throttle: on(NaN)}, /推力の上限/],
    [{throttle: {on: true, value: '50'}}, /推力の上限/],
    [{lastStage: on(1.5)}, /整数/],
    [{path: {on: true, start: 10, end: 10.5, angle: 30, shape: 100}}, /1 km以上高く/],
    [{stageBefore: -1}, /切り離し前の待ち/]
  ])
    assert.throws(() => ascentOptions(bad), reason);
  // Off the defaults only do they travel with the flight.
  assert.deepEqual(orbitalAscentSettings({altitude: 120000, options: defaultAscentOptions()}), {
    altitude: 120000,
    inclination: 0
  });
  const f = new Flight(preset('launcher'), 'land');
  try {
    f.orbitalAscentSettings = orbitalAscentSettings({altitude: 150000, options: {throttle: on(70)}});
    const back = loadFlight(JSON.parse(JSON.stringify(saveFlight(f))));
    assert.deepEqual(back.orbitalAscentSettings.options.throttle, on(70));
    back.dispose();
  } finally {
    f.dispose();
  }
});
test('the path: its own turn, a bent one, and the plan drawn from it', () => {
  const own = defaultAscentOptions().path;
  assert.equal(turnPitch(0, own), 90);
  assert.equal(turnPitch(800 + 17100, own), 60);
  assert.equal(turnPitch(35000, own), 30);
  const bent = {on: true, start: 1, end: 50, angle: 0, shape: 50};
  assert.equal(turnPitch(50000, bent), 0);
  assert.ok(turnPitch(10000, bent) < turnPitch(10000, {...bent, shape: 100}), 'below 100% it leans early');
  const drawn = plannedPath(bent, 50000);
  assert.ok(drawn.every((p, i) => !i || p.downrange > drawn[i - 1].downrange));
});
test('written out, the default path flies the very same ascent', () => {
  const at = options => {
    const {f} = ascend('atlas', options, {limit: 60});
    const state = [...f.pos.toArray(), ...f.vel.toArray(), f.fuelRatio];
    f.dispose();
    return state;
  };
  const plain = at(undefined);
  assert.deepEqual(at({path: {on: false, start: 2, end: 60, angle: 10, shape: 50}}), plain);
  at({path: {on: true, start: 0.8, end: 35, angle: 30, shape: 100}}).forEach((v, i) =>
    assert.ok(Math.abs(v - plain[i]) < 1e-3, `${v} ${plain[i]}`)
  );
});
test('the limits hold: dynamic pressure, acceleration and throttle, and the banner names the one that acts', t => {
  let pressure = 0,
    acceleration = 0,
    throttle = 0;
  const said = new Set(),
    {f} = ascend(
      'atlas',
      {dynamicPressure: on(10), acceleration: on(2), throttle: on(90)},
      {
        limit: 130,
        each: (f, s, pilot) => {
          const loads = ascentLoads(f);
          pressure = Math.max(pressure, loads.pressure);
          acceleration = Math.max(acceleration, loads.acceleration);
          throttle = Math.max(throttle, f.throttle);
          if (Math.round(f.time * 120) % 60 === 0)
            said.add(ascentReadout(pilot, f, 120000).phase.replace(/\d+%.*/, ''));
        }
      }
    );
  f.dispose();
  t.diagnostic(`q ${pressure.toFixed(2)} kPa, ${acceleration.toFixed(3)} G, ${throttle}`);
  assert.ok(pressure > 9 && pressure <= 10);
  assert.ok(acceleration > 1.95 && acceleration < 2.02);
  assert.ok(throttle <= 0.9);
  for (const limit of ['動圧で推力を抑制中', '加速度で推力を抑制中', '推力の上限'])
    assert.ok(
      [...said].some(phase => phase.includes(limit)),
      limit + ' in ' + [...said].join('/')
    );
});
test('the angle to the air is kept while the atlas turns in it, and a forced roll is flown', () => {
  let worst = 0;
  const {f} = ascend(
    'atlas',
    {angleOfAttack: on(5), roll: on(90)},
    {
      limit: 95,
      each: f => {
        const {pressure, angle} = ascentLoads(f);
        if (pressure > 2.5 && f.telemetry.surfaceSpeed !== 0) worst = Math.max(worst, angle ?? 0);
      }
    }
  );
  try {
    assert.ok(worst < 8, String(worst));
    assert.ok(Math.abs(presentAttitude(f).roll - 90) < 3, String(presentAttitude(f).roll));
  } finally {
    f.dispose();
  }
});
test('staging left to the player: it waits on the pad and at the dry stage, and goes on when it is pressed', () => {
  let ignition = 0,
    dry = 0;
  const {f, s} = ascend(
    'launcher',
    {autostage: false},
    {
      limit: 110,
      each: (f, s, pilot) => {
        if (pilot.waiting === 'ignition' && ++ignition === 240) {
          assert.equal(f.throttle, 0);
          assert.match(ascentReadout(pilot, f, 120000).next, /Space/);
          f.stageNext();
        }
        if (pilot.waiting === 'stage' && ++dry === 120) f.stageNext();
      }
    }
  );
  try {
    assert.equal(ignition, 240);
    assert.equal(dry, 120);
    assert.equal(f.stage, 1);
    assert.equal(s.state, 'running');
    assert.ok(f.throttle > 0 && f.orbit.vertical > 100);
  } finally {
    f.dispose();
  }
});
test('it stages by itself up to the stage it was given, and after its delay', () => {
  const stopped = ascend('launcher', {lastStage: on(0)}, {limit: 100});
  assert.equal(stopped.pilot.waiting, 'stage');
  assert.equal(stopped.f.stage, 0);
  stopped.f.dispose();
  let dry = null,
    staged = null;
  const {f} = ascend(
    'launcher',
    {stageBefore: 2},
    {
      limit: 100,
      each: f => {
        if (dry === null && f.time > 10 && f.throttle === 0) dry = f.time;
        if (staged === null && f.stage === 1) staged = f.time;
      }
    }
  );
  assert.ok(Math.abs(staged - dry - 2) < 0.05, `${dry} ${staged}`);
  f.dispose();
});
test('without the circularisation it ends above the air on the way to its apoapsis; the Δv books balance', t => {
  let start = null;
  const {f, s} = ascend(
    'atlas',
    {circularize: false},
    {
      each: f => {
        start ??= f.vel.length();
      }
    }
  );
  try {
    assert.equal(s.state, 'complete');
    assert.match(s.message, /円軌道化は行いません/);
    assert.ok(f.orbit.altitude >= 70000 && f.orbit.altitude < 71000);
    assert.ok(Math.abs(f.orbit.apoapsis - 120000) < 1500, String(f.orbit.apoapsis));
    assert.ok(f.orbit.periapsis < 0);
    const {expended, gravity, drag, steering, track} = s.record,
      gained = f.vel.length() - start;
    t.diagnostic(JSON.stringify({expended, gravity, drag, steering, gained}));
    assert.ok(Math.abs(expended - gravity - drag - steering - gained) < 0.01 * expended);
    assert.ok(track.length > 60 && track.at(-1).altitude > 69000 && track.at(-1).downrange > 10000);
  } finally {
    f.dispose();
  }
});
test('the forecast says when a craft cannot lift off or cannot reach the orbit, and is silent for those that do', () => {
  const look = (kind, options = {}) => {
    const f = new Flight(preset(kind), 'land'),
      seen = ascentForecast(burnStages(f), ascentOptions(options), 120000);
    f.dispose();
    return seen;
  };
  for (const kind of ['launcher', 'atlas', 'asparagus', 'returner', 'lunar-expedition']) {
    const {lifts, missing} = look(kind);
    assert.equal(lifts, 'yes');
    assert.ok(missing < 0, `${kind} ${missing}`);
  }
  assert.ok(look('rocket').missing > 0, 'the single stage of Pioneer');
  assert.equal(look('launcher', {throttle: on(30)}).lifts, 'no');
});
/** A target on a round orbit of this inclination; the node of its plane is turned by `node` rad. */
function target(inclination, node, epoch) {
  const f = new Flight(preset('orbiter'), 'orbit', epoch),
    r = 600000 + 150000,
    v = Math.sqrt(3.5316e12 / r),
    i = (inclination * Math.PI) / 180;
  // Prograde round +X; the plane's line of nodes at `node`.
  const up = [0, Math.cos(node), Math.sin(node)],
    east = [0, -Math.sin(node), Math.cos(node)];
  f.pos.set(up[0] * r, up[1] * r - 600000, up[2] * r);
  f.vel.set(Math.sin(i) * v, Math.cos(i) * v * east[1], Math.cos(i) * v * east[2]);
  f.step(DT);
  return f;
}
test('a launch into the plane of a 30° target: the time is found, and the orbit lies in that plane', t => {
  const f = new Flight(preset('atlas'), 'land'),
    other = target(30, 0.04, 0);
  try {
    for (let i = 0; i < 120; i++) f.step(DT);
    assert.equal(planeLaunch(f), '', 'nothing to say without a target');
    f.navigationTarget = other;
    const found = planeLaunch(f);
    assert.ok(Math.abs(found.inclination - 30) < 0.5, String(found.inclination));
    assert.ok(found.wait > 10 && found.wait < 21549 / 2, String(found.wait));
    assert.equal(countdown(f, found.epoch), 'wait');
    assert.equal(launchPhase(found.wait).coast, found.wait - 10);
    while (countdown(f, found.epoch) === 'wait') f.step(DT);
    assert.equal(countdown(f, found.epoch), 'launch');
    const s = new AscentSession();
    s.start(f, {altitude: 120000, inclination: found.inclination}, found.normal);
    for (let i = 0; i < 1200 * 120 && s.owner; i++) {
      s.step(f, DT);
      f.step(DT);
    }
    assert.equal(s.state, 'complete', s.message);
    const off = (f.orbit.normal.angleTo(found.normal) * 180) / Math.PI;
    t.diagnostic(`waited ${found.wait.toFixed(0)} s, relative inclination ${off.toFixed(3)}°`);
    assert.ok(off < 0.25);
  } finally {
    f.dispose();
    other.dispose();
  }
});
test('the automatic burn goes on to the next stage only where that is safe, and only when it may', t => {
  const f = new Flight(preset('launcher'), 'orbit');
  try {
    f.stageNext();
    f.step(DT);
    // The first stage is nearly dry.
    for (const id of f.active) for (const tank of f.networks.network.get(id).tanks) f.fuel.set(tank.id, 60);
    f.maneuver = createManeuverNode(
      maneuverPreview(centerOfMass(f), f.vel, {universalTime: 120}, 300, f.universalTime),
      f.time
    );
    const s = new ManeuverSession();
    assert.throws(() => s.start(f, {throttle: 1}), /燃料が不足しています。「自動で次段へ進む」/);
    assert.equal(safeStaging(f), 1);
    s.start(f, {throttle: 1, autostage: true});
    for (let i = 0; i < 400 * 120 && s.owner; i++) {
      s.step(f, DT);
      f.step(DT);
    }
    const left = Math.hypot(...f.maneuver.remaining);
    t.diagnostic(`${s.message}, stage ${f.stage}, left ${left.toFixed(2)} m/s`);
    assert.equal(s.state, 'complete', s.message);
    assert.equal(f.stage, 1);
    assert.ok(left < 0.5);
  } finally {
    f.dispose();
  }
  const g = new Flight(preset('returner'), 'orbit');
  try {
    while (g.stage < 1) g.stageNext();
    // What is left to stage separates the capsule: that is never the burn's to do.
    for (const id of g.fuel.keys()) g.fuel.set(id, 0);
    assert.equal(typeof safeStaging(g), 'string');
    const full = new Flight(preset('launcher'), 'orbit');
    full.stageNext();
    for (const p of full.parts) if (p.stage === 0 && PARTS[p.type].thrust) full.active.delete(p.id);
    assert.match(String(safeStaging(full)), /燃料の残るタンク/);
    full.dispose();
  } finally {
    g.dispose();
  }
});
