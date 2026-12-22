// The planner's operations (maneuver-operations.ts): what they compute, what they refuse and with which
// advice, and each one flown by the automatic burn from the orbit before it, against the orbit it promised.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {Flight} from '../dist/core.js';
import {preset} from '../dist/catalog.js';
import {bodyOrbitState} from '../dist/celestial.js';
import {centerOfMass} from '../dist/center-of-mass.js';
import {advanceCoastFleet} from '../dist/coast-flight.js';
import {captureBurnEstimate} from '../dist/lunar-capture.js';
import {maneuverPreview, mapPointEpoch} from '../dist/maneuver.js';
import {
  createManeuverNode,
  maneuverComponents,
  maneuverOverdue,
  validateManeuverNode
} from '../dist/maneuver-node.js';
import {nodeTiming} from '../dist/node-timing.js';
import {ManeuverSession} from '../dist/maneuver-session.js';
import {
  defaultSchedule,
  goalPlan,
  plannerGoal,
  plannerPlan,
  scheduleAvailability,
  soonLead,
  MIN_LEAD
} from '../dist/maneuver-operations.js';
import {apsisPlan, radiusPassTimes, surfaceImpactTime} from '../dist/orbit-plan.js';
import {orbitInclination} from '../dist/ascent-plane.js';

const orbitOf = f => bodyOrbitState(centerOfMass(f), f.vel, f.universalTime);
/** Creates the operation's node, flies it with the automatic burn, and returns what was promised and reached. */
function fly(f, request, manual = null) {
  const now = orbitOf(f),
    lead = 200,
    plan = manual ?? plannerPlan(now, {lead, ...request}),
    location = manual ? (manual.location ?? {universalTime: f.universalTime + lead}) : plan.location,
    preview = maneuverPreview(centerOfMass(f), f.vel, location, plan.components, f.universalTime);
  f.maneuver = createManeuverNode(preview, f.time);
  const session = new ManeuverSession(),
    duration = captureBurnEstimate(f, preview.impulse.length()).duration;
  session.start(f, {throttle: duration < 3 ? 0.1 : 1});
  // Turn to the burn, then coast to a minute before it where the game would allow the warp.
  let steps = 0;
  while (session.owner) {
    session.step(f, 1 / 120);
    f.step(1 / 120);
    if (++steps > 1200 * 120) assert.fail('the burn never ended: ' + session.message);
    const spare = session.plan.startTime - f.universalTime - 60;
    if (session.state === 'waiting' && steps % 120 === 0 && spare > 1)
      advanceCoastFleet(f, spare, {maxSteps: 10000});
  }
  assert.equal(session.state, 'complete', session.message);
  f.maneuver = null;
  return {planned: preview.orbit, reached: orbitOf(f), deltaV: preview.impulse.length()};
}
const near = (actual, wanted, tolerance, what) =>
  assert.ok(Math.abs(actual - wanted) <= tolerance, `${what}: ${actual} instead of ${wanted}`);

test('every planner operation, flown one after the other, reaches the orbit it showed', t => {
  const f = new Flight(preset('launcher'), 'orbit');
  try {
    // The upper stage alone, engine lit: the whole stack takes minutes to turn.
    for (let i = 0; i < 3; i++) f.stageNext();
    f.step(1 / 120);
    const report = (name, r) =>
      t.diagnostic(
        `${name}: Δv ${r.deltaV.toFixed(1)} m/s, shown ${(r.planned.apoapsis / 1000).toFixed(2)} / ${(r.planned.periapsis / 1000).toFixed(2)} km, reached ${(r.reached.apoapsis / 1000).toFixed(2)} / ${(r.reached.periapsis / 1000).toFixed(2)} km`
      );
    const check = (name, r, apoapsis, periapsis) => {
      report(name, r);
      near(r.planned.apoapsis, apoapsis, 200, name + ' shown apoapsis');
      near(r.planned.periapsis, periapsis, 200, name + ' shown periapsis');
      near(r.reached.apoapsis, apoapsis, 3500, name + ' reached apoapsis');
      near(r.reached.periapsis, periapsis, 3500, name + ' reached periapsis');
    };
    check(
      'change apoapsis, as soon as possible',
      fly(f, {operation: 'apoapsis', schedule: 'soon', apoapsis: 200e3}),
      200e3,
      80e3
    );
    let o = orbitOf(f);
    check(
      'change periapsis at the next apoapsis',
      fly(f, {operation: 'periapsis', schedule: 'apoapsis', periapsis: 150e3}),
      o.apoapsis,
      150e3
    );
    o = orbitOf(f);
    check(
      'circularise at the next apoapsis',
      fly(f, {operation: 'circularize', schedule: 'apoapsis'}),
      o.apoapsis,
      o.apoapsis
    );
    check(
      'change both, as soon as possible',
      fly(f, {operation: 'both', schedule: 'soon', apoapsis: 300e3, periapsis: 120e3}),
      300e3,
      120e3
    );
    check(
      'circularise at an altitude',
      fly(f, {operation: 'circularize', schedule: 'altitude', altitude: 220e3}),
      220e3,
      220e3
    );
    // Thrown upwards onto an arc that ends in the ground: the circularisation after an ascent.
    const arc = fly(f, null, {components: {prograde: -500, normal: 0, radial: 500}});
    report('onto a suborbital arc', arc);
    o = arc.reached;
    assert.ok(o.periapsis < 0 && o.vertical > 0, 'a climbing suborbital arc');
    assert.equal(defaultSchedule('circularize', o), 'apoapsis');
    check(
      'circularise at the apoapsis of a suborbital arc',
      fly(f, {operation: 'circularize', schedule: 'apoapsis'}),
      o.apoapsis,
      o.apoapsis
    );
  } finally {
    f.dispose();
  }
});

