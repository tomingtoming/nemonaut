// Craft nobody flies hold the time of the flown one no longer than they must.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import '../dist/examples.js';
import {OBORO, PRIMARY} from '../dist/bodies.js';
import {part, preset} from '../dist/catalog.js';
import {bodyOrbitState} from '../dist/celestial.js';
import {centerOfMass} from '../dist/center-of-mass.js';
import {advanceCoastFleet, coastBlocker, coastProximity} from '../dist/coast-flight.js';
import {Flight} from '../dist/core.js';
import {loadFlight, saveFlight} from '../dist/flight-save.js';
import {endOf, fallOf} from '../dist/left-alone.js';
import {overWater, surfaceRelativeVelocity, surfaceVelocity} from '../dist/surface-frame.js';
import {WorldRuntime} from '../dist/world-runtime.js';
import {pointPosition} from '../dist/surface-point.js';
import {center} from '../dist/planet.js';
import {place} from './fixtures/landing.mjs';
const alone = {kept: new Set()},
  far = () => {
    const f = new Flight(preset('booster-launcher'), 'orbit', 0);
    place(f, PRIMARY, new T.Vector3(0, PRIMARY.radius + 4e6, 0), new T.Vector3(0, 0, 900));
    return f;
  },
  with_ = (...left) => {
    const f = far();
    for (const v of left) v.universalTime = f.universalTime;
    f.detached = left;
    return f;
  },
  orbit = v => bodyOrbitState(centerOfMass(v), v.vel, v.universalTime),
  still = v => surfaceRelativeVelocity(centerOfMass(v), v.vel, v.universalTime).length();
const spots = (() => {
  const found = {};
  for (let latitude = -39; latitude < 40; latitude += 3)
    for (let longitude = 20; longitude < 180; longitude += 4) {
      const p = {body: 'planet', latitude, longitude};
      found[overWater(pointPosition(p, 0, 0), 0) ? 'sea' : 'land'] ??= p;
    }
  return found;
})();
/** A craft put `height` over a spot, moving at `speed` along the ground and `down`. */
function put(parts, where, height, speed = 0, down = 0) {
  const v = new Flight(parts, 'runway', 0),
    p = pointPosition(spots[where], 0, height),
    up = p.clone().sub(center).normalize();
  v.q.setFromUnitVectors(new T.Vector3(0, 1, 0), up);
  v.pos.copy(p);
  v.vel
    .copy(surfaceVelocity(p, 0))
    .addScaledVector(new T.Vector3(0, 0, -1).applyQuaternion(v.q), speed)
    .addScaledVector(up, -down);
  v.omega.set(0, 0, 0);
  v.landed = false;
  v.landedTime = 0;
  v.time = 100;
  return v;
}
const wheel = () => [part('gearMainLight', [0, 0, 0])],
  capsule = () => {
    const c = part('capsule', [0, 0, 0]);
    return [
      c,
      part('parachute', [0, 1, 0], [0, 0, 0], c.id),
      part('heatShield', [0, -0.8, 0], [0, 0, 0], c.id)
    ];
  };
