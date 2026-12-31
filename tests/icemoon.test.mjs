// The second moon: far out, small, on a tilted orbit. The ways there and back are found and flown by what the
// Moon is reached with; the words, records and files name it.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {ascentPlane} from '../dist/ascent-plane.js';
import {AscentSession} from '../dist/ascent-session.js';
import {homewardPlane} from '../dist/homeward-window.js';
import {pointUnit} from '../dist/surface-point.js';
import {ICE_MOON, MOON, PRIMARY, orbitShape} from '../dist/bodies.js';
import {preset} from '../dist/catalog.js';
import {bodyOrbitState, bodyState, moonTrial, referenceBody, satelliteOrbit} from '../dist/celestial.js';
import {centerOfMass} from '../dist/center-of-mass.js';
import {advanceCoastFleet} from '../dist/coast-flight.js';
import {coastDrift, coastStepLimit} from '../dist/coast-orbit.js';
import {Flight} from '../dist/core.js';
import {deedText, milestoneNews, milestonesNow} from '../dist/flight-milestones.js';
import {flightGoal} from '../dist/flight-guide.js';
import {flightOutcome} from '../dist/flight-result.js';
import {loadFlight, saveFlight} from '../dist/flight-save.js';
import {planeLaunch} from '../dist/launch-window.js';
import {recordLunarAchievements} from '../dist/lunar-achievements.js';
import {lunarDepartureNode, lunarDeparturePlan, searchLunarDeparture} from '../dist/lunar-departure.js';
import {lunarLaunchSettings, setLunarLaunch} from '../dist/lunar-launch-settings.js';
import {searchLunarReturn} from '../dist/lunar-return.js';
import {ManeuverSession} from '../dist/maneuver-session.js';
import {goodPass, searchCorrection} from '../dist/moon-correction.js';
import {moonEncounter} from '../dist/moon-encounter.js';
import {moonStep, moonStepNode} from '../dist/moon-mission.js';
import {targetMoonOrbit} from '../dist/moon-target.js';
import {keepWorld} from '../dist/world-target.js';
import {center} from '../dist/planet.js';
import {RocketLanding} from '../dist/rocket-landing.js';
import {explorationProgress} from '../dist/center-facilities.js';
import {appendHistory, validateHistory} from '../dist/world-history.js';
import {launchWorld} from '../dist/world-operations.js';
import {flightFromWorld, worldFromFlight} from '../dist/world-save.js';
import {flyLanding, orbit} from './fixtures/landing.mjs';
/** A circle about the planet: radius from its height, the plane tilted by `tilt` about a node at `node` (rad). */
function park(height, turn, tilt = 0, node = 0) {
  const r = PRIMARY.radius + height,
    line = new T.Vector3(0, Math.cos(node), Math.sin(node)),
    normal = new T.Vector3(1, 0, 0).applyAxisAngle(line, tilt),
    up = line.clone().applyAxisAngle(normal, turn);
  return {
    pos: center.clone().addScaledVector(up, r),
    vel: normal
      .clone()
      .cross(up)
      .multiplyScalar(Math.sqrt(PRIMARY.mu / r))
  };
}
test('it is reached from an equatorial orbit at any time: directly, or with a small burn on the way', () => {
  const span = orbitShape(ICE_MOON).period;
  let mended = 0;
  for (let i = 0; i < 10; i++) {
    const time = (i * span) / 10,
      {pos, vel} = park(80000, i * 2.4),
      plan = searchLunarDeparture(pos, vel, time, {moon: ICE_MOON});
    assert.equal(plan.moon, ICE_MOON);
    assert.ok(plan.deltaV < 960, plan.deltaV);
    let o = bodyOrbitState(plan.position, plan.afterVelocity, plan.time),
      pass = moonEncounter(o);
    if (plan.mend !== undefined) {
      mended++;
      const fix = searchCorrection(o, ICE_MOON, {lead: 3600});
      assert.ok(Math.abs(fix.deltaV - plan.mend) < 1 && fix.deltaV < 80, fix.deltaV);
      o = bodyOrbitState(fix.position, fix.velocity.clone().add(fix.impulse), fix.time);
      pass = moonEncounter(o);
    }
    assert.equal(pass.body, ICE_MOON);
    assert.ok(goodPass(pass), pass.altitude);
    // The craft that coasts there is where the encounter says.
    const {position} = coastDrift(
      o.r.clone().add(o.center),
      o.relativeVelocity,
      o.universalTime,
      pass.enter - o.universalTime + 1
    );
    assert.equal(referenceBody(position, pass.enter + 1).id, 'icemoon');
  }
  assert.ok(mended > 2 && mended < 10, 'both ways are used: ' + mended);
});
test('a departure flown a little wrong is put right on the way, at both moons', () => {
  for (const moon of [MOON, ICE_MOON]) {
    const {pos, vel} = park(90000, 1),
      plan = searchLunarDeparture(pos, vel, 5000, {moon});
    for (const error of [-3, 3]) {
      const v = plan.afterVelocity.clone().multiplyScalar(1 + error / plan.afterVelocity.length()),
        at = coastDrift(plan.position, v, plan.time, 3000),
        o = bodyOrbitState(at.position, at.velocity, plan.time + 3000),
        fix = searchCorrection(o, moon, {lead: 300});
      assert.ok(fix && fix.deltaV < 80, moon.id + error);
      const led = moonEncounter(
        bodyOrbitState(fix.position, fix.velocity.clone().add(fix.impulse), fix.time)
      );
      assert.equal(led.body, moon);
      assert.ok(Math.abs(led.altitude - moon.guide.mend.aim) < 4000);
    }
  }
});
test('time warp hands back at its edge, and a flight to the Moon knows nothing of it', () => {
  const time = 1000,
    {position, velocity} = bodyState(ICE_MOON, time),
    out = new T.Vector3(1, 0, 0),
    at = d => position.clone().addScaledVector(out, ICE_MOON.sphereOfInfluence + d);
  assert.deepEqual(coastStepLimit(at(500), velocity, time), {dt: 0, reason: 'soi'});
  assert.ok(coastStepLimit(at(-300000), velocity, time).dt > 0);
  const {pos, vel} = park(80000, 0),
    plan = searchLunarDeparture(pos, vel, 0);
  assert.equal(moonEncounter(bodyOrbitState(plan.position, plan.afterVelocity, plan.time)).body, MOON);
});
test('its plane is a target: the launch waits for it, and an orbit is turned into it', () => {
  const f = new Flight(preset('lunar-expedition'), 'land', 3000);
  try {
    f.step(1 / 120);
    assert.equal(planeLaunch(f), '');
    keepWorld(f, MOON);
    assert.equal(planeLaunch(f), '', 'the Moon goes round over the equator');
    keepWorld(f, ICE_MOON);
    const found = planeLaunch(f);
    assert.equal(found.target, ICE_MOON.name);
    assert.ok(Math.abs(found.inclination - 8) < 1e-6 && found.wait < 21600);
    assert.ok(targetMoonOrbit(f, f.orbit).normal.distanceTo(satelliteOrbit(ICE_MOON, 9).normal) < 1e-9);
  } finally {
    f.dispose();
  }
});
test('down from a low orbit, up again and the way home, by the autopilots', t => {
  const f = new Flight(preset('lander'), 'icemoon-orbit', 2e5);
  try {
    f.stageNext();
    f.step(1 / 120);
    assert.equal(f.orbit.bodyId, 'icemoon');
    assert.ok(Math.abs(f.orbit.periapsis - 10000) < 50);
    orbit(f, ICE_MOON, 10000);
    const down = new RocketLanding();
    down.start(f, {target: null, touchdown: 0.7});
    const r = flyLanding(f, down);
    t.diagnostic(JSON.stringify({...r, from: undefined, here: r.here}));
    assert.ok(r.landed && !r.broken, r.message);
    assert.ok(r.touch < 1.2 && r.tilt < 5);
    assert.equal(r.here.body, 'icemoon');
    // On its ground as on the Moon, once its legs have settled: it stands still through a save and on rails.
    for (let i = 0; i < 1200; i++) f.step(1 / 120);
    const still = loadFlight(saveFlight(f));
    try {
      advanceCoastFleet(still, 50000, {maxSteps: 10000});
      still.step(1 / 60);
      assert.ok(still.landed && still.orbit.bodyId === 'icemoon');
      assert.ok(still.orbit.speed < 0.05, String(still.orbit.speed));
    } finally {
      still.dispose();
    }
    const up = new AscentSession();
    up.start(f);
    for (let i = 0; i < 4000 * 120 && up.owner; i++) {
      up.step(f, 1 / 120);
      f.step(1 / 120);
    }
    assert.equal(up.state, 'complete', up.message);
    assert.ok(Math.abs(f.orbit.periapsis - 10000) < 1500 && Math.abs(f.orbit.apoapsis - 10000) < 1500);
    const home = searchLunarReturn(centerOfMass(f), f.vel, f.universalTime);
    assert.ok(home.deltaV < 260);
    assert.ok(Math.abs(home.exit.orbit.periapsis - 35000) < 200);
  } finally {
    f.dispose();
  }
});
test('the plan names its moon, is flown, saved and read again', () => {
  const f = new Flight(preset('lunar-return'), 'orbit', 41000);
  try {
    f.stageNext();
    f.step(1 / 120);
    const step = moonStep(f, f.orbit, ICE_MOON);
    assert.equal(step.kind, 'departure');
    assert.equal(step.name, 'シラタマへ移る');
    for (const text of [step.name, step.action, step.note, step.refusal]) assert.doesNotMatch(text, /モナカ/);
    assert.equal(moonStep(f, f.orbit).name, 'モナカへ移る');
    const plan = lunarDeparturePlan(f, ICE_MOON);
    if (!plan.ready) return assert.match(plan.warnings.join(), /推進剤/);
    f.maneuver = lunarDepartureNode(plan, f);
    assert.equal(f.maneuver.departure.body, 'icemoon');
    assert.ok(moonStep(f, f.orbit, ICE_MOON).planned);
    assert.ok(!moonStep(f, f.orbit, MOON).planned);
    setLunarLaunch(f, {...lunarLaunchSettings(f, ICE_MOON), altitude: 12000});
    const saved = saveFlight(f),
      back = loadFlight(structuredClone(saved));
    assert.deepEqual(back.maneuver, f.maneuver);
    assert.equal(lunarLaunchSettings(back, ICE_MOON).altitude, 12000);
    assert.equal(lunarLaunchSettings(back, MOON).altitude, 30000);
    back.dispose();
    for (const wrong of ['sun', 'pluto', 5]) {
      const bad = structuredClone(saved);
      bad.maneuver.departure.body = wrong;
      assert.throws(() => loadFlight(bad));
    }
  } finally {
    f.dispose();
  }
});
test('what is reached there is told by its name, and the first moon keeps its own records', () => {
  const at = {
    bodyId: 'icemoon',
    altitude: 9000,
    periapsis: 8000,
    apoapsis: 11000,
    surfaceSpeed: 160,
    influence: 1e6,
    landed: false,
    crashed: false
  };
  assert.deepEqual(milestonesNow(at), ['space', 'icemoon-arrival', 'icemoon-orbit']);
  const landed = milestonesNow({...at, periapsis: -5e4, landed: true, surfaceSpeed: 0});
  assert.deepEqual(landed, ['space', 'icemoon-arrival', 'icemoon-landing']);
  assert.equal(milestoneNews('icemoon-landing'), 'シラタマに着陸しました！');
  assert.equal(deedText(new Set(landed)), 'シラタマに着陸して、ぶじに帰ってきました！');
  assert.equal(deedText(new Set([...landed, 'moon-orbit'])), 'シラタマに着陸して、ぶじに帰ってきました！');
  const stands = flightOutcome({
    crashed: false,
    failure: null,
    settled: 'land',
    flew: true,
    reached: new Set(landed),
    onMoon: ICE_MOON,
    maxAltitude: 2.7e7,
    time: 1e5,
    chute: true,
    chuteUsed: false
  });
  assert.equal(stands.title, 'シラタマに着陸しました！');
  assert.doesNotMatch(stands.lines.join(), /モナカ/);
  const goal = flightGoal({
    ...{rocket: true, aircraft: false, fromHome: false, started: true, crashed: false, moon: 'landed'},
    ...{reached: new Set(landed), about: ICE_MOON, touch: false, piloted: false}
  });
  assert.equal(goal.text, 'シラタマにいます！ つぎの目標：離陸して母星へ帰る');
});
test('arrivals are recorded per moon and survive the check of the file', () => {
  const world = launchWorld(worldFromFlight(null), {
      parts: preset('lander'),
      name: 'Lander',
      environment: 'land'
    }),
    f = loadFlight(flightFromWorld(world));
  try {
    let {history} = world;
    for (const [i, moon] of [MOON, ICE_MOON].entries()) {
      f.time = f.universalTime = 10 * (i + 1);
      const {pos, vel} = moonTrial(moon, f.universalTime, 15000);
      f.pos.copy(pos);
      f.vel.copy(vel);
      history = recordLunarAchievements(history, f);
      assert.equal(recordLunarAchievements(history, f), history, 'once');
    }
    assert.deepEqual(
      history.slice(1).map(e => [e.type, e.bodyId]),
      [
        ['moon-arrival', 'moon'],
        ['moon-arrival', 'icemoon']
      ]
    );
    assert.deepEqual(validateHistory(JSON.parse(JSON.stringify(history)), f.universalTime), history);
    const home = appendHistory(
      {history, universalTime: 30},
      'recover',
      {vesselId: f.vesselId, vesselName: 'x', state: {time: 30}, parts: f.parts},
      {bodyId: 'planet'}
    );
    assert.equal(home.at(-1).moonEventIds.length, 2, 'it comes home from both');
    for (const body of ['planet', 'sun']) {
      const wrong = structuredClone(history);
      wrong[2].bodyId = body;
      assert.throws(() => validateHistory(wrong, f.universalTime));
    }
    // The exploration plan counts the first moon only.
    const there = history.filter(e => e.bodyId !== 'moon'),
      progress = explorationProgress(there);
    assert.equal(progress.moonArrival, null);
    assert.ok(explorationProgress(history).moonArrival);
  } finally {
    f.dispose();
  }
});
test('an executed burn on the way ends in the pass it was made for', () => {
  const f = new Flight(preset('lunar-return'), 'orbit', 7000);
  try {
    f.stageNext();
    const {pos, vel} = park(85000, 0.5),
      plan = searchLunarDeparture(pos, vel, f.universalTime, {moon: ICE_MOON}),
      v = plan.afterVelocity.clone().multiplyScalar(1.0008),
      at = coastDrift(plan.position, v, plan.time, 4000);
    for (const x of f.detached) x.dispose();
    f.detached = [];
    f.universalTime = plan.time + 4000;
    f.pos.copy(at.position).sub(f.stats.com.clone().applyQuaternion(f.q));
    f.vel.copy(at.velocity);
    f.step(1 / 120);
    const step = moonStep(f, f.orbit, ICE_MOON);
    assert.equal(step.kind, 'correction', step.refusal || step.note);
    f.maneuver = moonStepNode(f, f.orbit, undefined, ICE_MOON);
    advanceCoastFleet(f, f.maneuver.universalTime - f.universalTime - 60, {maxSteps: 10000});
    const s = new ManeuverSession();
    s.start(f);
    for (let i = 0; i < 600 * 120 && s.owner; i++) {
      s.step(f, 1 / 120);
      f.step(1 / 120);
    }
    assert.equal(s.state, 'complete', s.message);
    const pass = moonEncounter(bodyOrbitState(centerOfMass(f), f.vel, f.universalTime));
    assert.ok(goodPass(pass), String(pass.altitude));
    assert.ok(Math.abs(pass.altitude - ICE_MOON.guide.mend.aim) < 15000, String(pass.altitude));
    assert.equal(
      moonStep(f, bodyOrbitState(centerOfMass(f), f.vel, f.universalTime), ICE_MOON).kind,
      'capture'
    );
  } finally {
    f.dispose();
  }
});
test('a way there that runs nearer to the Moon first is still a way there, and never one through its sphere', () => {
  const span = orbitShape(ICE_MOON).period;
  let nearer = 0;
  for (let i = 0; i < 30; i++) {
    const {pos, vel} = park(80000, i * 2.4),
      plan = searchLunarDeparture(pos, vel, (i * span) / 30, {moon: ICE_MOON}),
      o = bodyOrbitState(plan.position, plan.afterVelocity, plan.time),
      pass = moonEncounter(o),
      moon = moonEncounter(o, [MOON]);
    assert.equal(pass.body, ICE_MOON);
    assert.equal(moon.enter, null);
    if (moon.altitude < pass.altitude) nearer++;
  }
  assert.ok(nearer > 0, 'the case is among them');
});
test('the ascent picks a plane the way home is found from, wherever the craft stands', () => {
  for (const moon of [MOON, ICE_MOON]) {
    const r = moon.radius + moon.guide.ascent.usual,
      count = 60;
    let found = 0;
    for (let i = 0; i < count; i++) {
      const time = i * 9000 + 40,
        latitude = Math.sin(i * 1.7) * 1.2,
        up = pointUnit({latitude: latitude * 57.29578, longitude: i * 137.5}),
        plane = homewardPlane(up, time + 2400, moon),
        normal = ascentPlane(up, plane.inclination, plane.south).normalize(),
        at = bodyState(moon, time);
      try {
        searchLunarReturn(
          at.position.add(up.clone().multiplyScalar(r)),
          at.velocity.add(
            normal
              .clone()
              .cross(up)
              .multiplyScalar(Math.sqrt(moon.mu / r))
          ),
          time
        );
        found++;
      } catch {}
    }
    assert.ok(found >= 0.95 * count, moon.id + ' ' + found);
  }
});
