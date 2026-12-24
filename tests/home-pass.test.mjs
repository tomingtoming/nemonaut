// 「母星へ帰る」 from a path that only passes the Moon, or comes down from it over the air: the burn that is found,
// flown by the automatic burn, against where it was said to lead; and what is said where there is none.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {Flight, statistics} from '../dist/core.js';
import {preset} from '../dist/catalog.js';
import {MOON, PRIMARY, bodyOrbitState, bodyState} from '../dist/celestial.js';
import {centerOfMass} from '../dist/center-of-mass.js';
import {coastDrift} from '../dist/coast-orbit.js';
import {advanceCoastFleet} from '../dist/coast-flight.js';
import {searchHome} from '../dist/home-pass.js';
import {homePeriapsis, lunarEscape} from '../dist/lunar-return.js';
import {ManeuverSession} from '../dist/maneuver-session.js';
import {homeStep, moonStep, moonStepNode} from '../dist/moon-mission.js';
import {vesselForecast} from '../dist/vessel-forecast.js';
import {strandedBy, deltaVLeft} from '../dist/way-home.js';

/**
 * A pass: how fast the craft comes to the Moon (outward, against the Moon's motion, m/s), how near it goes by
 * (m over the ground), on which side, and the share of the way through the sphere that is behind it.
 */
