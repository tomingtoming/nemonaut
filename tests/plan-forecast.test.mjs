import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {PLANET, center} from '../dist/planet.js';
import {bodyOrbitState, advanceCelestialOrbit} from '../dist/celestial.js';
import {coastDrift} from '../dist/coast-orbit.js';
import {maneuverPreview} from '../dist/maneuver.js';
import {createManeuverNode, advanceManeuver} from '../dist/maneuver-node.js';
import {planForecast, plannedOrbit} from '../dist/plan-forecast.js';
import {Flight} from '../dist/core.js';
import {PARTS, preset} from '../dist/catalog.js';
import {lunarDeparturePlan, lunarDepartureNode} from '../dist/lunar-departure.js';
import {captureBurnEstimate} from '../dist/lunar-capture.js';
import {centerOfMass} from '../dist/center-of-mass.js';
import {moonEncounter} from '../dist/moon-encounter.js';
import {plannerPlan, plannerGoal, replanGoal} from '../dist/maneuver-operations.js';

/** A craft at the periapsis of an orbit, in the Moon's plane. */
function craft(periapsis, apoapsis, time = 1000) {
  const r = PLANET.radius + periapsis,
    a = (r + PLANET.radius + apoapsis) / 2;
  return {
    pos: center.clone().add(new T.Vector3(0, r, 0)),
    vel: new T.Vector3(0, 0, Math.sqrt(PLANET.mu * (2 / r - 1 / a))),
    time
  };
}
const orbit = c => bodyOrbitState(c.pos, c.vel, c.time);
function coast(c, dt) {
  const at = coastDrift(c.pos, c.vel, c.time, dt);
  Object.assign(c, {pos: at.position, vel: at.velocity, time: c.time + dt});
}
/** The core's account: every push of the engine goes off the plan. */
function push(c, node, acceleration, dt) {
  const next = advanceCelestialOrbit(c.pos, c.vel, acceleration, dt, c.time);
  advanceManeuver(node, acceleration.clone().multiplyScalar(dt));
  Object.assign(c, {pos: next.pos, vel: next.vel, time: c.time + dt});
}
function plan(c, request) {
  const made = plannerPlan(orbit(c), request),
    node = createManeuverNode(maneuverPreview(c.pos, c.vel, made.location, made.components, c.time, 2), 0);
  node.goal = plannerGoal(request);
  return node;
}
const left = node => Math.hypot(...node.remaining);

