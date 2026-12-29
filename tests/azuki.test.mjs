// The first planet beyond home: where it stands, that a craft can stand on it, fly round it and
// leave it for the Sun, what the panels give there; and the end of a craft that comes too near to the Sun.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {part, preset} from '../dist/catalog.js';
import {Flight} from '../dist/core.js';
import {AZUKI, PRIMARY, SATELLITES, SUN, SUN_FIRE, homeMoonById, orbitShape} from '../dist/bodies.js';
import {
  bodyOrbitState,
  bodyState,
  moonTrial,
  referenceBody,
  sunStrength,
  sunward
} from '../dist/celestial.js';
import {coastDrift, coastStepLimit} from '../dist/coast-orbit.js';
import {moonEncounter} from '../dist/moon-encounter.js';
import {nextMoment} from '../dist/next-moment.js';
import {advanceCoastFleet} from '../dist/coast-flight.js';
import {lambertArc} from '../dist/lambert.js';
import {inEclipse} from '../dist/power.js';
import {followOut} from '../dist/moon-leaving.js';
import {homeNeed, flyby} from '../dist/way-home.js';
import {milestonesNow, milestoneNews} from '../dist/flight-milestones.js';
import {flightOutcome} from '../dist/flight-result.js';
import {inertialToFixed} from '../dist/surface-frame.js';
import {loadFlight, saveFlight} from '../dist/flight-save.js';

const DAY = 21600,
  fromSun = (body, time) => {
    const sun = bodyState(SUN, time),
      at = bodyState(body, time);
    return {r: at.position.sub(sun.position), v: at.velocity.sub(sun.velocity)};
  };