const inclinationOf = o => orbitInclination(o.r, o.relativeVelocity);
test('the inclination and the target plane, flown at the nodes, come out as shown and keep the orbit', t => {
  const f = new Flight(preset('launcher'), 'orbit');
  try {
    for (let i = 0; i < 3; i++) f.stageNext();
    f.step(1 / 120);
    const check = (name, request, wanted, measure) => {
      const before = orbitOf(f),
        r = fly(f, request);
      t.diagnostic(
        `${name}: Δv ${r.deltaV.toFixed(1)} m/s, shown ${measure(r.planned).toFixed(3)}°, reached ${measure(r.reached).toFixed(3)}°, ` +
          `apsides ${(before.apoapsis / 1000).toFixed(2)} / ${(before.periapsis / 1000).toFixed(2)} -> ${(r.reached.apoapsis / 1000).toFixed(2)} / ${(r.reached.periapsis / 1000).toFixed(2)} km`
      );
      near(measure(r.planned), wanted, 0.01, name + ' shown');
      near(measure(r.reached), wanted, 0.15, name + ' reached');
      near(r.planned.apoapsis, before.apoapsis, 100, name + ' keeps the apoapsis');
      near(r.planned.periapsis, before.periapsis, 100, name + ' keeps the periapsis');
      near(r.reached.apoapsis, before.apoapsis, 4000, name + ' reached apoapsis');
      near(r.reached.periapsis, before.periapsis, 4000, name + ' reached periapsis');
    };
    // From the equator there is no node: any point of the orbit serves.
    assert.ok(inclinationOf(orbitOf(f)) < 0.01);
    assert.equal(defaultSchedule('inclination', orbitOf(f)), 'soon');
    check(
      'equatorial to 6°, as soon as possible',
      {operation: 'inclination', schedule: 'soon', inclination: 6},
      6,
      inclinationOf
    );
    assert.equal(defaultSchedule('inclination', orbitOf(f)), 'cheaper');
    check(
      '6° to 10° at the next ascending node',
      {operation: 'inclination', schedule: 'ascending', inclination: 10},
      10,
      inclinationOf
    );
    fly(f, {operation: 'apoapsis', schedule: 'soon', apoapsis: 250e3});
    check(
      '10° to 7° at the cheaper node of an ellipse',
      {operation: 'inclination', schedule: 'cheaper', inclination: 7},
      7,
      inclinationOf
    );
    // A target plane 4° away, about a line of its own.
    const o = orbitOf(f),
      axis = new T.Vector3(0.1, 1, 0.4).addScaledVector(o.normal, -new T.Vector3(0.1, 1, 0.4).dot(o.normal)),
      targetNormal = o.normal.clone().applyAxisAngle(axis.normalize(), (4 * Math.PI) / 180);
    check(
      "the target's plane, 4° away, at the next descending node",
      {operation: 'plane', schedule: 'descending', targetNormal},
      0,
      x => (x.normal.angleTo(targetNormal) * 180) / Math.PI
    );
  } finally {
    f.dispose();
  }
});

