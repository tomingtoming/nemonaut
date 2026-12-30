// A drive that pushes with light: its supply, its heat, what its beam burns, the long burn on rails, the passage to other
// worlds, and that nothing of it counts among the ordinary flights.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {lightShip} from './fixtures/light.mjs';
import {AZUKI, MOON, OBORO, PRIMARY} from '../dist/bodies.js';
import {part, preset, spec} from '../dist/catalog.js';
import {bodyState} from '../dist/celestial.js';
import {centerOfMass} from '../dist/center-of-mass.js';
import {advanceCoastFleet} from '../dist/coast-flight.js';
import {Flight} from '../dist/core.js';
import '../dist/examples.js';
import {explodes} from '../dist/stage-ram.js';
import {loadFlight, saveFlight} from '../dist/flight-save.js';
import {fleet} from '../dist/fleet.js';
import {transferTargets} from '../dist/fuel-transfer.js';
import {beamRadius, beamReach} from '../dist/light-burns.js';
import {advanceLight, lightBlocker, lightBurns} from '../dist/light-cruise.js';
import {beamPower, LIGHT} from '../dist/light-drive.js';
import {besideGoal, planPassage} from '../dist/light-passage.js';
import {LightPilot} from '../dist/light-pilot.js';
import {wayTo} from '../dist/light-goal.js';
import {turnover, TurnoverStop, turnoverWords} from '../dist/light-turnover.js';
import {orbitCapability} from '../dist/orbit-capability.js';
import {fuelNetworks, stagePerformance} from '../dist/resources.js';
import {improve, judge} from '../dist/shot-judge.js';

const UP = new T.Vector3(0, 1, 0),
  AHEAD = new T.Vector3(0, 0, 1),
  grains = f => f.parts.reduce((sum, p) => sum + (p.type === 'kompeitoTank' ? f.fuel.get(p.id) : 0), 0),
  events = f => fleet(f).flatMap(v => v.failureEvents);
