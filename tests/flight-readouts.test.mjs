import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {Flight} from '../dist/core.js';
import {preset} from '../dist/catalog.js';
import {bodyOrbitState} from '../dist/celestial.js';
import {formatAltitude, formatFixed, groundTime, orbitReadout, timeToSurface} from '../dist/orbit-readout.js';
import {nodeTiming} from '../dist/node-timing.js';
import {remainingBurnPlan} from '../dist/maneuver-session.js';
import {lunarDepartureNode, lunarDeparturePlan} from '../dist/lunar-departure.js';
import {captureBurnEstimate} from '../dist/lunar-capture.js';
import {maneuverExecutionPlan} from '../dist/maneuver-execution-plan.js';
import {createManeuverNode} from '../dist/maneuver-node.js';
import {centerOfMass} from '../dist/center-of-mass.js';
import {maneuverPreview} from '../dist/maneuver.js';
import {cycleSpeedMode, speedFrameAutomatic, speedMode, toggleSpeedAutomatic} from '../dist/speed-frame.js';
import {burningStageFuel} from '../dist/stage-fuel.js';
import {stageBurnTime} from '../dist/ksp-layout.js';
import {stagePerformance} from '../dist/resources.js';

const R = 600000,
  MU = 3.5316e12,
  at = (height, vertical, horizontal) =>
    bodyOrbitState(new T.Vector3(0, height, 0), new T.Vector3(0, vertical, horizontal), 0);