/** An orbit about the planet from apsides (m) at a time from periapsis given by the mean anomaly. */
function orbitAt(apoapsis, periapsis, wait) {
  const f = new Flight(preset('launcher'), 'orbit');
  try {
    const p = centerOfMass(f),
      base = bodyOrbitState(p, f.vel, 0),
      radius = base.radius + periapsis - base.altitude,
      high = base.body.radius + apoapsis,
      up = base.r.clone().normalize(),
      along = base.normal.clone().cross(up).normalize(),
      speed = Math.sqrt(2 * base.body.mu * (1 / radius - 1 / (radius + high))),
      start = bodyOrbitState(up.multiplyScalar(radius).add(base.center), along.multiplyScalar(speed), 0);
    if (!wait) return start;
    const a = (radius + high) / 2,
      e = (high - radius) / (high + radius),
      nu = wait,
      r = (a * (1 - e * e)) / (1 + e * Math.cos(nu)),
      x = start.evec.clone().normalize(),
      y = start.normal.clone().cross(x).normalize(),
      h = Math.sqrt(base.body.mu * a * (1 - e * e));
    return bodyOrbitState(
      x
        .clone()
        .multiplyScalar(r * Math.cos(nu))
        .addScaledVector(y, r * Math.sin(nu))
        .add(base.center),
      x
        .clone()
        .multiplyScalar((-base.body.mu / h) * Math.sin(nu))
        .addScaledVector(y, (base.body.mu / h) * (e + Math.cos(nu))),
      0
    );
  } finally {
    f.dispose();
  }
}
test('radius crossings and the impact of a suborbital arc agree with the apsides', () => {
  const climbing = orbitAt(120e3, -400e3, 2.7),
    falling = orbitAt(120e3, -400e3, 2 * Math.PI - 2.7);
  assert.ok(climbing.vertical > 0 && falling.vertical < 0);
  const up = apsisPlan(climbing).apoapsis.time,
    impact = surfaceImpactTime(climbing);
  assert.ok(up > 0 && up < impact);
  // Symmetric about the apoapsis: as long down to this height as up from it.
  const passes = radiusPassTimes(climbing, climbing.radius);
  near(passes.descending, 2 * up, 0.5, 'the way down');
  assert.ok(impact > passes.descending);
  assert.ok(apsisPlan(falling).apoapsis.time > surfaceImpactTime(falling));
  assert.equal(surfaceImpactTime(orbitAt(200e3, 80e3, 1)), Infinity);
  assert.equal(radiusPassTimes(climbing, climbing.body.radius + 121e3), null);
});
test('a suborbital arc takes a node at its apoapsis and refuses what lies behind the ground', () => {
  const climbing = orbitAt(120e3, -400e3, 2.7),
    falling = orbitAt(120e3, -400e3, 2 * Math.PI - 2.7),
    preview = (o, location) =>
      maneuverPreview(
        o.r.clone().add(o.center),
        o.relativeVelocity.clone().add(o.bodyVelocity),
        location,
        100,
        0
      );
  near(preview(climbing, 'apoapsis').burnPos.length() > 0 ? 1 : 0, 1, 0, 'a preview');
  assert.throws(() => preview(climbing, 'periapsis'), /次の遠点/);
  assert.throws(() => preview(falling, 'apoapsis'), /できるだけ早く/);
  const impact = surfaceImpactTime(climbing);
  assert.ok(preview(climbing, {universalTime: impact - 30}));
  assert.throws(() => preview(climbing, {universalTime: impact + 1}), /地表に落ちた後/);
  // A click on the arc is a time on it.
  near(
    mapPointEpoch(climbing, preview(climbing, 'apoapsis').burnPos),
    apsisPlan(climbing).apoapsis.time,
    0.01,
    'epoch'
  );
  assert.equal(scheduleAvailability(climbing).apoapsis, '');
  assert.match(scheduleAvailability(climbing).periapsis, /地表の下/);
  assert.match(scheduleAvailability(falling).apoapsis, /落ちた後/);
  assert.equal(defaultSchedule('circularize', falling), 'soon');
});
test('operations refuse impossible targets with what to choose instead', () => {
  const o = orbitAt(200e3, 100e3, 1),
    plan = request => () => plannerPlan(o, {lead: 60, ...request});
  assert.throws(plan({operation: 'apoapsis', schedule: 'apoapsis', apoapsis: 150e3}), /以上にして/);
  assert.throws(plan({operation: 'periapsis', schedule: 'periapsis', periapsis: 150e3}), /以下にして/);
  assert.throws(plan({operation: 'periapsis', schedule: 'apoapsis', periapsis: -1}), /地表/);
  assert.throws(plan({operation: 'periapsis', schedule: 'apoapsis'}), /入力/);
  assert.throws(
    plan({operation: 'both', schedule: 'apoapsis', apoapsis: 150e3, periapsis: 90e3}),
    /間に入る/
  );
  assert.throws(
    plan({operation: 'both', schedule: 'apoapsis', apoapsis: 80e3, periapsis: 90e3}),
    /以下にして/
  );
  assert.throws(plan({operation: 'circularize', schedule: 'altitude', altitude: 300e3}), /通りません/);
  assert.throws(plan({operation: 'apoapsis', schedule: 'periapsis', apoapsis: 200e3}), /すでに/);
  assert.equal(defaultSchedule('apoapsis', o), 'periapsis');
  assert.equal(defaultSchedule('periapsis', o), 'apoapsis');
});
test('plane changes: the cheaper node, what cannot be reached, and nothing to do', () => {
  // Inclined 20° with the apsides on the line of nodes: the burn at the high one costs less.
  const flat = orbitAt(600e3, 100e3, 1),
    apsis = flat.evec.clone().normalize(),
    turn = v => v.clone().applyAxisAngle(apsis, (20 * Math.PI) / 180),
    o = bodyOrbitState(
      turn(flat.r).add(flat.center),
      turn(flat.relativeVelocity).add(flat.bodyVelocity),
      0,
      flat.body
    ),
    ask = request => plannerPlan(o, {lead: 60, ...request}),
    cost = p => Math.hypot(p.components.prograde, p.components.normal, p.components.radial);
  near(inclinationOf(o), 20, 1e-6, 'inclined');
  const [up, down, cheap] = ['ascending', 'descending', 'cheaper'].map(schedule =>
    ask({operation: 'inclination', schedule, inclination: 5})
  );
  assert.ok(Math.abs(cost(up) - cost(down)) > 100);
  assert.equal(cost(cheap), Math.min(cost(up), cost(down)));
  near(cheap.time, apsisPlan(o).apoapsis.time, 1, 'the cheaper node is the high one');
  assert.throws(() => ask({operation: 'inclination', schedule: 'cheaper', inclination: 20}), /すでに/);
  assert.throws(() => ask({operation: 'inclination', schedule: 'cheaper', inclination: 200}), /0〜180/);
  assert.throws(() => ask({operation: 'inclination', schedule: 'cheaper'}), /入力/);
  assert.throws(() => ask({operation: 'inclination', schedule: 'soon', inclination: 1}), /緯度/);
  assert.throws(() => ask({operation: 'plane', schedule: 'cheaper'}), /目標を選んで/);
  assert.throws(
    () => ask({operation: 'plane', schedule: 'cheaper', targetNormal: o.normal}),
    /すでに目標と同じ/
  );
  assert.throws(
    () => plannerPlan(flat, {operation: 'inclination', schedule: 'ascending', inclination: 5}),
    /赤道面/
  );
});
test('every operation calls the present orbit what it already is, in the same words', () => {
  const o = orbitAt(255.63e3, 180.72e3, 1);
  for (const request of [
    {operation: 'apoapsis', schedule: 'periapsis', apoapsis: o.apoapsis},
    {operation: 'periapsis', schedule: 'apoapsis', periapsis: o.periapsis},
    {operation: 'both', schedule: 'apoapsis', apoapsis: o.apoapsis, periapsis: o.periapsis}
  ])
    assert.throws(() => plannerPlan(o, request), /^Error: すでにその軌道です（必要なΔvは0\.5 m\/s未満）$/);
});
test('"as soon as possible" leaves time to turn and for the first half of the burn', () => {
  assert.equal(soonLead(0, 0, 1), MIN_LEAD);
  // The measured turns of heavy craft (Pioneer Heavy, Luna Expedition, Trident), and half the burn, fit in.
  assert.ok(soonLead(Math.PI, 60, 5.5) >= 21 + 30);
  assert.ok(soonLead(Math.PI, 60, 10.3) >= 41 + 30);
  assert.ok(soonLead(Math.PI / 4, 0, 33.5) >= 67);
  assert.ok(soonLead(Math.PI, 0, 33.5) >= 142);
  assert.equal(soonLead(Math.PI, NaN) % 10, 0);
});
test('a plan is overdue once its time passed unburnt, and keeps its burn when it gets another time', () => {
  const o = orbitAt(200e3, 100e3, 1),
    at = {universalTime: 500},
    pos = o.r.clone().add(o.center),
    vel = o.relativeVelocity.clone().add(o.bodyVelocity),
    components = {prograde: 30, normal: -12, radial: 7},
    node = createManeuverNode(maneuverPreview(pos, vel, at, components, 0), 0);
  assert.equal(maneuverOverdue(node, 499), false);
  assert.equal(maneuverOverdue(node, 501), true);
  assert.equal(maneuverOverdue({...node, onAlignment: true}, 501), false);
  assert.equal(maneuverOverdue({...node, complete: true}, 501), false);
  assert.equal(maneuverOverdue({...node, remaining: [1, 2, 3]}, 501), false);
  assert.equal(maneuverOverdue(null, 501), false);
  const back = maneuverComponents(node);
  for (const key of ['prograde', 'normal', 'radial']) near(back[key], components[key], 1e-3, key);
  node.executionThrottle = 1;
  assert.equal(validateManeuverNode(node).executionThrottle, 1);
  assert.throws(() => validateManeuverNode({...node, executionThrottle: 0.5}), /推力/);
});
test('the node clock times a plan at the thrust its automatic burn uses', () => {
  const f = new Flight(preset('rocket'), 'orbit');
  try {
    f.stageNext();
    const preview = maneuverPreview(centerOfMass(f), f.vel, {universalTime: 300}, 40, f.universalTime);
    for (const throttle of [1, 0.1]) {
      f.maneuver = createManeuverNode(preview, f.time);
      f.maneuver.executionThrottle = throttle;
      const session = new ManeuverSession(),
        clock = nodeTiming(f);
      session.start(f, {throttle});
      near(clock.burnTime, session.plan.duration, 1e-6, 'burn time');
      near(clock.ignitionIn, session.plan.startTime - f.universalTime, 1e-6, 'ignition');
      session.stop();
    }
  } finally {
    f.dispose();
  }
});

