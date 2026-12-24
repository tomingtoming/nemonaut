// To another planet and home again by the planner's own steps, each burn made at once and a little wrong; the
// searches they stand on; and what the planner and the hints say on the way.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {preset} from '../dist/catalog.js';
import {Flight} from '../dist/core.js';
import {AZUKI, MOON, PRIMARY, SUN} from '../dist/bodies.js';
import {bodyOrbitState, bodyState} from '../dist/celestial.js';
import {coastDrift} from '../dist/coast-orbit.js';
import {flightGoal} from '../dist/flight-guide.js';
import {validateManeuverNode} from '../dist/maneuver-node.js';
import {followEncounter} from '../dist/moon-encounter.js';
import {followOut, passAhead} from '../dist/moon-leaving.js';
import {homeStep, moonStep, moonStepNode} from '../dist/moon-mission.js';
import {planMidTime} from '../dist/plan-forecast.js';
import {boundFor, goodArrival, setsOut} from '../dist/planet-mission.js';
import {ejection, escapeSpeed, nextWindow} from '../dist/planet-transfer.js';
import {vesselForecast} from '../dist/vessel-forecast.js';

const DAY = 21600;
const circle = (body, height, time, inclination = 0) => {
  const {position, velocity} = bodyState(body, time),
    r = body.radius + height,
    axis = new T.Vector3(Math.cos(inclination), 0, Math.sin(inclination)),
    up = new T.Vector3(0, 1, 0);
  return bodyOrbitState(
    position.addScaledVector(up, r),
    velocity.add(axis.cross(up).multiplyScalar(Math.sqrt(body.mu / r))),
    time
  );
};
test('A craft that leaves with the speed asked for has it far away', () => {
  const r = new T.Vector3(0, 7e5, 1e5),
    away = new T.Vector3(150, -600, 700),
    v = escapeSpeed(r, away, PRIMARY.mu),
    o = {energy: v.lengthSq() / 2 - PRIMARY.mu / r.length()};
  assert.ok(Math.abs(Math.sqrt(2 * o.energy) - away.length()) < 1e-6);
  const {position, velocity} = bodyState(PRIMARY, 0),
    out = followOut(bodyOrbitState(position.add(r), velocity.add(v), 0)),
    left = out.orbit.relativeVelocity.clone().add(out.orbit.bodyVelocity);
  assert.ok((left.angleTo(away) * 180) / Math.PI < 2.5);
});
test('The next window is the next one, and its burn leads to the planet from a tilted orbit as well', () => {
  for (const [day, tilt] of [
    [1, 0],
    [100, 0.15]
  ]) {
    const o = circle(PRIMARY, 9e4, day * DAY, tilt),
      window = nextWindow(PRIMARY, AZUKI, o.universalTime, o.radius, o.normal);
    assert.ok(window.departure > o.universalTime && window.departure < o.universalTime + 950 * DAY);
    if (day === 1) assert.ok(window.departure < 20 * DAY, 'the first one is in the first weeks');
    const burn = ejection(o, PRIMARY, AZUKI, window, 120);
    assert.ok(Math.abs(burn.time - window.departure) < DAY);
    assert.ok(burn.deltaV < 1250 && Math.abs(burn.deltaV - window.burn) < 40, String(burn.deltaV));
    const after = bodyOrbitState(burn.position, burn.velocity.clone().add(burn.impulse), burn.time),
      pass = passAhead(after);
    assert.ok(pass.body === AZUKI && pass.enter !== null);
  }
});
/** A craft that is carried and pushed without its engine: the steps of the planner, not the flying, are tried. */
function traveller(day, height) {
  const f = new Flight(preset('orbiter'), 'orbit');
  f.stageNext();
  f.throttle = 0;
  const place = o => [o.r.clone().add(o.center), o.relativeVelocity.clone().add(o.bodyVelocity)],
    set = (pos, vel, time) => {
      f.pos.copy(pos).sub(f.stats.com.clone().applyQuaternion(f.q));
      f.vel.copy(vel);
      f.time += time - f.universalTime;
      f.universalTime = time;
      f.orbit = bodyOrbitState(pos, vel, time);
    },
    coast = to => {
      for (let n = 0; f.universalTime < to - 1e-6 && n < 50; n++) {
        const o = f.orbit,
          edge = Math.min(followOut(o)?.exit ?? Infinity, followEncounter(o)?.enter ?? Infinity) + 1,
          stop = Math.min(to, edge),
          at = coastDrift(...place(o), o.universalTime, stop - o.universalTime);
        set(at.position, at.velocity, stop);
      }
    };
  let spent = 0;
  const burn = node => {
    validateManeuverNode(JSON.parse(JSON.stringify(node)));
    assert.equal(vesselForecast(f, node, f.orbit).drift, '', 'a fresh plan fits');
    coast(planMidTime(node));
    const [pos, vel] = place(f.orbit),
      wrong = new T.Vector3(1, 2, -1).setLength((node.tolerance ?? 0.5) * 0.8);
    spent += new T.Vector3(...node.impulse).length();
    set(pos, vel.add(new T.Vector3(...node.impulse)).add(wrong), f.universalTime);
  };
  const start = circle(PRIMARY, height, day * DAY);
  set(...place(start), start.universalTime);
  return {f, coast, burn, spent: () => spent};
}
test('From an orbit about home to one about Azuki and back into the air of home', () => {
  const {f, coast, burn, spent} = traveller(3, 9e4),
    next = () => moonStep(f, f.orbit, AZUKI);
  let step = next();
  assert.equal(step.kind, 'departure');
  assert.match(step.note, /次の時期は あと .*Δv 約 1\d\d\d m\/s.*片道 \d+日/);
  const departure = moonStepNode(f, f.orbit, undefined, AZUKI);
  assert.ok(setsOut(departure, AZUKI) && !setsOut(departure, PRIMARY));
  burn(departure);
  step = next();
  assert.ok(step.kind === 'correction' && /母星の重力圏を出てから/.test(step.refusal));
  coast(followOut(f.orbit).exit + 10);
  assert.equal(f.orbit.bodyId, 'sun');
  for (let i = 0; i < 5 && (step = next()).kind === 'correction'; i++) {
    assert.equal(step.refusal, '');
    burn(moonStepNode(f, f.orbit, undefined, AZUKI));
  }
  assert.equal(step.kind, 'capture');
  assert.ok(goodArrival(boundFor(f.orbit, AZUKI)));
  coast(boundFor(f.orbit, AZUKI).enter + 10);
  assert.equal(f.orbit.bodyId, 'azuki');
  burn(moonStepNode(f, f.orbit, undefined, AZUKI));
  assert.ok(f.orbit.stable && f.orbit.eccentricity < 0.02);
  // The way home has a window as well.
  step = next();
  assert.ok(step.kind === 'return' && step.refusal === '' && /片道/.test(step.note));
  const home = moonStepNode(f, f.orbit, 'return', AZUKI);
  assert.ok(setsOut(home, PRIMARY));
  burn(home);
  assert.equal(homeStep(f, f.orbit).state, 'home');
  coast(followOut(f.orbit).exit + 10);
  for (let i = 0; i < 5 && (step = homeStep(f, f.orbit)).state === 'ready'; i++)
    burn(moonStepNode(f, f.orbit, 'return', AZUKI));
  assert.equal(step.state, 'home', step.refusal);
  coast(boundFor(f.orbit, PRIMARY).enter + 10);
  assert.equal(f.orbit.bodyId, 'planet');
  for (let i = 0; i < 4 && (step = homeStep(f, f.orbit)).state === 'ready'; i++)
    burn(moonStepNode(f, f.orbit, 'return', AZUKI));
  assert.equal(step.state, 'home', step.refusal);
  assert.ok(f.orbit.periapsis > 10000 && f.orbit.periapsis < 60000, String(f.orbit.periapsis));
  assert.ok(spent() < 2800, String(spent()));
  f.dispose();
});
test('Lost on an orbit about the Sun a craft finds a way home', () => {
  const {f, coast, burn} = traveller(3, 9e4),
    {position, velocity} = bodyState(PRIMARY, 200 * DAY),
    sun = bodyState(SUN, 200 * DAY),
    // Somewhere else on a rounder, larger orbit.
    r = position.sub(sun.position).applyAxisAngle(new T.Vector3(0.9, 0.1, -0.2).normalize(), 1.4),
    v = velocity.sub(sun.velocity).applyAxisAngle(new T.Vector3(0.9, 0.1, -0.2).normalize(), 1.4);
  f.universalTime = 200 * DAY;
  f.pos.copy(r.multiplyScalar(1.1).add(sun.position)).sub(f.stats.com.clone().applyQuaternion(f.q));
  f.vel.copy(v.multiplyScalar(0.97).add(sun.velocity));
  f.orbit = bodyOrbitState(f.pos.clone().add(f.stats.com.clone().applyQuaternion(f.q)), f.vel, 200 * DAY);
  let step = homeStep(f, f.orbit);
  assert.ok(step.kind === 'return' && ['ready', 'short'].includes(step.state), step.refusal);
  if (step.state === 'ready') {
    burn(moonStepNode(f, f.orbit, 'return', MOON));
    for (let i = 0; i < 6 && (step = homeStep(f, f.orbit)).state === 'ready'; i++)
      burn(moonStepNode(f, f.orbit, 'return', MOON));
    assert.equal(step.state, 'home', step.refusal);
    coast(boundFor(f.orbit, PRIMARY).enter + 10);
    assert.equal(f.orbit.bodyId, 'planet');
  }
  f.dispose();
});
test('Between the planets the goal names what can be done now, and nothing else', () => {
  const i = {rocket: true, started: true, reached: new Set(), touch: false, periapsis: 0, apoapsis: 0},
    say = voyage => flightGoal({...i, voyage})?.text;
  assert.match(
    say({to: AZUKI, arriveIn: 242.5 * DAY, underWay: true, mend: false}),
    /アズキへ.*あと 242日 3時間/
  );
  assert.match(say({to: AZUKI, arriveIn: null, underWay: true, mend: true}), /軌道マップ（M）で作れます/);
  assert.doesNotMatch(say({to: null, arriveIn: null, underWay: true, mend: false}), /軌道マップ/);
  assert.match(say({to: 'home', arriveIn: 1e6, underWay: true, mend: false}), /母星へ/);
  assert.match(say({to: 'home', arriveIn: null, underWay: false, mend: false}), /重力圏を出てから/);
  assert.match(say({to: null, arriveIn: null, underWay: true, mend: false, burns: true}), /燃えつきる/);
});