test('A broken wheel that spins and a piece that sinks for ever hold nobody up, also after a load', () => {
  const spins = put(wheel(), 'land', 0.4);
  Object.assign(spins, {landed: true, landedTime: 3, crashed: true, failureDynamics: true});
  spins.omega.set(40, 0, 0);
  const sinks = put(wheel(), 'sea', -120, 0, 29);
  Object.assign(sinks, {crashed: true, failureDynamics: true});
  let f = with_(spins, sinks);
  assert.ok(coastBlocker(f), 'without the rule they hold for ever');
  f = loadFlight(JSON.parse(JSON.stringify(saveFlight(f))));
  assert.equal(coastBlocker(f, {alone}), null);
  const r = advanceCoastFleet(f, 5000, {maxSteps: 5000, alone});
  assert.equal(r.reason, null);
  assert.ok(r.remaining < 1e-6 && r.ended.length === 0);
  assert.ok(f.detached.every(v => still(v) < 0.01));
});
test('A jet left in flight glides to the ground and is broken; the time goes on', () => {
  const jet = put(preset('sport-jet'), 'land', 1000, 120);
  jet.throttle = 0.5;
  jet.started = true;
  const f = with_(jet),
    r = advanceCoastFleet(f, 3000, {maxSteps: 5000, alone});
  assert.equal(r.reason, null);
  assert.equal(r.ended.length, 1);
  assert.equal(r.ended[0].fall.end, 'broken');
  assert.ok(r.ended[0].fall.crew);
  assert.ok(endOf(r.ended[0].fall) > 30 && endOf(r.ended[0].fall) < 400);
});
test('A capsule opens its parachute itself and floats where it came down', () => {
  const c = put(capsule(), 'sea', 8000, 0, 200),
    f = with_(c),
    r = advanceCoastFleet(f, 4000, {maxSteps: 5000, alone});
  assert.equal(r.ended[0].fall.end, 'floats');
  assert.ok(r.ended[0].fall.speed < 13);
  assert.ok(still(c) < 0.01 && Math.abs(orbit(c).altitude) < 3, orbit(c).altitude + ' m');
  assert.ok([...c.chutes.values()].every(s => s.status === 'landed'));
  // The flight's own steps find it afloat and keep it there.
  for (let i = 0; i < 1200; i++) c.step(1 / 120, {});
  assert.ok(!c.crashed && Math.abs(orbit(c).altitude) < 4 && still(c) < 2);
});
test('Under a warp that ends half way down the full physics takes over from where it is', () => {
  const c = put(capsule(), 'sea', 60000, 0, 300),
    f = with_(c);
  let r = advanceCoastFleet(f, 60, {maxSteps: 5000, alone});
  assert.equal(r.ended.length, 0);
  const {altitude, vertical} = orbit(c);
  assert.ok(altitude > 20000 && altitude < 50000 && vertical < -100, altitude + ' ' + vertical);
  for (let i = 0; i < 120; i++) f.step(1 / 120, {});
  assert.ok(Math.abs(orbit(c).altitude - altitude - vertical) < 60);
  r = advanceCoastFleet(f, 3000, {maxSteps: 5000, alone});
  assert.equal(r.ended[0].fall.end, 'floats');
});
test('The coarse way down of a capsule agrees with the full physics', () => {
  const c = put(capsule(), 'sea', 20000, 0, 250),
    told = fallOf(c, true);
  for (const s of c.chutes.values()) s.status = 'armed';
  let t = 0;
  while (orbit(c).altitude > 1 && t < 3000) {
    c.step(1 / 60, {});
    t += 1 / 60;
  }
  assert.ok(Math.abs(endOf(told) - t) < 0.12 * t, endOf(told) + ' for ' + t);
});
test('A stage that grazes the air comes out on a lower orbit and goes on', () => {
  const s = new Flight([part('tank', [0, 0, 0])], 'orbit', 0),
    r = PRIMARY.radius + 3e6,
    low = PRIMARY.radius + 62e3;
  place(
    s,
    PRIMARY,
    new T.Vector3(0, r, 0),
    new T.Vector3(0, 0, Math.sqrt(PRIMARY.mu * (2 / r - 2 / (r + low))))
  );
  const f = with_(s),
    before = orbit(s).apoapsis,
    result = advanceCoastFleet(f, 0.75 * orbit(s).period, {maxSteps: 9000, alone});
  assert.equal(result.reason, null);
  assert.equal(result.ended.length, 0);
  const after = orbit(s);
  assert.ok(after.apoapsis < before - 1000 && after.altitude > 70000, before + ' ' + after.apoapsis);
});
test('Who is looked at, aimed at or near keeps the full physics, and the flown craft always', () => {
  const jet = put(preset('sport-jet'), 'land', 1000, 120),
    f = with_(jet);
  assert.equal(coastBlocker(f, {alone}), null);
  assert.equal(coastBlocker(f, {alone: {kept: new Set([jet])}}).code, 'surface');
  assert.ok(coastBlocker(f, {alone: {kept: new Set([jet])}}).wait > 20);
  const own = put(capsule(), 'sea', 60000, 0, 300);
  assert.equal(coastBlocker(own, {alone}).code, 'surface');
});
test('A dropped stage that drifts away beside the craft holds nothing, one that comes back does', () => {
  const pair = apart => {
    const f = new Flight(preset('launcher'), 'orbit', 0),
      s = new Flight([part('tank', [0, 0, 0])], 'orbit', 0),
      along = f.vel.clone().normalize();
    s.pos.addScaledVector(along, -40);
    s.vel.addScaledVector(along, -apart);
    f.detached = [s];
    return f;
  };
  assert.ok(coastProximity(pair(0.5)));
  assert.equal(coastProximity(pair(0.5), alone), null);
  assert.ok(coastProximity(pair(-0.5), alone));
});
test('Oboro takes its own as well', () => {
  const c = new Flight(capsule(), 'orbit', 0),
    f = far();
  place(c, OBORO, new T.Vector3(0, OBORO.radius + 90e3, 0), new T.Vector3(0, -300, 200));
  c.universalTime = f.universalTime;
  f.detached = [c];
  assert.equal(advanceCoastFleet(f, 6000, {maxSteps: 9000, alone}).ended[0].fall.end, 'stands');
  assert.ok(c.landed && c.orbit.bodyId === 'oboro');
});
test('Wrecks that lie still far away are not stepped, those near or looked at are', () => {
  const lies = () =>
      Object.assign(put(wheel(), 'land', 0.4), {
        ...{landed: true, landedTime: 3, crashed: true, failureDynamics: true}
      }),
    a = lies(),
    b = lies(),
    f = with_(a, b);
  for (const v of [a, b]) v.omega.set(40, 0, 0);
  const world = new WorldRuntime(f);
  world.step(1 / 120, {}, new Set([b]));
  assert.ok(a.omega.length() < 1, 'at rest');
  assert.ok(b.omega.length() > 5, 'looked at: still spinning');
  assert.equal(a.universalTime, f.universalTime);
  assert.ok(still(a) < 1e-6);
  const plain = new WorldRuntime(f);
  b.omega.set(40, 0, 0);
  plain.step(1 / 120, {});
  assert.ok(b.omega.length() > 5);
});