test('a plan made for a goal is computed again for another time and flown to that goal', t => {
  const f = new Flight(preset('launcher'), 'orbit');
  try {
    for (let i = 0; i < 3; i++) f.stageNext();
    f.step(1 / 120);
    fly(f, {operation: 'apoapsis', schedule: 'soon', apoapsis: 200e3});
    const late = (request, check) => {
      const goal = plannerGoal(request),
        o = orbitOf(f),
        again = goalPlan(o, goal, 300),
        r = fly(f, null, {location: again.location, components: again.components}),
        text = ['apoapsis', 'periapsis'].map(k => (r.reached[k] / 1000).toFixed(2)).join(' / ');
      t.diagnostic(`${request.operation} five minutes later: reached ${text} km`);
      check(r, o);
    };
    late({operation: 'circularize', schedule: 'apoapsis'}, r => {
      near(r.planned.apoapsis, r.planned.periapsis, 100, 'shown round');
      near(r.reached.apoapsis, r.reached.periapsis, 3500, 'reached round');
    });
    late({operation: 'apoapsis', schedule: 'periapsis', apoapsis: 260e3}, r => {
      near(r.planned.apoapsis, 260e3, 100, 'shown apoapsis');
      near(r.reached.apoapsis, 260e3, 3500, 'reached apoapsis');
    });
    late({operation: 'inclination', schedule: 'cheaper', inclination: 4}, (r, o) => {
      near(orbitInclination(r.planned.r, r.planned.relativeVelocity), 4, 0.01, 'shown inclination');
      near(orbitInclination(r.reached.r, r.reached.relativeVelocity), 4, 0.1, 'reached inclination');
      near(r.reached.apoapsis, o.apoapsis, 3500, 'the shape stays');
    });
  } finally {
    f.dispose?.();
  }
});
test('a plan keeps its goal through a saved game; games without one load, a broken one is refused', () => {
  const f = new Flight(preset('launcher'), 'orbit');
  try {
    const plan = plannerPlan(orbitOf(f), {
        operation: 'apoapsis',
        schedule: 'soon',
        apoapsis: 200e3,
        lead: 200
      }),
      node = createManeuverNode(
        maneuverPreview(centerOfMass(f), f.vel, plan.location, plan.components, f.universalTime),
        f.time
      ),
      saved = goal => validateManeuverNode(JSON.parse(JSON.stringify({...node, goal})));
    assert.equal(validateManeuverNode(JSON.parse(JSON.stringify(node))).goal, undefined);
    assert.deepEqual(saved({operation: 'apoapsis', apoapsis: 200e3}).goal, {
      operation: 'apoapsis',
      apoapsis: 200e3
    });
    assert.deepEqual(saved(plannerGoal({operation: 'plane', targetNormal: new T.Vector3(1, 0, 0)})).goal, {
      operation: 'plane',
      normal: [1, 0, 0]
    });
    for (const bad of [
      {operation: 'apoapsis'},
      {operation: 'x'},
      {operation: 'inclination', inclination: 400},
      3
    ])
      assert.throws(() => saved(bad));
  } finally {
    f.dispose?.();
  }
});
