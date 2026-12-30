// A voyage to another planet and home, at the places where its planners stood in the way of one who flew it from the screen
// (build-loop/v1-voyage): the wide ellipse, the braking by air, a burn on a path that leaves, and the last push home.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import '../dist/examples.js';
import {AirCapture} from '../dist/air-capture-pilot.js';
import {reachOf} from '../dist/air-capture.js';
import {AZUKI, OBORO, PRIMARY} from '../dist/bodies.js';
import {burnStages} from '../dist/burn-estimate.js';
import {CapsuleLanding} from '../dist/capsule-landing.js';
import {preset, spec} from '../dist/catalog.js';
import {centerOfMass} from '../dist/center-of-mass.js';
import {bodyOrbitState, bodyState} from '../dist/celestial.js';
import {coastDrift, keplerDrift} from '../dist/coast-orbit.js';
import {Flight} from '../dist/core.js';
import {landingWait, landingWarpRefusal} from '../dist/landing-readout.js';
import {maneuverPreview} from '../dist/maneuver.js';
import {plannerPlan} from '../dist/maneuver-operations.js';
import {ellipseStep, homeStep, moonStep, moonStepNode} from '../dist/moon-mission.js';
import {plannedOrbit} from '../dist/plan-forecast.js';
import {followOut} from '../dist/moon-leaving.js';
import {sphereExitTime} from '../dist/orbit-plan.js';
import {motionOf} from '../dist/rocket-landing.js';
import {steer, steeredDirection} from '../dist/steered-attitude.js';
import {warpRefusal} from '../dist/warp-refusal.js';
import {flyLanding, place, warped} from './fixtures/landing.mjs';