test('Azuki goes round the Sun beyond home, nearly in the same plane, and holds what is near it', () => {
  const home = fromSun(PRIMARY, 0),
    there = fromSun(AZUKI, 0),
    normal = ({r, v}) => r.clone().cross(v).normalize();
  assert.ok(Math.abs((normal(home).angleTo(normal(there)) * 180) / Math.PI - 0.3) < 1e-6);
  const {nearest, farthest} = orbitShape(AZUKI);
  assert.ok(nearest - AZUKI.sphereOfInfluence > PRIMARY.orbitRadius + PRIMARY.sphereOfInfluence);
  for (const time of [0, 1e6, 3e7]) {
    const {r} = fromSun(AZUKI, time);
    assert.ok(r.length() > nearest - 1 && r.length() < farthest + 1);
    const at = bodyState(AZUKI, time).position;
    assert.equal(referenceBody(at.clone().add(new T.Vector3(5e7, 0, 0)), time), AZUKI);
    assert.equal(referenceBody(at.clone().add(new T.Vector3(5.3e7, 0, 0)), time), SUN);
    // Panels give there what the distance leaves; and it has a night.
    const day = at.clone().addScaledVector(sunward(at, time), AZUKI.radius + 1000),
      night = at.clone().addScaledVector(sunward(at, time), -AZUKI.radius - 1000);
    assert.ok(Math.abs(sunStrength(day, time) - (PRIMARY.orbitRadius / r.length()) ** 2) < 1e-9);
    assert.ok(!inEclipse(day, time) && inEclipse(night, time));
  }
  assert.ok(!SATELLITES.includes(AZUKI) && !homeMoonById('azuki'));
});
test('A transfer window opens in the first weeks, near the plane of the home equator', () => {
  const speed = (day, flight) => {
    const a = fromSun(PRIMARY, day * DAY),
      b = fromSun(AZUKI, (day + flight) * DAY);
    return lambertArc(a.r, b.r, flight * DAY, SUN.mu, a.r.clone().cross(a.v)).departure.sub(a.v);
  };
  const v = speed(15, 265);
  assert.ok(v.length() < 950, String(v.length()));
  assert.ok(Math.abs(v.x) < 0.25 * v.length(), 'the way out lies within 15 degrees of the equator');
});
test('A craft circles it, and one that is too fast leaves it for the Sun', () => {
  const {pos, vel} = moonTrial(AZUKI, 0, AZUKI.guide.start),
    o = bodyOrbitState(pos, vel, 0),
    f = {parts: preset('orbiter'), landed: false, maneuver: null, throttle: 0};
  assert.ok(o.bodyId === 'azuki' && o.stable);
  assert.equal(followOut(o), null);
  // Home from here is no single burn: nothing that knows the way back from a moon answers.
  assert.equal(homeNeed(o), null);
  assert.equal(flyby(f, o), null);
  const out = bodyOrbitState(pos, vel.sub(o.bodyVelocity).multiplyScalar(1.6).add(o.bodyVelocity), 0);
  assert.equal(followOut(out).orbit.bodyId, 'sun');
  const reached = milestonesNow({...o, surfaceSpeed: 0, influence: 5e7, landed: false, crashed: false});
  assert.match(milestoneNews(reached.at(-1)), /アズキを回る軌道/);
});
test('A practice craft stands on it, stays where it stands, and comes back out of a save', () => {
  const f = new Flight(preset('moonlander'), 'azuki-surface', 0),
    // In the axes of the ground, which turns.
    here = () => inertialToFixed(f.pos, f.universalTime, AZUKI);
  for (let i = 0; i < 600; i++) f.step(1 / 120);
  assert.equal(f.orbit.bodyId, 'azuki');
  assert.ok(f.landed && !f.crashed);
  const stood = here();
  let widest = 0;
  for (let i = 0; i < 1200; i++) {
    f.step(1 / 120);
    widest = Math.max(widest, here().distanceTo(stood));
  }
  // (In the frame a digit of its place is some micrometres.)
  assert.ok(widest < 1e-3, String(widest));
  assert.equal(advanceCoastFleet(f, 600, {maxSteps: 1000}).advanced, 600);
  assert.ok(here().distanceTo(stood) < 1e-3);
  const back = loadFlight(JSON.parse(JSON.stringify(saveFlight(f))));
  assert.equal(back.environment, 'azuki-surface');
  assert.ok(back.pos.distanceTo(f.pos) < 1e-3);
  back.dispose();
  f.dispose();
});
test('Too near to the Sun a craft burns, before the rails could carry it on, and the result says so', () => {
  const time = 100,
    sun = bodyState(SUN, time),
    out = new T.Vector3(0, 1, 0),
    at = height => sun.position.clone().addScaledVector(out, SUN.radius + height),
    fall = sun.velocity.clone().addScaledVector(out, -40000);
  assert.equal(coastStepLimit(at(SUN_FIRE + 500), fall, time).reason, 'surface');
  const f = new Flight(preset('orbiter'), 'orbit');
  f.universalTime = time;
  f.pos.copy(at(SUN_FIRE + 200));
  f.vel.copy(fall);
  for (let i = 0; i < 3 && !f.crashed; i++) f.step(1 / 120);
  assert.ok(f.crashed);
  const outcome = flightOutcome({
    crashed: true,
    atSun: true,
    failure: null,
    settled: null,
    flew: true,
    time: 100
  });
  assert.match(outcome.title, /太陽/);
  f.dispose();
});
/** A craft that has just left the sphere of `from` towards `to`, `flight` days on its way; by the way of a Lambert arc. */
const onItsWay = (from, to, day, flight) => {
  const start = day * DAY,
    a = fromSun(from, start),
    b = fromSun(to, start + flight * DAY),
    out = lambertArc(a.r, b.r, flight * DAY, SUN.mu, a.r.clone().cross(a.v)).departure,
    at = bodyState(from, start),
    sun = bodyState(SUN, start);
  return bodyOrbitState(
    at.position.addScaledVector(out.clone().sub(a.v).normalize(), from.sphereOfInfluence * 1.001),
    out.add(sun.velocity),
    start
  );
};
test('On the way round the Sun the next planet is foreseen, there and back home', () => {
  for (const [from, to, day, flight] of [
    [PRIMARY, AZUKI, 15, 265],
    [AZUKI, PRIMARY, 850, 270]
  ]) {
    const o = onItsWay(from, to, day, flight),
      pass = moonEncounter(o);
    assert.equal(o.bodyId, 'sun');
    assert.equal(pass.body, to, 'not the planet it has just left');
    assert.ok(pass.enter !== null);
    assert.ok(Math.abs(pass.time - (day + flight) * DAY) < 40 * DAY);
    // The edge is where the forecast by small steps crosses it.
    const at = coastDrift(
      o.r.clone().add(o.center),
      o.relativeVelocity.clone().add(o.bodyVelocity),
      o.universalTime,
      pass.enter - o.universalTime
    );
    assert.ok(
      Math.abs(at.position.distanceTo(bodyState(to, pass.enter).position) - to.sphereOfInfluence) < 1000
    );
    assert.equal(
      nextMoment({orbit: o, landed: false, orbited: true, ignitionIn: null, chute: null, turn: 10}).label,
      to === PRIMARY ? '母星の重力圏まで早送り' : 'アズキの重力圏まで早送り'
    );
  }
  // A path that misses is told by how near it comes.
  const late = moonEncounter(onItsWay(PRIMARY, AZUKI, 60, 265 + 45));
  assert.ok(late);
  const miss = onItsWay(PRIMARY, AZUKI, 15, 265),
    turned = bodyOrbitState(
      miss.r.clone().add(miss.center),
      miss.relativeVelocity.clone().multiplyScalar(1.004).add(miss.bodyVelocity),
      miss.universalTime
    ),
    near = moonEncounter(turned);
  assert.ok(near.enter === null && near.altitude > 0 && near.body === AZUKI);
});
test('100,000 times and more: long steps carry the craft where the short ones do, and nothing else is watched', () => {
  const o = onItsWay(PRIMARY, AZUKI, 15, 265),
    fly = stride => {
      const f = new Flight(preset('orbiter'), 'orbit', o.universalTime);
      f.pos.copy(o.r).add(o.center).sub(f.stats.com.clone().applyQuaternion(f.q));
      f.vel.copy(o.relativeVelocity).add(o.bodyVelocity);
      f.orbit = bodyOrbitState(o.r.clone().add(o.center), f.vel, f.universalTime);
      const r = advanceCoastFleet(f, 40000, {maxSteps: 10000, ...(stride && {stride})}),
        out = {steps: r.steps, advanced: r.advanced, pos: f.pos.clone(), heat: f.loopTemperature};
      f.dispose();
      return out;
    };
  const short = fly(0),
    long = fly(600);
  assert.ok(short.advanced === 40000 && long.advanced === 40000);
  assert.ok(long.steps < short.steps / 20, long.steps + ' and ' + short.steps);
  assert.ok(long.pos.distanceTo(short.pos) < 1, String(long.pos.distanceTo(short.pos)));
  assert.ok(Math.abs(long.heat - short.heat) < 0.5);
  // About home: a low orbit that meets nothing is carried as well, one that would hit is not.
  const f = new Flight(preset('orbiter'), 'orbit'),
    low = advanceCoastFleet(f, 60000, {maxSteps: 200, stride: 600});
  assert.equal(low.advanced, 60000);
  const {pos, vel, universalTime: time} = f,
    com = pos.clone().add(f.stats.com.clone().applyQuaternion(f.q)),
    falling = vel.clone().multiplyScalar(0.9);
  assert.ok(coastStepLimit(com, vel, time, {requested: 600, longest: 600, settled: true}).dt === 600);
  assert.ok(coastStepLimit(com, falling, time, {requested: 600, longest: 600, settled: true}).dt < 60);
  assert.ok(
    coastStepLimit(com, vel, time, {requested: 600, longest: 600, settled: true, deadline: time + 100}).dt ===
      85
  );
  f.dispose();
});
test('A stage left on a low orbit does not hold up the years of a craft that waits', () => {
  const f = new Flight(preset('orbiter'), 'azuki-orbit'),
    stage = new Flight([part('tank', [0, 0, 0])], 'azuki-orbit'),
    {position, velocity} = bodyState(AZUKI, 0),
    clear = AZUKI.atmosphereTop + 2000,
    low = AZUKI.radius + clear,
    a = (low + AZUKI.radius + AZUKI.guide.start) / 2;
  stage.pos.copy(position).add(new T.Vector3(0, low, 0));
  stage.vel.copy(velocity).add(new T.Vector3(0, 0, Math.sqrt(AZUKI.mu * (2 / low - 1 / a))));
  stage.orbit = bodyOrbitState(stage.pos, stage.vel, 0);
  f.detached = [stage];
  const {advanced, steps} = advanceCoastFleet(f, 20 * DAY, {maxSteps: 1000, stride: 600});
  assert.equal(advanced, 20 * DAY);
  assert.ok(steps < 800, String(steps));
  assert.ok(Math.abs(stage.orbit.periapsis - clear) < 1);
  f.dispose();
  stage.dispose();
});
