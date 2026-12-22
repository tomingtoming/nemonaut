// Autopilots taken over and given back: an automatic burn stopped half way and started again, an ascent
// stopped in flight and engaged again, and attitude keys held while either flies. Flown through the real
// actuators and compared with the uninterrupted flight.
import test from 'node:test';
import assert from 'node:assert/strict';
import {Flight} from '../dist/core.js';
import {preset} from '../dist/catalog.js';
import {maneuverPreview} from '../dist/maneuver.js';
import {createManeuverNode} from '../dist/maneuver-node.js';
import {ManeuverSession} from '../dist/maneuver-session.js';
import {AscentSession} from '../dist/ascent-session.js';
import {CruisePilot} from '../dist/cruise-pilot.js';
import {bodyAltitude, bodyUp} from '../dist/celestial.js';
import {orbitInclination} from '../dist/ascent-plane.js';
import {radial} from '../dist/planet.js';
import {centerOfMass} from '../dist/center-of-mass.js';
import * as T from 'three';

const DT = 1 / 120;
const orbit = f => ({ap: f.orbit.apoapsis, pe: f.orbit.periapsis, fuel: f.fuelRatio, time: f.time});
/** 60 m/s prograde at 10%, 90 s ahead. `event(f, s, t)` may stop the session, or return the pitch keys held. */
function burn(event = () => {}, {impulse = 60} = {}) {
  const f = new Flight(preset('rocket'), 'orbit'),
    s = new ManeuverSession();
  try {
    f.stageNext();
    f.maneuver = createManeuverNode(
      maneuverPreview(
        f.pos.clone().add(f.stats.com.clone().applyQuaternion(f.q)),
        f.vel,
        {universalTime: 90},
        impulse,
        f.universalTime
      ),
      f.time
    );
    s.start(f, {throttle: 0.1});
    let idle = 0,
      restarts = 0,
      late = false;
    for (let i = 0; i < 900 * 120; i++) {
      const pitch = (s.owner && event(f, s, i * DT)) || 0;
      if (s.owner) s.step(f, DT, pitch !== 0);
      else if (s.state === 'cancelled' && restarts < 1) {
        idle += DT;
        if (idle >= 10) {
          restarts++;
          s.start(f, {throttle: 0.1});
          late = s.plan.late === true;
        }
      } else break;
      f.step(DT, {pitch});
    }
    return {...orbit(f), state: s.state, message: s.message, left: Math.hypot(...f.maneuver.remaining), late};
  } finally {
    f.dispose();
  }
}
const left = s => Math.hypot(...s.node.remaining);
test('a burn stopped at half its Δv and started again 10 s later ends in the orbit of the uninterrupted one', t => {
  const whole = burn(),
    resumed = burn((f, s) => {
      if (s.state === 'burning' && left(s) < 30 && !s.resumed) s.stop();
    });
  t.diagnostic(JSON.stringify({whole, resumed}));
  assert.equal(whole.state, 'complete', whole.message);
  assert.equal(resumed.state, 'complete', resumed.message);
  assert.equal(resumed.late, true, 'the rest burns now, not at a past time');
  assert.ok(resumed.left < 0.5);
  assert.ok(Math.abs(resumed.ap - whole.ap) < 1000, `${resumed.ap} ${whole.ap}`);
  assert.ok(Math.abs(resumed.pe - whole.pe) < 1000, `${resumed.pe} ${whole.pe}`);
  assert.ok(Math.abs(resumed.fuel - whole.fuel) < 0.002);
});
test('a finished node says that it is done instead of burning again', () => {
  const f = new Flight(preset('rocket'), 'orbit');
  try {
    f.stageNext();
    f.maneuver = createManeuverNode(
      maneuverPreview(f.pos.clone(), f.vel, {universalTime: 90}, 30, f.universalTime),
      f.time
    );
    f.maneuver.remaining = f.maneuver.remaining.map(x => x * 0.005);
    f.maneuver.complete = true;
    assert.throws(() => new ManeuverSession().start(f), /噴射済みです（残り 0\.15 m\/s）/);
  } finally {
    f.dispose();
  }
});
for (const [name, held] of [
  ['before the ignition', (f, s, t) => (t > 40 && t < 42 ? 1 : 0)],
  ['across the ignition', (f, s, t) => (t > 79 && t < 83 ? 1 : 0)],
  ['during the burn', (f, s) => (left(s) < 40 && left(s) > 38 ? 1 : 0)]
])
  test(`an attitude key held ${name} is flown, and the burn realigns and completes`, t => {
    const whole = burn();
    let seen = false,
      worst = 0;
    const flown = burn((f, s, time) => {
      const pitch = held(f, s, time);
      if (pitch) seen = true;
      if (seen && Number.isFinite(s.angle)) worst = Math.max(worst, s.angle);
      return pitch;
    });
    t.diagnostic(JSON.stringify({whole, flown, worstDegrees: (worst * 180) / Math.PI}));
    assert.ok(seen);
    assert.ok(worst > (5 * Math.PI) / 180, 'the key turned the vessel');
    assert.equal(flown.state, 'complete', flown.message);
    assert.ok(Math.abs(flown.ap - whole.ap) < 1500);
    assert.ok(Math.abs(flown.pe - whole.pe) < 1500);
    assert.ok(Math.abs(flown.fuel - whole.fuel) < 0.003);
  });

