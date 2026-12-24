import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {preset} from '../dist/catalog.js';
import {Flight} from '../dist/core.js';
import {center, PLANET} from '../dist/planet.js';
import {PRIMARY, SUN, orbitShape} from '../dist/bodies.js';
import {
  MOON,
  advanceCelestialOrbit,
  bodyOrbitState,
  bodyState,
  referenceBody,
  sunStrength,
  sunward
} from '../dist/celestial.js';
import {coastDrift} from '../dist/coast-orbit.js';
import {advanceCoastFleet, coastBlocker} from '../dist/coast-flight.js';
import {followLeaving, followOut, leavingWarp} from '../dist/moon-leaving.js';
import {predictTrajectory} from '../dist/trajectory.js';
import {inEclipse} from '../dist/power.js';
import {PRIMARY_ROTATION_PERIOD, surfaceOrientation} from '../dist/surface-frame.js';
import {milestonesNow} from '../dist/flight-milestones.js';
import {homeStep, moonStep} from '../dist/moon-mission.js';
import {homeNeed} from '../dist/way-home.js';
import {formatAltitude} from '../dist/orbit-readout.js';
import {formatDuration} from '../dist/orbit-plan.js';
import {loadFlight, saveFlight} from '../dist/flight-save.js';

const YEAR = orbitShape(PRIMARY).period;
/** From 100 km over the pad's meridian, `extra` m/s above the speed of escape. */
const escape = (extra, time = 0) => {
  const r = PLANET.radius + 1e5;
  return {
    pos: center.clone().add(new T.Vector3(0, r, 0)),
    vel: new T.Vector3(0, 0, Math.sqrt((2 * PLANET.mu) / r + extra ** 2)),
    time
  };
};