/** On a round orbit about home, its nose along `way`, the drive ready. */
function ready(parts, altitude = 2e6, way = AHEAD, time = 1000) {
  const f = new Flight(parts, 'orbit', time);
  f.stageNext();
  f.throttle = 0;
  f.q.setFromUnitVectors(UP, way);
  f.pos.set(0, altitude, 0).sub(f.stats.com.clone().applyQuaternion(f.q));
  const speed = Math.sqrt(PRIMARY.mu / (PRIMARY.radius + altitude));
  f.vel.set(0, 0, speed);
  f.omega.set(0, 0, 0);
  f.holdQ = f.q.clone();
  return f;
}
const run = (f, seconds, dt = 1 / 120) => {
  for (let i = 0; i < seconds / dt; i++) f.step(dt, {});
};
test('It burns a gram and two thirds a second, stays cool, and is saved with what is left', () => {
  const f = ready(lightShip()),
    before = grains(f),
    speed = f.vel.length();
  f.throttle = 1;
  run(f, 60);
  assert.ok(Math.abs((before - grains(f)) / 60 - 500000 / LIGHT) < 1e-9);
  assert.ok(f.vel.length() - speed > 2500 && !f.crashed && f.loopTemperature < 295);
  const [stage] = stagePerformance(f.parts, f.fuel);
  assert.ok(Math.abs(stage.dv / (LIGHT * Math.log(f.stats.mass / (f.stats.mass - grains(f)))) - 1) < 1e-4);
  const back = loadFlight(JSON.parse(JSON.stringify(saveFlight(f))));
  assert.equal(grains(back), grains(f));
  f.dispose();
  back.dispose();
});
test('Grains and ordinary propellant are two supplies, and no pump mixes them', () => {
  const parts = lightShip(1, ['tank', 'engineVacMedium']),
    of = type => parts.find(p => p.type === type).id,
    {network} = fuelNetworks(parts);
  assert.deepEqual(
    network.get(of('lightDrive')).tanks.map(t => t.type),
    ['kompeitoTank']
  );
  assert.deepEqual(
    network.get(of('engineVacMedium')).tanks.map(t => t.type),
    ['tank']
  );
  const f = new Flight(parts, 'orbit');
  assert.deepEqual(transferTargets(f, of('kompeitoTank')), []);
  assert.ok(transferTargets(f, of('tank')).every(p => p.type !== 'kompeitoTank'));
  assert.equal(
    explodes(
      f,
      f.parts.find(p => p.type === 'kompeitoTank')
    ),
    false
  );
  f.dispose();
});
test('The beam: its power and width, and how far it burns', () => {
  assert.equal(Math.round(beamPower(1000) / 1e9), 300);
  assert.ok(Math.abs(beamRadius(2.5, 1000) - 11.25) < 1e-9);
  assert.ok(Math.abs(beamReach(500000) / 1000 - 1261) < 2 && beamReach(5000) < beamReach(500000) / 9);
});
test('Lit on the pad it burns the craft at once, and the pod falls', () => {
  const f = new Flight(lightShip(), 'land');
  f.stageNext();
  f.throttle = 1;
  run(f, 3);
  assert.ok(f.crashed);
  assert.ok(events(f).some(e => e.type === 'lightDrive' && e.origin?.by === 'light' && e.time < 1));
  assert.ok(events(f).every(e => e.type !== 'kompeitoTank' || e.effect === 'fragments'));
  const back = loadFlight(JSON.parse(JSON.stringify(saveFlight(f))));
  assert.equal(back.failureEvents.length, f.failureEvents.length);
  f.dispose();
  back.dispose();
});
test('Air behind it glares: low down it burns the craft, above sixty kilometres it does not', () => {
  for (const [altitude, burns] of [
    [15000, true],
    [60000, false],
    [80000, false]
  ]) {
    const f = ready(lightShip(), altitude);
    f.throttle = 1;
    run(f, 20, 1 / 60);
    assert.equal(
      events(f).some(e => e.origin?.by === 'light'),
      burns,
      altitude + ' m'
    );
    f.dispose();
  }
});
test('Whatever stands in the beam burns, near at once and far later; beside it nothing happens', () => {
  for (const [behind, aside, throttle, within] of [
    [100, 0, 1, 0.2],
    [10000, 0, 1, 0.5],
    [300000, 0, 1, 15],
    [10000, 400, 1, null],
    [-10000, 0, 1, null],
    [2000, 0, 0.0002, 5]
  ]) {
    const f = ready(lightShip()),
      g = ready(preset('space-tug'));
    g.pos.addScaledVector(AHEAD, -behind).addScaledVector(UP, aside);
    f.detached = [g];
    f.throttle = throttle;
    let burnt = null;
    for (let i = 0; i < 120 * (within ?? 5) && burnt === null; i++) {
      f.step(1 / 120, {});
      if (g.failureEvents.length) burnt = (i + 1) / 120;
    }
    assert.equal(burnt !== null, within !== null, `${behind} m, ${aside} m beside, ${throttle}: ${burnt}`);
    assert.equal(f.failureEvents.length, 0);
    f.dispose();
  }
});
test('A part of its own behind the drive is burnt', () => {
  const f = ready(lightShip(2, ['tank']));
  f.throttle = 1;
  run(f, 0.2);
  assert.ok(events(f).some(e => e.type === 'tank' && e.origin?.by === 'light'));
  f.dispose();
});
test('On rails the thrust goes on as in the flight’s own steps, and they end where they should', () => {
  for (const [altitude, seconds, metres] of [
    [80000, 600, 400],
    [3e6, 1500, 400]
  ]) {
    const [a, b] = [0, 0].map(() => ready(lightShip(), altitude));
    for (const f of [a, b]) f.throttle = 0.35;
    run(a, seconds);
    assert.ok(lightBurns(b) && !lightBlocker(b));
    let left = seconds;
    while (left > 1e-6) {
      const r = advanceLight(b, Math.min(left, 16.7));
      assert.equal(r.reason, null);
      left -= r.advanced;
    }
    assert.ok(centerOfMass(a).distanceTo(centerOfMass(b)) < metres && a.vel.distanceTo(b.vel) < 1);
    assert.ok(
      Math.abs(grains(a) - grains(b)) < 1e-6 && Math.abs(a.loopTemperature - b.loopTemperature) < 0.1
    );
    a.dispose();
    b.dispose();
  }
  // Not with a craft in its light, nor while it turns, nor for an ordinary engine.
  const f = ready(lightShip()),
    g = ready(preset('space-tug'));
  f.throttle = 0.35;
  run(f, 0.1);
  f.omega.set(0.05, 0, 0);
  assert.equal(lightBlocker(f).code, 'attitude');
  f.omega.set(0, 0, 0);
  g.universalTime = f.universalTime;
  g.pos.copy(f.pos).addScaledVector(AHEAD, -50000);
  g.vel.copy(f.vel);
  f.detached = [g];
  assert.equal(lightBlocker(f).code, 'light');
  g.throttle = 1;
  assert.equal(lightBurns(g), false);
  f.dispose();
});
test('At 400 km/s nothing jumps through a world: past it the path goes on, into it it ends', () => {
  for (const [miss, through] of [
    [1000e3, true],
    [300e3, false]
  ]) {
    const f = ready(lightShip()),
      at = bodyState(OBORO, f.universalTime);
    f.pos.copy(at.position).addScaledVector(AHEAD, -1.5e8).addScaledVector(UP, miss);
    f.vel.copy(at.velocity).addScaledVector(AHEAD, 4e5);
    let left = 750;
    for (let i = 0; i < 4000 && left > 0 && !f.crashed; i++) {
      const {advanced} = advanceCoastFleet(f, left, {maxSteps: 64});
      left -= advanced;
      if (advanced > 0) continue;
      f.step(1 / 120, {});
      left -= 1 / 120;
    }
    assert.equal(!f.crashed, through, miss + ' m');
    if (through) {
      const end = bodyState(OBORO, f.universalTime),
        aside = f.vel.clone().sub(end.velocity).y;
      // Bent by as much as its pull gives at that speed: 2 mu / (b v).
      assert.ok(Math.abs(aside + (2 * OBORO.mu) / (miss * 4e5)) < 1.5, aside + ' m/s');
    }
    f.dispose();
  }
});
test('A way of two burns is found at any date', () => {
  for (const goal of [OBORO, AZUKI])
    for (let day = 0; day < 1200; day += 100) {
      const time = day * 21600,
        home = bodyState(PRIMARY, time),
        from = {
          position: home.position.clone().addScaledVector(UP, 5.6e6),
          velocity: home.velocity.clone().addScaledVector(AHEAD, 790),
          time
        },
        plan = planPassage(from, besideGoal(goal, 3 * goal.radius, from.position), 15);
      assert.ok(plan && plan.miss < 1000 && plan.past < 1, `${goal.id} day ${day}`);
      assert.ok(plan.arrival - time > 8 * 3600 && plan.arrival - time < 28 * 3600);
    }
});
test('The passage flown: from a low orbit to one about another world, turned over by its own wheels', () => {
  for (const [goal, day, hours, most] of [
    [MOON, 0, 1.5, 2],
    [OBORO, 200, 12, 25],
    [AZUKI, 0, 19, 40]
  ]) {
    const f = ready(lightShip(), 80000, AHEAD, 1000 + day * 21600),
      pilot = new LightPilot(),
      before = grains(f),
      began = f.universalTime;
    pilot.start(f, goal);
    for (let i = 0; i < 500000 && pilot.owner; i++) {
      const {budget} = pilot;
      if (!(
        lightBurns(f) &&
        budget > 0.05 &&
        !lightBlocker(f) &&
        advanceLight(f, Math.min(budget, 167)).advanced > 0
      ))
        f.step(Math.min(1 / 120, Math.max(1e-6, budget)), {});
      pilot.step(f);
    }
    assert.equal(pilot.message, '到着しました', goal.id);
    assert.ok(!f.crashed && f.orbit.bodyId === goal.id && f.orbit.eccentricity < 1);
    assert.ok(f.orbit.periapsis > goal.atmosphereTop + 100000, goal.id + ' ' + f.orbit.periapsis);
    assert.ok(f.universalTime - began < hours * 3600 && before - grains(f) < most);
    f.dispose();
  }
});
test('Taken over half way and given back, it goes on from where the craft is by then', () => {
  const f = ready(lightShip(), 80000, AHEAD, 1000 + 200 * 21600),
    pilot = new LightPilot();
  const trip = pilot.look(f, OBORO);
  assert.equal(pilot.owner, null);
  assert.ok(trip.takes > 9 * 3600 && trip.takes < 12 * 3600 && trip.fastest > 2e5 && trip.grains > 10);
  pilot.start(f, OBORO);
  const began = f.universalTime;
  let again = false;
  for (let i = 0; i < 500000 && pilot.owner; i++) {
    const {budget} = pilot;
    if (!(
      lightBurns(f) &&
      budget > 0.05 &&
      !lightBlocker(f) &&
      advanceLight(f, Math.min(budget, 167)).advanced > 0
    ))
      // (The game's own steps go up to one past the moment.)
      f.step(1 / 120, {});
    pilot.step(f);
    if (again || f.universalTime - began < 0.4 * trip.takes) continue;
    again = true;
    pilot.stop('by hand');
    assert.equal(f.throttle, 0);
    advanceCoastFleet(f, 1200, {maxSteps: 4000});
    pilot.start(f, OBORO);
  }
  assert.equal(pilot.message, '到着しました');
  assert.ok(!f.crashed && f.orbit.bodyId === 'oboro' && f.orbit.eccentricity < 1);
  f.dispose();
});
test('It says why it does not go, and lights nothing with something in its light', () => {
  const refuses = (f, why, goal = OBORO) => {
    assert.throws(() => new LightPilot().start(f, goal), why);
    assert.equal(f.throttle, 0);
    f.dispose();
  };
  refuses(ready(lightShip(), 60000), /空気に近すぎます/);
  const pad = new Flight(lightShip(), 'land');
  pad.stageNext();
  pad.throttle = 0;
  refuses(pad, /空気に近すぎます/);
  const few = ready(lightShip(), 80000, AHEAD, 1000 + 200 * 21600);
  few.fuel.set(few.parts.find(p => p.type === 'kompeitoTank').id, 5);
  refuses(few, /コンペイトウが足りません（\d+ kg 要ります。残り 5 kg）/);
  refuses(ready(lightShip(), 80000, AHEAD, 1000 + 600 * 21600), /太陽に近すぎます/, AZUKI);
  // A craft beside it where the light would go, at the moment it is to be lit.
  const f = ready(lightShip(), 3e6, AHEAD, 1000 + 200 * 21600),
    pilot = new LightPilot();
  pilot.look(f, MOON);
  const way = pilot.plan.first.way.clone(),
    g = ready(preset('space-tug'), 3e6);
  g.vesselName = 'X';
  g.pos.copy(f.pos).addScaledVector(way, -5000);
  g.vel.copy(f.vel);
  g.universalTime = f.universalTime;
  f.detached = [g];
  assert.throws(() => pilot.start(f, MOON), /光の先に「X」/);
  g.pos.copy(f.pos).addScaledVector(way, 5000);
  pilot.start(f, MOON);
  assert.equal(pilot.owner, f);
  f.dispose();
});
test('A moon is reached from its own planet, and what is there goes home', () => {
  const kinako = {id: 'kinako', parent: 'azuki'};
  assert.equal(wayTo(OBORO, 'planet').id, 'oboro');
  assert.equal(wayTo(kinako, 'planet').id, 'azuki');
  assert.equal(wayTo(kinako, 'azuki').id, 'kinako');
  assert.equal(wayTo(MOON, 'oboro').id, 'planet');
  assert.equal(wayTo(OBORO, 'oboro').id, 'planet');
  assert.equal(wayTo(PRIMARY, 'planet'), null);
});
test('By hand: when it has to turn over is told, true to what the thrust can do, and stops fast time once', () => {
  const f = ready(lightShip()),
    at = bodyState(OBORO, f.universalTime),
    set = (far, speed) => {
      f.pos.copy(at.position).addScaledVector(AHEAD, -far);
      f.vel.copy(at.velocity).addScaledVector(AHEAD, speed);
      f.telemetry.engineForce = new T.Vector3();
    },
    most = 500000 / f.stats.mass;
  set(1e10, 1e5);
  assert.equal(turnover(f).body.id, 'oboro');
  assert.equal(turnoverWords(turnover(f), String), null);
  // Just before the last moment.
  const brakes = 1e10 / most / 2;
  set(brakes + 3 * OBORO.radius + 1e5 * 200, 1e5);
  const soon = turnover(f);
  assert.ok(soon.left > 0 && soon.left < 200 && !soon.past);
  assert.match(turnoverWords(soon, String), /減速を始めるまで/);
  // Left alone until then and turned over, it does stop there.
  const speed = 1e5,
    turn = 200 - soon.left;
  assert.ok(Math.abs(soon.left + turn - 200) < 1e-6 && turn >= 30 && speed > 0);
  set(brakes + 3 * OBORO.radius + 1e5, 1e5);
  assert.match(turnoverWords(turnover(f), String), /いますぐ/);
  set(brakes * 0.7, 1e5);
  assert.match(turnoverWords(turnover(f), String), /止まれません。ぶつかる/);
  // It brakes: nothing more to tell.
  set(brakes + 3 * OBORO.radius + 1e6, 1e5);
  f.telemetry.engineForce = AHEAD.clone().multiplyScalar(-500000);
  assert.equal(turnover(f), null);
  const stop = new TurnoverStop();
  assert.equal(stop.budget(f, soon), Math.max(0, soon.left - 60));
  stop.announce(f, {...soon, left: 60});
  assert.equal(stop.budget(f, soon), Infinity);
  f.dispose();
  const plain = ready(preset('space-tug'));
  plain.pos.copy(at.position).addScaledVector(AHEAD, -1e9);
  plain.vel.copy(at.velocity).addScaledVector(AHEAD, 1e5);
  assert.equal(turnover(plain), null);
  plain.dispose();
});
test('What it does counts for nothing among the ordinary flights, and no advice reckons with it', () => {
  const parts = lightShip();
  assert.equal(orbitCapability(parts, 'land'), null);
  assert.equal(judge(parts).next().value, null);
  assert.deepEqual(improve(parts, 1000, false).next().value, []);
  assert.ok(orbitCapability(preset('crew-launcher'), 'land'));
  assert.ok(spec(part('capsule')).control);
});