/** The preset to 100 km; `stopAt(f)` stops the ascent once, `gap` s later it is engaged again. */
function ascent(kind, {stopAt, gap = 5, keys = () => 0, limit = 1500, inclination = 0, meanwhile = {}} = {}) {
  const f = new Flight(preset(kind), 'land'),
    s = new AscentSession();
  try {
    s.start(f, {altitude: 100000, inclination});
    let idle = null;
    for (let i = 0; i < limit * 120 && !f.crashed; i++) {
      if (s.owner) {
        if (stopAt && idle === null && f.orbit && stopAt(f, s)) {
          s.stop();
          idle = 0;
        }
      } else if (idle !== null && idle < gap) idle += DT;
      else if (idle !== null && idle !== Infinity) {
        s.start(f, {altitude: 100000, inclination});
        assert.equal(s.joined, true);
        idle = Infinity;
      } else break;
      const pitch = s.owner ? keys(f, s) : 0;
      s.step(f, DT, pitch !== 0);
      f.step(DT, s.owner || !(idle < 1.5) ? {pitch} : meanwhile);
    }
    return {
      ...orbit(f),
      inclination: orbitInclination(radial(centerOfMass(f)), f.vel),
      state: s.state,
      message: s.message,
      crashed: f.crashed
    };
  } finally {
    f.dispose();
  }
}
const near = (flown, whole, fuel) => {
  assert.equal(flown.state, 'complete', flown.message);
  assert.ok(flown.pe >= 98000 && flown.ap <= 102000, `${flown.pe} ${flown.ap}`);
  assert.ok(Math.abs(flown.fuel - whole.fuel) < fuel, `${flown.fuel} against ${whole.fuel}`);
};
for (const kind of ['launcher', 'atlas'])
  test(`${kind}: the ascent stopped at 8 km, at 40 km or in the coast is engaged again and reaches the orbit`, t => {
    const whole = ascent(kind),
      at8 = ascent(kind, {stopAt: f => f.orbit.altitude > 8000}),
      at40 = ascent(kind, {stopAt: f => f.orbit.altitude > 40000}),
      coast = ascent(kind, {stopAt: (f, s) => s.pilot.insertion === 'coast' && f.orbit.altitude > 75000});
    t.diagnostic(JSON.stringify({whole, at8, at40, coast}));
    near(at8, whole, 0.04);
    near(at40, whole, 0.01);
    near(coast, whole, 0.01);
  });
test('yawed off its plane by hand and stopped, the ascent joins the nearest plane and reaches its inclination', t => {
  for (const inclination of [0, 30]) {
    const flown = ascent('launcher', {
      stopAt: f => f.orbit.altitude > 8000,
      meanwhile: {yaw: 1},
      inclination
    });
    t.diagnostic(JSON.stringify(flown));
    assert.equal(flown.state, 'complete', flown.message);
    assert.ok(flown.pe >= 98000 && flown.ap <= 102000);
    assert.ok(Math.abs(flown.inclination - inclination) <= 0.25, String(flown.inclination));
  }
});
test('past the apoapsis of a suborbital arc the ascent turns the fall round and reaches the orbit', t => {
  const flown = ascent('launcher', {stopAt: f => f.orbit.altitude > 40000, gap: 90});
  t.diagnostic(JSON.stringify(flown));
  assert.equal(flown.state, 'complete', flown.message);
  assert.ok(flown.pe >= 98000 && flown.ap <= 102000);
});
test('attitude keys held in the gravity turn, the raise and the circularisation leave the ascent flying', t => {
  const whole = ascent('launcher');
  for (const [name, keys] of [
    ['turn', f => (f.orbit?.altitude > 12000 && f.orbit.altitude < 12800 ? 1 : 0)],
    ['raise', f => (f.orbit?.altitude > 45000 && f.orbit.altitude < 46000 ? 1 : 0)],
    [
      'circularise',
      (f, s, held) => (s.pilot.insertion === 'circularise' && f.throttle > 0.1 && held < 2 ? 1 : 0)
    ]
  ]) {
    let held = 0;
    const flown = ascent('launcher', {
      keys: (f, s) => {
        const k = keys(f, s, held);
        if (k) held += DT;
        return k;
      }
    });
    t.diagnostic(JSON.stringify({name, held, ...flown}));
    assert.ok(held > 0.4, name + ' held ' + held);
    near(flown, whole, 0.03);
  }
});

test('level flight rolled past the vertical by hand is captured again when the key is released', t => {
  // The panel leaves the pilot out of the steps while an attitude key is held (cruise-panel.ts).
  const f = new Flight(preset('plane'), 'runway', 161700);
  try {
    const up = () => bodyUp(f.pos, f.universalTime);
    f.stageNext();
    f.throttle = 0.5;
    f.pos.addScaledVector(up(), 1000);
    f.vel.addScaledVector(new T.Vector3(0, 0, 1).applyQuaternion(f.q), 120);
    f.gearDeployed = false;
    const pilot = new CruisePilot(f, {speed: 120, altitude: 1000, heading: 90});
    let tilt = 0;
    for (let i = 0; i < 100 * 120; i++) {
      const held = i > 30 * 120 && i < 35 * 120;
      if (!held) pilot.update(f, DT);
      f.step(DT, held ? {roll: 1} : {});
      tilt = Math.max(tilt, new T.Vector3(0, 1, 0).applyQuaternion(f.q).angleTo(up()));
    }
    t.diagnostic(
      JSON.stringify({tilt, altitude: bodyAltitude(f.pos, f.universalTime), status: pilot.status})
    );
    assert.ok(tilt > Math.PI / 2);
    assert.equal(f.crashed, false);
    assert.equal(pilot.running, true);
    assert.equal(pilot.status, '保持');
    assert.ok(Math.abs(bodyAltitude(f.pos, f.universalTime) - 1000) < 10);
  } finally {
    f.dispose();
  }
});
