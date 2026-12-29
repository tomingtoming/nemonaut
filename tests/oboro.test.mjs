// The planet under the cloud: its place, its air, what thick air does to engines, the window from home, and the fall.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import '../dist/sample-craft.js';
import {OBORO, PRIMARY, SUN} from '../dist/bodies.js';
import {part, preset, spec} from '../dist/catalog.js';
import {CapsuleLanding} from '../dist/capsule-landing.js';
import {bodyOrbitState, bodyState, sunward} from '../dist/celestial.js';
import {centerOfMass} from '../dist/center-of-mass.js';
import {keplerDrift} from '../dist/coast-orbit.js';
import {flightOutcome} from '../dist/flight-result.js';
import {flightGoal, shipStays} from '../dist/flight-guide.js';
import {Flight} from '../dist/core.js';
import {canControl} from '../dist/fleet.js';
import {heatClock} from '../dist/heat-clock.js';
import {solarGeneration} from '../dist/power.js';
import {nextWindow} from '../dist/planet-transfer.js';
import {bodyAir} from '../dist/planet.js';
import {engineIsp} from '../dist/resources.js';
import {surfaceAngularVelocity, surfaceRelativeVelocity} from '../dist/surface-frame.js';
import {flyLanding, place} from './fixtures/landing.mjs';
test('Its edge, its turning backwards and its air fit its pull', () => {
  const edge = OBORO.orbitRadius * (OBORO.mu / SUN.mu) ** 0.4;
  assert.ok(Math.abs(OBORO.sphereOfInfluence / edge - 1) < 0.001);
  assert.ok(surfaceAngularVelocity(OBORO).x < 0);
  const ground = bodyAir(OBORO, 0);
  assert.ok(Math.abs(ground.pressure - 3e5) < 1 && Math.abs(ground.temperature - 480) < 1e-9);
  assert.equal(ground.oxygen, 0);
  // At rest: the pressure falls by the weight of what lies between.
  for (let h = 0; h < 80000; h += 1000) {
    const a = bodyAir(OBORO, h),
      b = bodyAir(OBORO, h + 100),
      pull = OBORO.mu / (OBORO.radius + h) ** 2;
    assert.ok(Math.abs((a.pressure - b.pressure) / (a.density * pull * 100) - 1) < 0.12, h + ' m');
    assert.ok(b.pressure < a.pressure && b.temperature < a.temperature);
  }
});
test('In air thicker than home’s an engine goes on losing; up to home’s nothing has changed', () => {
  const engine = part('engineVacMedium'),
    sea = part('engineSeaMedium'),
    at = p => [engineIsp(engine, p), engineIsp(sea, p)];
  assert.deepEqual(
    at(101325).map(Math.round),
    [engine, sea].map(p => Math.round(engineIsp(p, 101325)))
  );
  assert.ok(at(2e5)[1] < at(101325)[1] && at(3e5)[1] < at(2e5)[1] && at(3e5)[1] > 200, 'one for the ground');
  assert.equal(at(3e5)[0], 1, 'one for space gives nothing there');
  // The old small engine names no loss: none up to home's pressure, to the bit, and a tenth for each bar more.
  const old = part('engine');
  for (const p of [0, 1, 5e4, 101325]) assert.equal(engineIsp(old, p), spec(old).isp);
  assert.ok(Math.abs(engineIsp(old, 3 * 101325) / spec(old).isp - 0.8) < 1e-9);
  assert.equal(engineIsp(part('propeller'), 3e5), spec(part('propeller')).isp, 'a screw is no rocket');
  // The flight itself, by the engine in Rust.
  const f = new Flight(preset('lunar-expedition'), 'orbit', 1000);
  f.stageNext();
  const lit = f.parts.filter(p => f.active.has(p.id));
  assert.ok(lit.length && lit.every(p => p.type === 'engineSeaMedium'));
  for (const height of [0, 5000, 20000]) {
    place(f, OBORO, new T.Vector3(0, OBORO.radius + height + 30, 0), new T.Vector3(0, 0, 1));
    f.throttle = 1;
    f.step(1 / 120, {});
    const share = engineIsp(lit[0], bodyAir(OBORO, height + 30).pressure) / engineIsp(lit[0], 0),
      most = lit.reduce((sum, p) => sum + spec(p).thrust, 0);
    assert.ok(
      Math.abs(f.lastThrust / most - share) < 0.01,
      `${height} m: ${f.lastThrust / most} for ${share}`
    );
  }
  f.dispose();
  const g = new Flight(preset('lunar-return'), 'orbit', 1000);
  g.stageNext();
  place(g, OBORO, new T.Vector3(0, OBORO.radius + 40, 0), new T.Vector3(0, 0, 1));
  g.throttle = 1;
  g.step(1 / 120, {});
  const [small] = g.parts.filter(p => g.active.has(p.id));
  assert.equal(small.type, 'engine');
  const now = bodyAir(OBORO, 40).pressure;
  assert.ok(Math.abs(g.lastThrust / spec(small).thrust - engineIsp(small, now) / engineIsp(small, 0)) < 0.01);
  g.dispose();
});
test('The first window from home comes within the first half year and near the best there is', () => {
  const w = nextWindow(PRIMARY, OBORO, 0, 680000, new T.Vector3(1, 0, 0));
  assert.ok(w.departure > 60 * 21600 && w.departure < 160 * 21600);
  assert.ok(w.burn < 1120 && w.arriving < 900, `${w.burn} and ${w.arriving} m/s`);
});
/** Falls in from a path that came from the Sun, shield first; the parachutes are let go at `height`. */
function fall(parts, drops, height) {
  const f = new Flight(parts, 'orbit', 1000);
  for (let i = 0; i < drops; i++) f.stageNext();
  const low = OBORO.radius + 20000,
    at = keplerDrift(
      new T.Vector3(0, low, 0),
      new T.Vector3(0, 0, Math.sqrt(850 ** 2 + (2 * OBORO.mu) / low)),
      OBORO.mu,
      -124
    ),
    wind = () => surfaceRelativeVelocity(centerOfMass(f), f.vel, f.universalTime, OBORO),
    began = f.universalTime;
  place(f, OBORO, at.position, at.velocity);
  f.sas = true;
  f.sasMode = 'hold';
  f.q.setFromUnitVectors(new T.Vector3(0, 1, 0), wind().negate().normalize());
  let landed = NaN;
  for (let i = 0; i < 120 * 1500 && !f.crashed; i++) {
    const v = wind();
    if (v.length() > 5 && !f.landed)
      f.holdQ = new T.Quaternion()
        .setFromUnitVectors(new T.Vector3(0, 1, 0).applyQuaternion(f.q), v.negate().normalize())
        .multiply(f.q)
        .normalize();
    if (
      i % 60 === 0 &&
      centerOfMass(f).distanceTo(bodyState(OBORO, f.universalTime).position) - OBORO.radius < height
    )
      for (const c of f.chutes.values()) if (c.status === 'stowed') c.status = 'armed';
    f.step(1 / 120, {});
    if (f.landed && Number.isNaN(landed)) landed = f.universalTime - began;
  }
  const end = f.universalTime - began,
    causes = f.failureEvents.map(e => e.type + ' ' + e.cause);
  f.dispose();
  return {landed, end, causes};
}
test('A capsule of today lands under its parachute, works for two or three minutes and dies of the heat', () => {
  const {landed, end, causes} = fall(preset('lunar-return'), 1, 1500);
  assert.ok(landed > 400 && landed < 700, landed + ' s to the ground');
  assert.ok(end - landed > 100 && end - landed < 240, end - landed + ' s there');
  assert.equal(causes.at(-1), 'capsule thermal');
});
test('A small probe is too light: under its parachute it is cooked before it is down', () => {
  const core = part('probe', [0, 0, 0]),
    {landed, causes} = fall(
      [
        core,
        part('heatShieldSmall', [0, -0.3, 0], [0, 0, 0], core.id),
        part('parachute', [0, 0.4, 0], [0, 0, 0], core.id)
      ],
      0,
      5000
    );
  assert.ok(Number.isNaN(landed));
  assert.deepEqual(causes, ['probe thermal']);
});
test('Under the cloud a panel gives about a tenth, whichever way it looks up; over it as in space', () => {
  const at = height => {
      const sun = sunward(bodyState(OBORO, 0).position, 0);
      return {pos: bodyState(OBORO, 0).position.addScaledVector(sun, OBORO.radius + height), sun};
    },
    given = height => {
      const {pos, sun} = at(height),
        q = new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 0, 1), sun);
      return solarGeneration([part('solar', [0, 0, 0])], pos, q, 0);
    };
  assert.ok(Math.abs(given(400) / given(60000) - 0.1) < 0.002, given(400) + ' of ' + given(60000));
  assert.ok(given(34000) < given(38001) && given(34000) > given(29000));
});
test('An open wing follows the Sun under the cloud as over it: a tenth of its light, from whichever side it shines', () => {
  const sun = sunward(bodyState(OBORO, 0).position, 0),
    at = height => bodyState(OBORO, 0).position.addScaledVector(sun, OBORO.radius + height),
    given = (height, cells, type = 'solar') =>
      solarGeneration(
        [part(type, [0, 0, 0])],
        at(height),
        new T.Quaternion().setFromUnitVectors(cells.clone().normalize(), sun),
        0
      ),
    front = new T.Vector3(0, 0, 1),
    back = new T.Vector3(0, 0, -1),
    edge = new T.Vector3(0, 1, 0);
  for (const height of [60000, 34000, 400])
    for (const cells of [back, edge])
      assert.ok(Math.abs(given(height, cells) / given(height, front) - 1) < 1e-6, height + ' m');
  for (const cells of [front, back, edge])
    assert.ok(Math.abs(given(400, cells) / given(60000, front) - 0.1) < 0.002);
  // What lies on a deck does not turn: over the cloud nothing from behind, under it the glow of the sky.
  assert.equal(given(60000, back, 'solarDeck'), 0);
  assert.ok(given(400, edge, 'solarDeck') > 0 && given(400, edge, 'solarDeck') < given(400, front));
});
test('Vesper’s landing by itself lets the probe go first: the ship is not taken down with it', () => {
  const f = new Flight(preset('oboro-probe'), 'oboro-orbit', 1000);
  try {
    const landing = new CapsuleLanding();
    landing.start(f, {target: null, touchdown: 0.7});
    for (let i = 0; i < 600 * 60 && landing.phase !== 'coast'; i++) {
      landing.step(f, 1 / 60);
      f.step(1 / 60, {});
    }
    assert.equal(landing.phase, 'coast');
    const relay = f.detached.find(v => v.parts.some(p => p.type === 'dishLarge')),
      o = bodyOrbitState(centerOfMass(relay), relay.vel, relay.universalTime);
    assert.ok(o.periapsis > 100000 && !relay.failureEvents.length && !f.failureEvents.length);
    // The ship lights its own engine with its next press.
    assert.ok(canControl(relay));
    relay.stageNext();
    for (let i = 0; i < 5 && !relay.active.size; i++) relay.stageNext();
    assert.ok(relay.parts.some(p => p.type === 'engineVacMedium' && relay.active.has(p.id)));
  } finally {
    f.dispose();
  }
});
test('Vesper: one press lets the probe go, it comes down by itself and works; its ship stays up as the relay', () => {
  const f = new Flight(preset('oboro-probe'), 'oboro-orbit', 1000);
  try {
    f.stageNext();
    const [relay] = f.detached;
    assert.ok(f.parts.some(p => p.type === 'probeDeep') && canControl(f) && canControl(relay));
    assert.ok(relay.parts.some(p => p.type === 'dishLarge') && relay.parts.some(p => spec(p).solarPower));
    for (let i = 0; i < 600; i++) f.step(1 / 60, {});
    assert.ok(relay.pos.distanceTo(f.pos) > 4, 'clear of each other');
    const landing = new CapsuleLanding();
    landing.start(f, {target: null, touchdown: 0.7});
    const r = flyLanding(f, landing, {most: 20000});
    assert.equal(r.state, 'complete', r.message);
    assert.ok(r.landed && !r.broken);
    assert.deepEqual([...f.parts, ...relay.parts].filter(p => p.type === 'probeDeep').length, 1);
    assert.ok(heatClock(f).left > 1800, heatClock(f).left + ' s to work');
    const o = bodyOrbitState(centerOfMass(relay), relay.vel, relay.universalTime);
    assert.ok(o.bodyId === 'oboro' && o.periapsis > OBORO.atmosphereTop && !relay.failureEvents.length);
  } finally {
    f.dispose();
  }
});
/** What the hint leads to by hand: the probe let go, the SAS set (or left, or switched off), full thrust. */
function byHand(f, {sas, after, wait}) {
  const run = seconds => {
    for (let i = 0; i < seconds * 60; i++) f.step(1 / 60, {});
  };
  f.stageNext();
  const ship = f.detached.at(-1);
  assert.ok(f.parts.some(p => p.type === 'probeDeep') && ship.parts.some(p => p.type === 'dishLarge'));
  run(after);
  if (sas) f.sasMode = sas;
  else f.sas = false;
  run(wait);
  f.throttle = 1;
  run(45);
  const o = bodyOrbitState(centerOfMass(ship), ship.vel, ship.universalTime),
    broken = [...f.failureEvents, ...ship.failureEvents].map(e => e.type),
    probe = bodyOrbitState(centerOfMass(f), f.vel, f.universalTime);
  return {broken, stays: o.periapsis > 105000 && o.apoapsis < 700000, down: probe.periapsis < 0};
}
const HANDS = [
  ...[0, 3, 8].map(after => ({sas: 'retrograde', after})),
  {sas: 'hold', after: 0},
  {sas: null, after: 0}
].flatMap(hand => [0, 5, 20, 60].map(wait => ({...hand, wait})));
test('The practice by hand: let go and braked at any time, the probe never meets its ship, which stays in orbit', () => {
  for (const hand of HANDS) {
    const f = new Flight(preset('oboro-probe'), 'oboro-orbit', 1000);
    try {
      for (let i = 0; i < 60; i++) f.step(1 / 60, {});
      assert.deepEqual(byHand(f, hand), {broken: [], stays: true, down: true}, JSON.stringify(hand));
    } finally {
      f.dispose();
    }
  }
});
/** Vesper’s ship in its orbit, its launcher gone, its nose wherever the last burn left it. */
function arrived() {
  const f = new Flight(preset('oboro-expedition'), 'oboro-orbit', 1000);
  while (!f.parts.every(p => p.type !== 'decoupler')) f.stageNext();
  f.detached.splice(0).forEach(v => v.dispose());
  return f;
}
test('Vesper at Oboro by hand as the hint says, SAS retrograde first: nothing meets, the ship stays', () => {
  for (const hand of HANDS.filter(h => h.after === 3)) {
    const f = arrived();
    try {
      assert.ok(shipStays(f.parts, f.stage));
      f.sasMode = 'retrograde';
      for (let i = 0; i < 90 * 60; i++) f.step(1 / 60, {});
      assert.deepEqual(byHand(f, hand), {broken: [], stays: true, down: true}, JSON.stringify(hand));
    } finally {
      f.dispose();
    }
  }
});
test('The landing by itself lets Vesper’s probe go before it burns: the ship stays up as the relay', () => {
  const f = arrived();
  try {
    f.step(1 / 60, {});
    const landing = new CapsuleLanding();
    landing.start(f, {target: null, touchdown: 0.7});
    const r = flyLanding(f, landing, {most: 20000});
    assert.equal(r.state, 'complete', r.message);
    assert.ok(r.landed && !r.broken);
    const ship = f.detached.find(v => v.parts.some(p => p.type === 'dishLarge')),
      o = bodyOrbitState(centerOfMass(ship), ship.vel, ship.universalTime);
    assert.ok(o.bodyId === 'oboro' && o.periapsis > 105000 && !ship.failureEvents.length && canControl(ship));
  } finally {
    f.dispose();
  }
});
test('Struck by what it let go in space, a craft is not told of the wind', () => {
  const advice = inSpace =>
    flightOutcome({
      ...{crashed: true, settled: null, flew: true, reached: new Set(), maxAltitude: 110000, time: 60},
      ...{chute: true, chuteUsed: false, failure: {type: 'heatShieldSmall', cause: 'impact', speed: 14}},
      struck: {name: 'Vesper Probe / 分離 1', speed: 14, parked: false, own: true, inSpace}
    }).wishes[0].how;
  assert.match(advice(true), /離れる向き/);
  assert.doesNotMatch(advice(true), /速度/);
  assert.match(advice(false), /速度を落として/);
});
test('Over Oboro the goal names the press that lets the probe go, while there is a ship to let it go from', () => {
  const ship = preset('oboro-probe'),
    goal = (parts, stage, touch = false, more = {}) =>
      flightGoal({
        ...{rocket: true, started: true, reached: new Set(), touch, periapsis: 0, apoapsis: 0},
        ...{
          about: OBORO,
          moon: 'orbit',
          chute: 'stowed',
          shipStays: shipStays(parts, stage),
          facesBack: true,
          ...more
        }
      }).text;
  assert.match(goal(ship, -1), /オボロを回っています！ Spaceで探査機を放し/);
  assert.match(goal(ship, -1, true), /次段で探査機を放し/);
  assert.match(goal(ship, -1, false, {facesBack: false}), /まずSASを「逆行」に/);
  for (const moon of ['orbit', 'falling']) {
    assert.match(
      goal(ship.slice(0, 1), 0, false, {moon, chute: 'none', chuteLost: true}),
      /^パラシュートを失いました/
    );
    assert.match(goal(ship.slice(0, 1), 0, false, {moon, chute: 'none'}), /^パラシュートがないので/);
  }
  const f = new Flight(ship, 'oboro-orbit', 1000);
  try {
    f.stageNext();
    assert.doesNotMatch(goal(f.parts, f.stage), /Space/, 'let go already');
  } finally {
    f.dispose();
  }
  // A capsule that only drops its service stage leaves no ship behind.
  for (const kind of ['crew-return', 'moon-lander', 'lunar-return'])
    for (let stage = -1; stage < 5; stage++) assert.equal(shipStays(preset(kind), stage), false, kind);
});
