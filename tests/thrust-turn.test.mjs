import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {readAttitude, sasStateText} from '../dist/attitude-state.js';
import {burnPhase} from '../dist/auto-warp.js';
import {AscentSession} from '../dist/ascent-session.js';
import {waitForPower} from '../dist/autopilot-power.js';
import {PARTS, preset} from '../dist/catalog.js';
import {bodyOrbitState} from '../dist/celestial.js';
import {centerOfMass} from '../dist/center-of-mass.js';
import {Flight} from '../dist/core.js';
import {maneuverPreview} from '../dist/maneuver.js';
import {createManeuverNode} from '../dist/maneuver-node.js';
import {ManeuverSession} from '../dist/maneuver-session.js';
import {WARP_LEAD} from '../dist/maneuver-warp.js';
import {attitudeTarget} from '../dist/navigation.js';
import {nodeTiming} from '../dist/node-timing.js';
import {airBelow, airPrompt} from '../dist/periapsis-watch.js';
import {plannedOrbit} from '../dist/plan-forecast.js';
import {setSolarWings} from '../dist/solar-wings.js';
import {noseRate, thrustTurn, turnLead} from '../dist/thrust-turn.js';
const DEG = 180 / Math.PI,
  idle = {manual: false, rails: false};
function setCharge(f, total) {
  let left = total;
  for (const p of f.parts)
    if (f.charge.has(p.id)) {
      const put = Math.min(left, PARTS[p.type].battery);
      f.charge.set(p.id, put);
      left -= put;
    }
}
function craft(kind, stages, share, charge) {
  const f = new Flight(preset(kind), 'orbit');
  for (let i = 0; i < stages; i++) f.stageNext();
  // What was dropped is well away before a test turns the craft on the spot: its attitude is set, not flown, and
  // would sweep it through boosters that still lie alongside.
  f.throttle = 0;
  for (let i = 0; i < 10 * 60; i++) f.step(1 / 60, {});
  assert.deepEqual(f.failureEvents, []);
  for (const [id, v] of f.fuel) f.fuel.set(id, v * share);
  setCharge(f, charge);
  f.step(1 / 60, {});
  return f;
}
/** A plan `wait` seconds ahead with the nose `angle` degrees off its direction, turning at `spin` °/s. */
function planned(f, dv, angle, {wait = 200, spin = 0} = {}) {
  const p = maneuverPreview(
      centerOfMass(f),
      f.vel,
      {universalTime: f.universalTime + wait},
      dv,
      f.universalTime,
      2
    ),
    way = p.impulse.clone().normalize(),
    side = new T.Vector3(1, 0.3, 0.2).cross(way).normalize();
  f.maneuver = createManeuverNode(p, f.time);
  f.q.setFromUnitVectors(new T.Vector3(0, 1, 0), way.clone().applyAxisAngle(side, angle / DEG));
  f.omega.copy(side).multiplyScalar(spin / DEG);
}
const orbitOf = f => bodyOrbitState(centerOfMass(f), f.vel, f.universalTime);
function fly(f, s, each = () => {}) {
  let spent = 0;
  for (let i = 0; i < 500 * 60 && s.owner; i++) {
    s.step(f, 1 / 60);
    f.step(1 / 60, {});
    spent += f.telemetry.engineForce.length() / 60 / f.stats.mass;
    each(i, spent);
  }
  return spent;
}
test('a weak burn turns a craft without electricity in the time and for the Δv told', () => {
  for (const [kind, stages, share] of [
    ['asparagus', 2, 0.9],
    ['asparagus', 2, 0.3],
    ['lunar-expedition', 1, 0.8],
    ['launcher', 1, 0.6]
  ])
    for (const angle of [15, 90, 170]) {
      const f = craft(kind, stages, share, 0);
      // (No light either: open wings follow the sun and would feed the wheels.)
      setSolarWings(f, false);
      try {
        const turn = thrustTurn(f, angle),
          way = new T.Vector3(Math.sin(angle / DEG), Math.cos(angle / DEG), 0).applyQuaternion(f.q);
        f.throttle = turn.throttle;
        let time = 0,
          spent = 0;
        for (; time < 150; time += 1 / 60) {
          f.holdQ = attitudeTarget(f.q, new T.Vector3(0, 1, 0), way);
          setCharge(f, 0);
          f.step(1 / 60, {});
          spent += f.telemetry.engineForce.length() / 60 / f.stats.mass;
          if (
            new T.Vector3(0, 1, 0).applyQuaternion(f.q).angleTo(way) * DEG < 1 &&
            noseRate(f) < 0.1 &&
            time > 1
          )
            break;
        }
        const told = `${kind} ${angle}: ${JSON.stringify(turn)} against ${time} s, ${spent} m/s`;
        assert.ok(turn.seconds > time * 0.8 && turn.seconds < time * 1.45, told);
        assert.ok(turn.deltaV > spent * 0.8 && turn.deltaV < spent * 1.5, told);
        assert.ok(turnLead(turn) < WARP_LEAD, told);
      } finally {
        f.dispose();
      }
    }
});
test('an engine that does not swivel, or is not lit, offers no such turn', () => {
  for (const f of [craft('twin', 1, 0.6, 0), craft('asparagus', 0, 1, 0)])
    try {
      assert.equal(thrustTurn(f, 90), null);
    } finally {
      f.dispose();
    }
});
test('at 0 EC the automatic burn turns the craft itself just before the ignition and reaches the planned orbit', () => {
  for (const [kind, stages, share, charge, dv, angle, options, most] of [
    ['asparagus', 2, 0.9, 0, 120, 20, {}, 122],
    ['asparagus', 2, 0.9, 0, 120, 90, {}, 125],
    ['asparagus', 2, 0.9, 0, 120, 170, {}, 131],
    ['asparagus', 2, 0.9, 0, 120, 120, {spin: 3.1}, 131],
    ['asparagus', 2, 0.9, 15, 120, 150, {}, 128],
    // Started too late for the lowest thrust: a stronger push, a dearer turn, the same orbit.
    ['asparagus', 2, 0.9, 0, 120, 170, {wait: 30}, 150],
    ['launcher', 1, 0.6, 0, 120, 100, {}, 126]
  ]) {
    const f = craft(kind, stages, share, charge),
      s = new ManeuverSession(),
      name = `${kind} ${charge} EC ${angle}°`;
    try {
      planned(f, dv, angle, options);
      s.start(f, {throttle: 1});
      let steered = null;
      const spent = fly(f, s, () => {
          if (s.steering) steered ??= s.plan.startTime - f.universalTime;
        }),
        o = orbitOf(f),
        plan = plannedOrbit(f.maneuver);
      assert.equal(s.state, 'complete', name + ': ' + s.message);
      assert.ok(steered !== null && steered < 90, name + ' began ' + steered);
      assert.ok(Math.abs(o.apoapsis - plan.apoapsis) < 2500, name + ' Ap ' + o.apoapsis);
      assert.ok(Math.abs(o.periapsis - plan.periapsis) < 400, name + ' Pe ' + o.periapsis);
      assert.ok(spent < most, name + ' spent ' + spent);
    } finally {
      f.dispose();
    }
  }
});
test('with the charge for the turn nothing of this happens: the wheels turn it as ever', () => {
  const f = craft('asparagus', 2, 0.9, 200),
    s = new ManeuverSession();
  try {
    planned(f, 120, 150);
    s.start(f, {throttle: 1});
    const spent = fly(f, s, () => assert.ok(!s.turn && !s.steering));
    assert.equal(s.state, 'complete');
    assert.ok(spent < 120);
  } finally {
    f.dispose();
  }
});
test('the button alone: points, cuts the thrust, leaves the SAS on the plan', () => {
  const f = craft('asparagus', 2, 0.9, 0),
    s = new ManeuverSession();
  try {
    planned(f, 120, 60, {wait: 58});
    s.start(f, {throttle: 1}, true);
    fly(f, s);
    assert.deepEqual([s.state, f.throttle, f.sas, f.sasMode], ['complete', 0, true, 'maneuver']);
    const off = new T.Vector3(0, 1, 0).applyQuaternion(f.q).angleTo(new T.Vector3(...f.maneuver.remaining));
    assert.ok(off * DEG < 1.2, String(off * DEG));
    assert.ok(f.maneuver.universalTime > f.universalTime, 'before the ignition');
    // Any push so far is off the plan's Δv: the burn that follows leads where it should.
    assert.ok(!f.maneuver.complete);
    // A tiny throttle still on does not change how long the plan's own burn is reckoned to take.
    const full = nodeTiming(f).planTime;
    f.throttle = 0.01;
    assert.ok(Math.abs(nodeTiming(f).planTime - full) < 1e-6 && nodeTiming(f).burnTime > full * 50);
  } finally {
    f.dispose();
  }
});
test('a plan smaller than the turn it needs is refused before anything is burnt', () => {
  const f = craft('asparagus', 2, 0.9, 0),
    s = new ManeuverSession();
  try {
    planned(f, 2, 90);
    s.start(f, {throttle: 1});
    assert.equal(fly(f, s), 0);
    assert.equal(s.state, 'failed');
    assert.match(s.message, /マニューバは小さく/);
  } finally {
    f.dispose();
  }
});
test('the wait for that turn may be warped, up to it', () => {
  const f = craft('asparagus', 2, 0.9, 0),
    s = new ManeuverSession();
  try {
    planned(f, 120, 120, {wait: 1500});
    s.start(f, {throttle: 1});
    s.step(f, 1 / 60);
    f.step(1 / 60, {});
    readAttitude(f, idle);
    const phase = burnPhase(s, f, WARP_LEAD);
    assert.deepEqual([phase.rails, phase.hold, phase.byThrust], ['', '', true]);
    assert.ok(phase.coast > 1300 && phase.coast <= phase.eventIn - WARP_LEAD, String(phase.coast));
    assert.equal(waitForPower(f, phase), phase, 'no charge is waited for');
  } finally {
    f.dispose();
  }
});
test('a turn the battery cannot finish says so from the start, one it can never does', () => {
  for (const [charge, short] of [
    [18, true],
    [200, false]
  ]) {
    const f = craft('asparagus', 2, 0.9, charge);
    try {
      f.sas = true;
      f.sasMode = 'hold';
      f.holdQ = f.q.clone().multiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(1, 0, 0), 160 / DEG));
      let first = null;
      for (let i = 0; i < 120 * 60; i++) {
        f.step(1 / 60, {});
        if (i % 15) continue;
        const r = readAttitude(f, idle);
        if (r.runsOut) first ??= i / 60;
        if (!short) assert.ok(!r.runsOut, `at ${i / 60} s: ${sasStateText(r)}, ${r.battery.stored} EC`);
        if (r.battery.empty) break;
      }
      assert.equal(first !== null && first < 1, short);
    } finally {
      f.dispose();
    }
  }
});
test('an ascent that loses its electricity on the way to the apoapsis circularises on its engine', () => {
  const f = new Flight(preset('asparagus'), 'land'),
    s = new AscentSession();
  try {
    s.start(f, {altitude: 120000, inclination: 0});
    for (let i = 0; i < 900 * 60 && s.owner; i++) {
      s.step(f, 1 / 60);
      f.step(1 / 60, {});
      if (s.pilot?.insertion === 'coast') setCharge(f, 0);
    }
    assert.equal(s.state, 'complete', s.message);
    const o = orbitOf(f);
    assert.ok(Math.abs(o.apoapsis - 120000) < 5000 && Math.abs(o.periapsis - 120000) < 5000);
  } finally {
    f.dispose();
  }
});
test('the periapsis is marked near the air and inside it, and a hand burn that lowers it there is told once a line', () => {
  const o = (periapsis, altitude = 120000) => ({periapsis, altitude, body: {atmosphereTop: 70000}});
  assert.deepEqual(
    [80000, 74900, 69000, -5000].map(p => airBelow(o(p))),
    ['', 'near', 'inside', '']
  );
  assert.equal(airBelow(o(40000, 30000)), '', 'on the way up');
  assert.equal(airBelow({...o(3000), body: {atmosphereTop: 0}}), '', 'the Moon has no air');
  const me = {};
  assert.equal(airPrompt(me, o(76000), true, null, false), null);
  assert.match(airPrompt(me, o(74800), true, null, false).text, /近点 74\.8 km：大気に近づいています/);
  assert.equal(airPrompt(me, o(74850.9), true, null, false), null, 'rising again');
  airPrompt(me, o(74000), true, null, false);
  assert.equal(airPrompt(me, o(73000), true, 30000, false), null, 'the plan wants it there');
  assert.equal(airPrompt(me, o(72000), false, null, false), null, 'nothing burns');
});