function pass({out = 200, back = 350, low = 444000, side = -1, along = 0.05, time = 26000}) {
  const moon = bodyState(MOON, time),
    up = moon.position.clone().sub(bodyState(PRIMARY).position).normalize(),
    way = moon.velocity.clone().normalize(),
    arriving = up.multiplyScalar(out).addScaledVector(way, -back),
    speed = arriving.length(),
    energy = speed ** 2 / 2 - MOON.mu / MOON.sphereOfInfluence,
    near = MOON.radius + low,
    aside = (near * Math.sqrt(2 * (energy + MOON.mu / near))) / speed,
    ahead = arriving.clone().normalize(),
    across = new T.Vector3(1, 0, 0).cross(ahead).multiplyScalar(side),
    r = across
      .multiplyScalar(aside)
      .addScaledVector(ahead, -Math.sqrt(MOON.sphereOfInfluence ** 2 - aside ** 2) * 0.9999),
    from = r.add(moon.position),
    velocity = arriving.add(moon.velocity),
    exit = lunarEscape(from, velocity, time),
    wait = (exit.time - time) * along,
    at = coastDrift(from, velocity, time, wait);
  return {orbit: bodyOrbitState(at.position, at.velocity, time + wait), exit};
}
/** A craft on that path, its first stage lit. */
function put(name, orbit, fuel = 1) {
  const f = new Flight(preset(name), 'orbit');
  f.universalTime = orbit.universalTime;
  f.stageNext();
  for (const [id, kg] of f.fuel) f.fuel.set(id, kg * fuel);
  f.stats = statistics(f.parts, f.fuel);
  f.buildColliders();
  f.pos.add(orbit.r.clone().add(orbit.center).sub(centerOfMass(f)));
  f.vel.copy(orbit.relativeVelocity).add(orbit.bodyVelocity);
  f.throttle = 0;
  f.orbit = bodyOrbitState(centerOfMass(f), f.vel, f.universalTime);
  return f;
}
function burn(f) {
  const session = new ManeuverSession(),
    {maneuver} = f;
  advanceCoastFleet(f, Math.max(0.5, maneuver.universalTime - f.universalTime - 80), {maxSteps: 10000});
  session.start(f, {throttle: maneuver.executionThrottle});
  for (let i = 0; i < 400 * 120 && session.owner; i++) {
    session.step(f, 1 / 120);
    f.step(1 / 120);
  }
  assert.equal(session.state, 'complete', session.message);
}
const PASSES = [
  {name: 'the player’s, still far out'},
  {name: 'on the other side of the Moon', side: 1},
  {name: 'low, just before the nearest point', low: 20000, along: 0.4},
  {name: 'low, after it', low: 20000, along: 0.7},
  {name: 'fast, on its way out of the planet’s reach as well', out: 420, low: 20000, along: 0.2},
  {name: 'slow and wide', out: 120, back: 320, low: 1200000, along: 0.3, time: 90000}
];
test('from every pass a burn is found that no other direction or moment beats', t => {
  for (const {name, ...which} of PASSES) {
    const {orbit, exit} = pass(which),
      started = performance.now(),
      found = searchHome(orbit, {aim: 35000, lead: 120}),
      took = performance.now() - started;
    assert.ok(found, name);
    const home = lunarEscape(found.position, found.velocity.clone().add(found.impulse), found.time);
    assert.ok(Math.abs(home.orbit.periapsis - 35000) < 100, `${name}: ${home.orbit.periapsis}`);
    assert.ok(home.orbit.energy < 0);
    // Burns of nine tenths of it, to every side and at every moment, do not come home.
    const from = orbit.r.clone().add(orbit.center),
      velocity = orbit.relativeVelocity.clone().add(orbit.bodyVelocity),
      span = exit.time - orbit.universalTime - 180;
    for (let k = 0; k < 6; k++) {
      const wait = 120 + (span * k) / 5,
        at = coastDrift(from, velocity, orbit.universalTime, wait);
      for (let i = 0; i < 80; i++) {
        const z = 1 - (2 * (i + 0.5)) / 80,
          turn = i * 2.399963,
          push = new T.Vector3(Math.cos(turn), Math.sin(turn), 0)
            .multiplyScalar(Math.sqrt(1 - z * z))
            .setZ(z)
            .multiplyScalar(found.deltaV * 0.9),
          pushed = at.velocity.clone().add(push),
          near = bodyOrbitState(at.position, pushed, orbit.universalTime + wait);
        if (near.vertical < 0 && near.periapsis < 10000) continue;
        const led = lunarEscape(at.position, pushed, orbit.universalTime + wait);
        if (!led || led.orbit.energy > -1.5e5) continue;
        assert.ok(
          led.orbit.periapsis > 35000 === exit.orbit.periapsis > 35000,
          `${name}: ${wait} s, ${push.toArray()}`
        );
      }
    }
    t.diagnostic(`${name}: ${found.deltaV.toFixed(1)} m/s in ${took.toFixed(1)} ms`);
  }
});
test('the plan is flown to the lowest point it names, and the map forecasts the same', () => {
  for (const [craft, which] of [
    ['lander', {}],
    ['lunar-return', {low: 20000, along: 0.7}]
  ]) {
    const {orbit, exit} = pass(which),
      f = put(craft, orbit),
      aim = craft === 'lander' ? 35000 : 15000;
    try {
      assert.ok(exit.orbit.periapsis > 100000, 'the path itself does not come home');
      const step = homeStep(f, f.orbit);
      assert.equal(step.name, '母星へ帰る');
      assert.equal(step.refusal, '');
      assert.match(step.note, /Δv 約 \d+ m\/s（残り \d+ m\/s）で、母星近点 (35|15)\.0 km/);
      f.maneuver = moonStepNode(f, f.orbit, 'return');
      const {predictedPeriapsis} = f.maneuver.returnPlan,
        ahead = vesselForecast(f, f.maneuver, f.orbit);
      assert.ok(Math.abs(predictedPeriapsis - aim) < 1000, String(predictedPeriapsis));
      assert.equal(ahead.drift, '');
      assert.ok(Math.abs(homePeriapsis(ahead.orbit) - predictedPeriapsis) < 500);
      assert.ok(homeStep(f, f.orbit).planned);
      burn(f);
      assert.ok(Math.abs(homePeriapsis(f.orbit) - predictedPeriapsis) < 500, String(homePeriapsis(f.orbit)));
      assert.match(homeStep(f, f.orbit).refusal, /母星へ帰る道すじに乗っています/);
    } finally {
      f.dispose();
    }
  }
});
test('on the way in both ways on are offered; past the Moon, or without the fuel to stay, the way home', () => {
  const inward = put('lander', pass({}).orbit),
    outward = put('lander', pass({along: 0.7}).orbit),
    poor = put('lunar-return', pass({}).orbit, 0.05);
  try {
    assert.equal(moonStep(inward, inward.orbit).kind, 'capture');
    assert.equal(homeStep(inward, inward.orbit).kind, 'return');
    assert.equal(moonStep(outward, outward.orbit).kind, 'return');
    assert.ok(deltaVLeft(poor) < 250);
    assert.equal(moonStep(poor, poor.orbit).kind, 'return');
  } finally {
    for (const f of [inward, outward, poor]) f.dispose();
  }
});
test('too little Δv and too little time are said with what is missing', () => {
  const {orbit} = pass({low: 20000, along: 0.7, out: 300}),
    poor = put('lunar-return', orbit, 0.02),
    late = put('lander', pass({along: 0.99}).orbit);
  try {
    const need = searchHome(orbit, {aim: 15000, lead: 90}).deltaV,
      have = deltaVLeft(poor);
    assert.ok(have < need / 2, `${have} for ${need}`);
    const {refusal} = homeStep(poor, poor.orbit);
    assert.match(refusal, /足りません/);
    assert.match(refusal, new RegExp(' ' + Math.round(have) + ' m/s'));
    assert.throws(() => moonStepNode(poor, poor.orbit, 'return'), /足りません/);
    assert.ok(strandedBy(poor, poor.orbit));
    assert.match(homeStep(late, late.orbit).refusal, /まもなくモナカの重力圏を出ます/);
    assert.throws(() => moonStepNode(late, late.orbit, 'return'), /まもなくモナカの重力圏を出ます/);
  } finally {
    poor.dispose();
    late.dispose();
  }
});
test('after the Moon a path over the air is brought down into it the same way', () => {
  const {exit} = pass({}),
    at = coastDrift(exit.position, exit.velocity, exit.time, 3000),
    f = put('lander', bodyOrbitState(at.position, at.velocity, exit.time + 3000));
  try {
    assert.equal(f.orbit.bodyId, 'planet');
    assert.ok(f.orbit.periapsis > 100000);
    const step = moonStep(f, f.orbit);
    assert.equal(step.name, '母星へ帰る');
    assert.equal(step.refusal, '');
    f.maneuver = moonStepNode(f, f.orbit);
    assert.ok(homeStep(f, f.orbit).planned);
    burn(f);
    assert.ok(Math.abs(f.orbit.periapsis - 35000) < 1500, String(f.orbit.periapsis));
    assert.match(moonStep(f, f.orbit).refusal, /母星へ帰る道すじに乗っています（母星近点/);
  } finally {
    f.dispose();
  }
});
test('from a low orbit about the planet, and on the way to the Moon, there is no such step', () => {
  const f = new Flight(preset('lander'), 'orbit');
  try {
    f.orbit = bodyOrbitState(centerOfMass(f), f.vel, f.universalTime);
    assert.equal(homeStep(f, f.orbit), null);
    assert.equal(moonStep(f, f.orbit).kind, 'departure');
  } finally {
    f.dispose();
  }
});