test('heights read in metres below 10 km and in km with one decimal above, without a negative zero', () => {
  assert.deepEqual(formatAltitude(9876.4), ['9876', 'm']);
  assert.deepEqual(formatAltitude(9999.6), ['10.0', 'km']);
  assert.deepEqual(formatAltitude(126897), ['126.9', 'km']);
  assert.deepEqual(formatAltitude(-598400), ['-598.4', 'km']);
  assert.deepEqual(formatAltitude(-0.2), ['0', 'm']);
  assert.equal(formatFixed(-0.3, 0), '0');
  assert.equal(formatFixed(-0.04, 1), '0.0');
  assert.equal(formatFixed(-3.6, 0), '-4');
});
test('the time to the surface is the time a two-body fall takes', () => {
  const o = at(30000, 200, 900);
  let t = 0;
  const p = new T.Vector3(0, R + 30000, 0),
    v = new T.Vector3(0, 200, 900),
    dt = 0.01;
  while (p.length() > R) {
    v.addScaledVector(p, (-MU / p.length() ** 3) * dt);
    p.addScaledVector(v, dt);
    t += dt;
  }
  assert.ok(Math.abs(timeToSurface(o) - t) < 0.2, `${timeToSurface(o)} against ${t}`);
  assert.equal(timeToSurface(at(100000, 0, 2300)), null, 'an orbit above the surface');
});
test('a falling arc shows its apex as passed and counts to the surface, never to an apoapsis underground', () => {
  const rising = orbitReadout(at(8000, 50, 200), false),
    falling = orbitReadout(at(8000, -50, 200), false),
    ground = orbitReadout(at(5, 0, 174), true);
  assert.match(rising.toApoapsis, /秒/);
  assert.equal(falling.toApoapsis, '通過');
  assert.equal(falling.apoapsis, rising.apoapsis);
  for (const o of [rising, falling]) {
    assert.match(o.periapsis, /^-\d+\.\d km$/, 'the periapsis stays, negative');
    assert.equal(o.toSurface, true);
    assert.match(o.toPeriapsis, /秒/);
  }
  assert.deepEqual([ground.toApoapsis, ground.toPeriapsis, ground.period], ['—', '—', '—']);
  const orbit = orbitReadout(at(100000, 10, 2260), false);
  assert.equal(orbit.toSurface, false);
  assert.match(orbit.period, /分/);
  assert.equal(orbit.inclination, '0.0°');
  const escape = orbitReadout(at(100000, 0, 4000), false);
  assert.deepEqual([escape.apoapsis, escape.toApoapsis, escape.period], ['∞', '—', '—']);
});
test('the plan readout uses the burn time and ignition rule of the automatic burn', () => {
  const f = new Flight(preset('rocket'), 'orbit'),
    preview = maneuverPreview(
      centerOfMass(f),
      f.vel,
      {universalTime: f.universalTime + 600},
      {prograde: 60, normal: 0, radial: 0},
      f.universalTime
    );
  assert.equal(nodeTiming(f), null, 'no plan');
  f.maneuver = createManeuverNode(preview, f.time);
  const unlit = nodeTiming(f);
  assert.equal(unlit.burnTime, null, 'no engine lit');
  assert.ok(Math.abs(unlit.ignitionIn - 600) < 1e-6);
  f.stageNext();
  const lit = nodeTiming(f),
    full = captureBurnEstimate(f, 60).duration,
    plan = maneuverExecutionPlan(f.maneuver, f.universalTime, full, {throttle: 1});
  assert.ok(Math.abs(lit.burnTime - plan.duration) < 1e-6);
  assert.ok(Math.abs(lit.ignitionIn - (plan.startTime - f.universalTime)) < 1e-6);
  f.throttle = 0.1;
  assert.ok(Math.abs(nodeTiming(f).burnTime - full * 10) < 1e-6, 'at the present thrust while burning');
  assert.ok(Math.abs(nodeTiming(f).ignitionIn - lit.ignitionIn) < 1e-6, 'the ignition does not move');
  f.dispose();
});
test('the speed readout follows height, not the frame an autopilot sets, and a click holds a choice', () => {
  const f = new Flight(preset('rocket'), 'land');
  assert.equal(speedMode(f, false, null), 'surface');
  f.navigationAuto = false;
  f.navigationFrame = 'orbit';
  assert.equal(speedMode(f, true, null), 'surface', 'an autopilot flies in the orbital frame on the pad');
  f.navigationAuto = true;
  f.navigationFrame = 'surface';
  assert.equal(cycleSpeedMode(f, false, null), 'orbit');
  assert.deepEqual([f.navigationFrame, speedFrameAutomatic(f, false)], ['orbit', false]);
  assert.equal(cycleSpeedMode(f, false, 5000), 'target');
  assert.equal(speedMode(f, false, null), 'orbit', 'the target is gone');
  toggleSpeedAutomatic(f, false, null);
  assert.equal(speedFrameAutomatic(f, false), true);
  f.dispose();
  const o = new Flight(preset('rocket'), 'orbit');
  o.navigationFrame = 'orbit';
  assert.equal(speedMode(o, false, 9000), 'target', 'a near target');
  assert.equal(speedMode(o, false, 11000), 'target', 'held up to 12 km');
  assert.equal(speedMode(o, false, 13000), 'orbit');
  o.dispose();
});
test('the fuel figure is that of the burning stage, and a burn time is propellant over mass flow', () => {
  const f = new Flight(preset('rocket'), 'land'),
    first = burningStageFuel(f.parts, f.fuel, f.active, f.stage);
  assert.ok(first && first.remaining > 0, 'before ignition: the next stage with engines');
  f.stageNext();
  assert.equal(burningStageFuel(f.parts, f.fuel, f.active, f.stage).stage, first.stage);
  const [p] = stagePerformance(f.parts, f.fuel),
    t = stageBurnTime(p);
  assert.ok(Math.abs((p.thrust * t) / p.fuel - p.dv / Math.log(p.mass / (p.mass - p.fuel))) < 1e-6);
  f.dispose();
});
test('the burn time of a plan to the Moon is one figure, with its slow finish, by hand and by the automatic burn', () => {
  const f = new Flight(preset('lunar-expedition'), 'orbit');
  try {
    f.stageNext();
    f.step(1 / 60, {});
    f.maneuver = lunarDepartureNode(lunarDeparturePlan(f), f);
    const whole = new T.Vector3(...f.maneuver.remaining),
      full = captureBurnEstimate(f, whole.length()).duration;
    for (const share of [1, 0.99, 0.5, 0.02]) {
      f.maneuver.remaining = whole.clone().multiplyScalar(share).toArray();
      const automatic = remainingBurnPlan(f, f.maneuver, {throttle: 1}).duration,
        timing = nodeTiming(f);
      assert.ok(Math.abs(timing.burnTime - automatic) < 0.3, `${share}: ${timing.burnTime} / ${automatic}`);
      assert.equal(timing.slowFinish, timing.burnTime);
      if (share === 1) assert.ok(automatic > full + 3, 'longer than at 100% to the end');
    }
  } finally {
    f.dispose();
  }
});

test('in the air the time to the ground is a least time, and under an open parachute it follows the descent', () => {
  const falling = at(3407, -30.1, 175);
  assert.match(groundTime(falling), /以上$/);
  assert.equal(groundTime(falling, 'reefed'), '1分 53秒以上');
  assert.equal(groundTime(at(1226, -7.7, 175), 'open'), '約2分 39秒');
  assert.doesNotMatch(groundTime(at(8000, 50, 200)), /以上|約/, 'still climbing: the arc as it is');
  assert.doesNotMatch(groundTime(at(90000, -50, 1000)), /以上|約/, 'above the air');
});