test('The first day begins with the light it always had, and the year turns it along the equator', () => {
  const first = new T.Vector3(12, 24, 12).normalize();
  assert.ok(sunward().distanceTo(first) < 1e-12);
  // A day later it has moved by the 427th part of a turn, all of it eastwards: midsummer.
  const day = sunward(center, PRIMARY_ROTATION_PERIOD);
  assert.ok(Math.abs(day.x - first.x) < 1e-4);
  assert.ok(Math.abs(day.angleTo(first) - (2 * Math.PI * PRIMARY_ROTATION_PERIOD) / YEAR) < 1e-9);
  assert.ok(Math.atan2(day.z, day.y) > Math.atan2(first.z, first.y));
  // Half a year on it stands as far south.
  assert.ok(Math.abs(sunward(center, YEAR / 2).x + first.x) < 1e-9);
  assert.equal(sunStrength(), 1);
  const near = bodyState(SUN, 0).position.lerp(center, 0.5);
  assert.ok(Math.abs(sunStrength(near) - 4) < 1e-9);
});
test('From noon to noon it is six hours', () => {
  const noon = time => {
    const s = sunward(center, time).applyQuaternion(surfaceOrientation(time).invert());
    return Math.atan2(s.z, s.y);
  };
  assert.ok(Math.abs(noon(21600) - noon(0)) < 0.02 * (Math.PI / 180) * 10);
  assert.ok(Math.abs(noon(PRIMARY_ROTATION_PERIOD) - noon(0)) > 0.01);
});
test('The home planet stands still in the frame, and the Sun and its speed move as one', () => {
  for (const time of [0, 1234.5, 4e6, 3 * YEAR + 17]) {
    assert.deepEqual(bodyState(PRIMARY, time).position.toArray(), center.toArray());
    const a = bodyState(SUN, time),
      b = bodyState(SUN, time + 100);
    assert.ok(Math.abs(a.position.distanceTo(center) - PRIMARY.orbitRadius) < 1e-4);
    assert.ok(
      b.position.sub(a.position).divideScalar(100).distanceTo(a.velocity.add(b.velocity).divideScalar(2)) <
        1e-3
    );
  }
});
test('Beyond the edge of the home planet the Sun holds a craft, inside it nothing has changed', () => {
  const at = d => center.clone().add(new T.Vector3(0, 0, d));
  assert.equal(referenceBody(at(84.1e6)).id, 'planet');
  assert.equal(referenceBody(at(84.2e6)).id, 'sun');
  assert.equal(referenceBody(bodyState(SUN, 5e5).position, 5e5).id, 'sun');
  assert.equal(referenceBody(bodyState(MOON, 5e5).position, 5e5).id, 'moon');
});
test('Shadows end where the pull of their body ends', () => {
  const behind = d => center.clone().addScaledVector(sunward(), -d);
  assert.equal(inEclipse(behind(7e5)), true);
  assert.equal(inEclipse(behind(2e7)), true);
  assert.equal(inEclipse(behind(1e8)), false);
});
test('A path that leaves the planet goes on around the Sun without a step', () => {
  const {pos, vel} = escape(900),
    o = bodyOrbitState(pos, vel, 0),
    way = followOut(o);
  assert.equal(followLeaving(o), null, 'the way home after a moon is another question');
  assert.equal(way.orbit.bodyId, 'sun');
  assert.ok(way.orbit.stable);
  // It left towards home's own motion or against it: near home's orbit, some way off.
  assert.ok(Math.abs(way.orbit.radius - PRIMARY.orbitRadius) < 1e8);
  assert.ok(way.orbit.period > 0.7 * YEAR && way.orbit.period < 1.5 * YEAR);
  assert.match(leavingWarp(o).reached, /太陽を回ります/);
  // The forecast by small steps crosses at the same moment and place.
  const forecast = predictTrajectory(pos, vel, 0, {duration: way.exit + 5000, maxStep: 60}),
    crossing = forecast.events.find(e => e.type === 'leave-moon');
  assert.equal(crossing.bodyId, 'planet');
  assert.ok(Math.abs(crossing.time - way.exit) < 10, String(crossing.time - way.exit));
  assert.equal(forecast.points.at(-1).bodyId, 'sun');
});
test('On the way round the Sun the rails and the flight step by step agree to a centimetre', () => {
  const start = 2e5,
    {position, velocity} = bodyState(PRIMARY, start),
    pos = position.add(new T.Vector3(3e7, 2e8, -1e8)),
    vel = velocity.add(new T.Vector3(40, 300, -900)),
    span = 600;
  let p = pos.clone(),
    v = vel.clone();
  const dt = 1 / 120,
    zero = new T.Vector3();
  let t = start;
  for (let i = 0; i < span * 120; i++) {
    ({pos: p, vel: v} = advanceCelestialOrbit(p, v, zero, dt, t));
    t += dt;
  }
  const rails = coastDrift(pos, vel, start, t - start);
  // (The clock adds 1/120 s rounded to its own last digit, and the frame runs at 9 km/s.)
  assert.ok(rails.position.distanceTo(p) < 1e-2, String(rails.position.distanceTo(p)));
  assert.ok(rails.velocity.distanceTo(v) < 1e-6, String(rails.velocity.distanceTo(v)));
  // A year in pieces comes back to where it began, seen from the Sun.
  let at = {position: pos, velocity: vel};
  const o = bodyOrbitState(pos, vel, start);
  for (let i = 0; i < 1000; i++) at = coastDrift(at.position, at.velocity, start + i * 5000, 5000);
  const later = bodyOrbitState(at.position, at.velocity, start + 5e6);
  assert.ok(Math.abs(later.periapsis - o.periapsis) < 1, String(later.periapsis - o.periapsis));
});
test('A craft coasts out over the edge, goes round the Sun, and a save holds it', () => {
  const f = new Flight(preset('orbiter'), 'orbit'),
    {pos, vel} = escape(2500);
  // Close under the edge, on the way out.
  const near = coastDrift(pos, vel, 0, 27000);
  f.pos.copy(near.position).sub(f.stats.com.clone().applyQuaternion(f.q));
  f.vel.copy(near.velocity);
  f.step(1 / 120);
  assert.equal(f.orbit.bodyId, 'planet');
  for (let i = 0; i < 4000 && f.orbit.bodyId === 'planet'; i++) {
    const {reason} = advanceCoastFleet(f, 100);
    if (reason) {
      assert.match(reason, /母星の重力圏の境界/);
      for (let k = 0; k < 120; k++) f.step(1 / 120);
    }
  }
  assert.equal(f.orbit.bodyId, 'sun');
  while (coastBlocker(f)) for (let k = 0; k < 120; k++) f.step(1 / 120);
  const speed = f.vel.length();
  assert.equal(advanceCoastFleet(f, 3000, {maxSteps: 1000}).advanced, 3000);
  assert.ok(Math.abs(f.vel.length() - speed) < 20);
  assert.equal(homeNeed(f.orbit), null);
  assert.deepEqual(
    milestonesNow({...f.orbit, bodyId: 'sun', surfaceSpeed: 0, landed: false, crashed: false}),
    ['space']
  );
  const back = loadFlight(JSON.parse(JSON.stringify(saveFlight(f))));
  assert.equal(back.orbit?.bodyId ?? referenceBody(back.pos, back.universalTime).id, 'sun');
  assert.ok(back.pos.distanceTo(f.pos) < 1e-6);
  back.dispose();
  f.dispose();
});
test('Far numbers stay short: millions of kilometres and whole hours', () => {
  assert.deepEqual(formatAltitude(9.9994e8), ['999940.0', 'km']);
  assert.deepEqual(formatAltitude(4.6574e9), ['4.657', 'Gm']);
  assert.deepEqual(formatAltitude(1.33372e10), ['13.34', 'Gm']);
  assert.equal(formatDuration(3600 * 137.6), '137時間 36分 0秒');
  assert.equal(formatDuration(3600 * 1431.5), '1431時間');
});
test('Asked for the way home from the Sun, the planner says what still works', () => {
  const {pos, vel} = escape(2500),
    out = followOut(bodyOrbitState(pos, vel, 0)).orbit,
    f = {parts: preset('orbiter'), landed: false, maneuver: null, throttle: 0},
    home = homeStep(f, out);
  assert.equal(home.kind, 'return');
  assert.match(home.refusal, /太陽を回っています.*まだ探せません.*「手動」.*宇宙センター/);
  assert.equal(moonStep(f, out).kind, 'departure');
  assert.match(moonStep(f, out).refusal, /ここからモナカへは行けません/);
});