test('a coasting craft keeps its plan: nothing has changed, and it leads where it was planned to', () => {
  const c = craft(100e3, 256e3),
    node = plan(c, {operation: 'circularize', schedule: 'apoapsis'}),
    wanted = plannedOrbit(node);
  for (const dt of [1, 300, 400]) {
    coast(c, dt);
    const ahead = planForecast(node, orbit(c), 20);
    assert.equal(ahead.drift, '');
    assert.ok(Math.abs(ahead.orbit.apoapsis - wanted.apoapsis) < 5);
    assert.ok(Math.abs(ahead.orbit.periapsis - wanted.periapsis) < 5);
  }
});
test('the plan’s own burn, long or short, stopped anywhere and resumed, is no change of the orbit', () => {
  for (const [periapsis, apoapsis, request, acceleration] of [
    [100e3, 256e3, {operation: 'circularize', schedule: 'apoapsis'}, 12],
    [100e3, 256e3, {operation: 'circularize', schedule: 'apoapsis'}, 1.5],
    [110e3, 111e3, {operation: 'apoapsis', schedule: 'soon', apoapsis: 11.4e6, lead: 400}, 9],
    [180e3, 180.5e3, {operation: 'inclination', schedule: 'soon', inclination: 12, lead: 400}, 8]
  ]) {
    const c = craft(periapsis, apoapsis),
      node = plan(c, request),
      total = left(node),
      duration = total / acceleration;
    coast(c, node.universalTime - duration / 2 - c.time);
    let steps = 0;
    while (left(node) > 1) {
      const direction = new T.Vector3(...node.remaining).normalize();
      push(c, node, direction.multiplyScalar(acceleration), Math.min(0.5, left(node) / acceleration));
      if (++steps % 5) continue;
      const ahead = planForecast(node, orbit(c), left(node) / acceleration);
      assert.equal(ahead.drift, '', JSON.stringify([request.operation, duration, left(node), total]));
      // Twenty seconds of thinking later.
      const later = {...c, pos: c.pos.clone(), vel: c.vel.clone()};
      coast(later, 20);
      const paused = planForecast(node, orbit(later), left(node) / acceleration).drift;
      assert.ok(paused === '' || paused === 'late', paused);
    }
  }
});
test('Δv spent on turning the craft is not progress: the plan says so, and is made again for its goal', () => {
  // r3-testerE: 256 × 100 km, a turning burn of 70 m/s across the plan, 85 of 105 m/s "left".
  const c = craft(100e3, 256e3),
    node = plan(c, {operation: 'circularize', schedule: 'apoapsis'}),
    wanted = plannedOrbit(node),
    total = left(node);
  coast(c, 300);
  const along = new T.Vector3(...node.impulse).normalize(),
    across = new T.Vector3(1, 0, 0).cross(along).normalize(),
    direction = along.multiplyScalar(0.59).add(across.multiplyScalar(0.81)).normalize();
  for (let i = 0; i < 70; i++) push(c, node, direction, 1);
  assert.ok(left(node) < total, 'the core counts it as part of the burn');
  const present = orbit(c),
    ahead = planForecast(node, present, 10);
  assert.equal(ahead.drift, 'thrust');
  assert.ok(Math.abs(ahead.orbit.periapsis - wanted.periapsis) > 5000, 'and does not promise the old orbit');
  const again = replanGoal(present, node.goal, 60),
    made = maneuverPreview(c.pos, c.vel, again.location, again.components, c.time, 2).orbit;
  assert.ok(made.eccentricity < 1e-3);
  assert.ok(Math.abs(made.apoapsis - present.apoapsis) < 100);
});
test('a push across the plan that the rest of the burn makes good is no news', () => {
  const c = craft(100e3, 256e3),
    node = plan(c, {operation: 'circularize', schedule: 'apoapsis'});
  coast(c, node.universalTime - c.time - 20);
  for (let i = 0; i < 10; i++) push(c, node, new T.Vector3(1, 0, 0), 1);
  assert.ok(left(node) > 104);
  assert.equal(planForecast(node, orbit(c), 10).drift, '');
});
test('drag, RCS and docking: a push of a metre a second is no news, a lasting change is', () => {
  const nudged = by => {
    const c = craft(100e3, 256e3),
      node = plan(c, {operation: 'circularize', schedule: 'apoapsis'});
    c.vel.multiplyScalar(1 + by / c.vel.length());
    return planForecast(node, orbit(c), 10);
  };
  assert.equal(nudged(1).drift, '');
  assert.equal(nudged(-6).drift, 'orbit');
  // Also while nothing is said the numbers are those of the present orbit.
  assert.ok(
    nudged(1).orbit.apoapsis -
      plannedOrbit(plan(craft(100e3, 256e3), {operation: 'circularize', schedule: 'apoapsis'})).apoapsis >
      500
  );
});
test('a departure to the Moon is foretold with the length of its burn, as the plan’s own check flies it', () => {
  const f = new Flight(preset('lunar-expedition'), 'orbit'),
    engine = f.parts.filter(p => PARTS[p.type].thrust).sort((a, b) => a.p[1] - b.p[1])[0];
  f.active.add(engine.id);
  f.started = true;
  const made = lunarDeparturePlan(f),
    node = lunarDepartureNode(made, f),
    burn = captureBurnEstimate(f, made.deltaV),
    ahead = planForecast(
      node,
      bodyOrbitState(centerOfMass(f), f.vel, f.universalTime),
      burn.duration,
      false,
      {
        first: burn.acceleration,
        mean: made.deltaV / burn.duration
      }
    ),
    pass = moonEncounter(ahead.orbit);
  assert.equal(ahead.drift, '');
  assert.ok(
    Math.abs(pass.altitude - node.departure.periapsis) < 6000,
    pass.altitude + ' ' + node.departure.periapsis
  );
  f.dispose?.();
});
test('a plan made again keeps the moment it was asked for, a turn later when that is too near', () => {
  const c = craft(100e3, 256e3);
  coast(c, orbit(c).period / 2 - 30);
  const o = orbit(c),
    again = replanGoal(o, {operation: 'circularize', at: 'apoapsis'}, 60);
  assert.ok(again.time > o.period && again.time < o.period + 40);
  const low = replanGoal(o, {operation: 'apoapsis', apoapsis: 400e3, at: 'periapsis'}, 60);
  assert.ok(Math.abs(low.time - o.period / 2 - 30) < 1);
  assert.throws(
    () => replanGoal(o, {operation: 'inclination', inclination: 0, at: 'soon'}, 60),
    /すでにその軌道/
  );
});