const charge = f => [...f.charge.values()].reduce((a, b) => a + b, 0);
/** Meridian's second stage with its capsule, with so much Δv and electricity. */
function traveller(deltaV, stored, time = 1000) {
  const f = new Flight(preset('crew-launcher'), 'orbit', time),
    all = f.parts.length;
  while (f.parts.length === all || !f.parts.some(p => f.active.has(p.id) && spec(p).thrust)) f.stageNext();
  f.throttle = 0;
  for (const c of f.detached) c.dispose();
  f.detached = [];
  const full = new Map(f.fuel);
  let [least, most] = [0, 1];
  for (let i = 0; i < 30; i++) {
    const share = (least + most) / 2;
    for (const [id, kg] of full) f.fuel.set(id, kg * share);
    f.stats = f.vesselStats();
    if ((burnStages(f)[0]?.dv ?? 0) > deltaV) most = share;
    else least = share;
  }
  const has = charge(f);
  for (const [id, ec] of f.charge) f.charge.set(id, (ec * stored) / has);
  return f;
}
/** On its way in from the Sun with `far` m/s left far away, `before` seconds from the lowest point at `low` m. */
function comesIn(f, body, low, far, before) {
  const r = body.radius + low,
    at = keplerDrift(
      new T.Vector3(0, r, 0),
      new T.Vector3(0, 0, Math.sqrt(far ** 2 + (2 * body.mu) / r)),
      body.mu,
      -before
    );
  place(f, body, at.position, at.velocity);
}
test('Arriving home a path that would leave the air again is put right by a metre a second: map and landing agree', () => {
  for (const [low, deltaV] of [
    [32000, 0],
    [40000, 0],
    [50800, 1],
    [66000, 1.5]
  ]) {
    const f = traveller(370, 301);
    comesIn(f, PRIMARY, low, 1228, 50000);
    const {plan} = CapsuleLanding.plan(f, {target: null}, true),
      map = homeStep(f, f.orbit);
    if (!deltaV) {
      assert.equal(plan.burn, null, String(low));
      assert.equal(map.state, 'home', String(low));
    } else {
      assert.ok(plan.burn.deltaV.length() < deltaV, String(plan.burn.deltaV.length()));
      assert.equal(map.state, 'ready', String(low));
      assert.equal(map.refusal, '');
    }
    f.dispose();
  }
  // A place that is asked for is told how far off it is, and that the capsule can come down elsewhere.
  const f = traveller(370, 301);
  comesIn(f, PRIMARY, 50800, 1228, 50000);
  const target = {body: 'planet', latitude: 60, longitude: 100};
  assert.throws(() => CapsuleLanding.plan(f, {target}), /目標には届きません。この道すじから/);
  assert.ok(CapsuleLanding.plan(f, {target}, true).diverted);
  // And flown to the ground.
  const pilot = new CapsuleLanding();
  pilot.start(f, {target: null}, true);
  const end = flyLanding(f, pilot, {most: 200000});
  assert.ok(end.landed && !end.broken, end.message);
  assert.ok(370 - (burnStages(f)[0]?.dv ?? 0) >= 0);
  f.dispose();
});
test('At a planet with air the wide ellipse stands beside the circle, and on it the braking by air is offered', () => {
  for (const body of [OBORO, AZUKI]) {
    const f = traveller(2460, 600);
    comesIn(f, body, 142000, 818, 30000);
    const step = moonStep(f, f.orbit, body),
      wide = ellipseStep(f, f.orbit);
    assert.equal(step.kind, 'capture');
    assert.equal(wide.refusal, '');
    const circle = moonStepNode(f, f.orbit, 'capture', body).capture.deltaV,
      node = moonStepNode(f, f.orbit, 'ellipse', body),
      after = plannedOrbit(node);
    assert.ok(node.capture.deltaV < 0.5 * circle, `${node.capture.deltaV} of ${circle}`);
    assert.ok(after.bodyId === body.id && after.energy < 0 && Math.abs(after.periapsis - 142000) < 2000);
    assert.ok(Math.abs(after.body.radius + after.apoapsis - body.sphereOfInfluence / 2) < 1e5);
    f.maneuver = node;
    assert.ok(ellipseStep(f, f.orbit).planned);
    f.maneuver = null;
    place(f, body, ...parts(after));
    assert.equal(ellipseStep(f, f.orbit), null);
    const home = moonStep(f, f.orbit, body);
    assert.ok(home.kind === 'return' && home.air && home.refusal === '');
    f.dispose();
  }
});
const parts = o => {
  const at = keplerDrift(o.r, o.relativeVelocity, o.body.mu, 20000);
  return [at.position, at.velocity];
};
test('Braking by air costs what was told, in as many passes, and goes at ten times', () => {
  const f = traveller(1750, 523, 6.66e6),
    r = OBORO.radius + 206e3,
    high = OBORO.radius + 58118e3,
    at = keplerDrift(
      new T.Vector3(0, r, 0),
      new T.Vector3(1, 0, -0.26).setLength(Math.sqrt(2 * OBORO.mu * (1 / r - 1 / (r + high)))),
      OBORO.mu,
      -64800
    );
  place(f, OBORO, at.position, at.velocity);
  const {plan} = AirCapture.look(f, true),
    told = plan.engine + plan.lift + plan.aims,
    pilot = new AirCapture(),
    before = charge(f);
  pilot.begin(f, true);
  let thin = 0;
  while (pilot.owner) {
    if (warped(f, pilot)) continue;
    if (pilot.stage === 'air' && !pilot.burning) {
      thin++;
      const wait = landingWait(pilot, f);
      if (thin % 1200 === 600) {
        assert.ok(wait.rails && wait.most === 10 && wait.eventIn < 300);
        assert.equal(landingWarpRefusal(pilot, f, 10), '');
        assert.match(landingWarpRefusal(pilot, f, 50), /10× まで/);
      }
    }
    pilot.step(f, 1 / 120);
    if (pilot.owner) f.step(1 / 120, {});
  }
  assert.equal(pilot.state, 'complete', pilot.message);
  assert.ok(Math.abs(pilot.spent / told - 1) < 0.15, `${pilot.spent} m/s of ${told}`);
  assert.ok(Math.abs(pilot.flown - plan.passes) <= 1, `${pilot.flown} passes of ${plan.passes}`);
  assert.ok(
    before - charge(f) < plan.charge && plan.charge < 523,
    `${before - charge(f)} EC of ${plan.charge}`
  );
  assert.ok(reachOf(motionOf(f, OBORO), OBORO.mu).low > OBORO.radius + OBORO.atmosphereTop);
  f.dispose();
  const input = {
    ...{docking: false, burn: '', ascent: '', autopilot: false, altitude: 71000, floor: 95000},
    ...{throttle: 0, keys: false, crashed: false, touch: false}
  };
  assert.match(warpRefusal(input), /4× まで/);
  assert.equal(warpRefusal({...input, thin: true}), '');
});
test('On a path that leaves the sphere of influence burns are planned up to its edge, and said why not after it', () => {
  const body = OBORO,
    r = body.radius + 53478e3,
    time = 5e6,
    at = bodyState(body, time);
  for (const [speed, climb] of [
    [330, 200],
    [900, 700]
  ]) {
    const position = at.position.clone().add(new T.Vector3(0, r, 0)),
      velocity = at.velocity.clone().add(new T.Vector3(0, climb, Math.sqrt(speed ** 2 - climb ** 2))),
      o = bodyOrbitState(position, velocity, time),
      exit = sphereExitTime(o);
    assert.ok(exit > 0 && exit < 1e6);
    const edge = coastDrift(position, velocity, time, exit - 1);
    assert.ok(
      Math.abs(edge.position.distanceTo(bodyState(body, time + exit - 1).position) - body.sphereOfInfluence) <
        2 * speed
    );
    if (o.energy > 0) assert.ok(Math.abs(followOut(o).exit - time - exit) < 5);
    // Back into an ellipse with its lowest point low down: in one press.
    const request = {operation: 'both', schedule: 'soon', lead: 300, apoapsis: 58e6, periapsis: 120e3},
      plan = plannerPlan(o, request),
      preview = maneuverPreview(position, velocity, plan.location, plan.components, time);
    assert.ok(
      Math.abs(preview.orbit.periapsis - 120e3) < 100 && Math.abs(preview.orbit.apoapsis - 58e6) < 1e4
    );
    assert.throws(() => plannerPlan(o, {...request, lead: exit + 10}), /その前に重力圏を出ます/);
    assert.throws(
      () => maneuverPreview(position, velocity, {universalTime: time + exit + 10}, 5, time),
      /その前に重力圏を出ます|将来の噴射を計画できません/
    );
  }
});
test('Against the horizontal speed: over the ground low down, of the orbit high up', () => {
  const f = traveller(370, 301);
  comesIn(f, PRIMARY, 50800, 1228, 50000);
  steer(f, {mode: 'horizontal', heading: 0, pitch: 0, roll: null});
  f.step(1 / 120, {});
  assert.equal(f.navigationFrame, 'orbit');
  const {nose} = steeredDirection(f, {mode: 'horizontal', heading: 0, pitch: 0, roll: null}),
    low = push =>
      bodyOrbitState(centerOfMass(f), f.vel.clone().addScaledVector(nose, push), f.universalTime).periapsis;
  assert.ok(low(0.3) < low(0) - 5000);
  f.dispose();
});
