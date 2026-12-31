// Propellers that electricity turns: their thrust by momentum theory in the air of three worlds, how they live on what there is
// without going on and off, what they leave in the craft as heat, and that the sample flies.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import '../dist/examples.js';
import {AZUKI, MOON, OBORO, PRIMARY, WORLDS} from '../dist/bodies.js';
import {createBodyAerodynamics} from '../dist/body-drag.js';
import {PARTS, part, preset, spec} from '../dist/catalog.js';
import {advanceCoastFleet} from '../dist/coast-flight.js';
import {usesAxialControls} from '../dist/command-frame.js';
import {CraftBuilder, body, panel, round} from '../dist/craft-builder.js';
import {weightOf} from '../dist/craft-figures.js';
import {Flight} from '../dist/core.js';
import {cruisePropulsion, slowestCruise} from '../dist/cruise-pilot.js';
import {
  airAbout,
  motorDemand,
  motorsHeld,
  motorSupply,
  motorThrust,
  RESERVE
} from '../dist/electric-motor.js';
import {staysUp} from '../dist/electric-range.js';
import {flightAlerts} from '../dist/flight-prompt.js';
import {engineState} from '../dist/part-actions.js';
import {bodyAir} from '../dist/planet.js';
import {powerReport} from '../dist/power-report.js';
import {powerTotals} from '../dist/power.js';
import {createFuel, engineBurn, fuelNetworks, unfedEngines} from '../dist/resources.js';
import {engineKind} from '../dist/sound-ear.js';
import {surfaceRelativeVelocity} from '../dist/surface-frame.js';
import {TakeoffPrototype} from '../dist/takeoff-prototype.js';
import {plainGround} from '../dist/terrain.js';

const TYPES = ['airscrewElectric', 'airscrewElectricLarge'],
  sea = airspeed => ({density: 1.225, airspeed, soundSpeed: 340.3}),
  there = (world, height, airspeed = 0) => {
    const a = bodyAir(world, height);
    return airAbout(a.oxygen, a.pressure, airspeed, a.soundSpeed);
  };

test('thrust, power and disc agree with momentum theory at every speed, and the catalogue with that', () => {
  for (const type of TYPES) {
    const d = PARTS[type],
      area = (Math.PI * d.disc ** 2) / 4;
    assert.ok(Math.abs(motorThrust({type}, 1, sea(0)).thrust / d.thrust - 1) < 0.01, type);
    for (const v of [0, 10, 40, 90])
      for (const throttle of [0.2, 1]) {
        const {thrust, draw} = motorThrust({type}, throttle, sea(v)),
          w = -v / 2 + Math.sqrt((v * v) / 4 + thrust / (2 * 1.225 * area));
        assert.ok(
          Math.abs((thrust * (v + w)) / (draw * 850) - 0.702) < 1e-3,
          `${type} ${v} m/s ${throttle}: ${thrust} N for ${draw} EC/s`
        );
        assert.ok(draw <= d.motor + 1e-6);
      }
    // The throttle is a share of the thrust.
    const full = motorThrust({type}, 1, sea(30)).thrust;
    assert.ok(Math.abs(motorThrust({type}, 0.5, sea(30)).thrust - full / 2) < 1e-6);
  }
  const [small, large] = TYPES.map(type => motorThrust({type}, 1, sea(0)).thrust);
  assert.ok(Math.abs(large / small - Math.cbrt(4)) < 0.01, 'four times the disc');
});
test('it finds the air of every world, and none in space', () => {
  for (const world of WORLDS) {
    const a = bodyAir(world, 6000);
    assert.ok(Math.abs(there(world, 6000).density - a.density) < 1e-6 + 1e-6 * a.density, world.id);
  }
  assert.ok(motorThrust({type: TYPES[1]}, 1, there(AZUKI, plainGround(AZUKI))).thrust > 1000);
  assert.ok(motorThrust({type: TYPES[0]}, 1, there(OBORO, 10000)).thrust > 3000);
  assert.deepEqual(motorThrust({type: TYPES[0]}, 1, there(MOON, 0)), {thrust: 0, draw: 0});
  // Where the air is very thin the blades carry no more, and the motor draws less.
  assert.ok(motorThrust({type: TYPES[0]}, 1, there(AZUKI, 8000)).draw < 0.3 * PARTS[TYPES[0]].motor);
});
test('it burns nothing, lacks no tank and is called by its own name', () => {
  const parts = [part('battery', [0, 0, 0]), part(TYPES[0], [0, 1, 0])];
  parts[1].parent = parts[0].id;
  const fuel = createFuel(parts),
    thrust = engineBurn(fuelNetworks(parts), fuel, new Set([parts[1].id]), 1, 1.225, 1);
  assert.ok(thrust.get(parts[1].id) > 2900);
  assert.equal(fuel.size, 0);
  assert.deepEqual(unfedEngines(parts), []);
  assert.equal(engineKind({type: TYPES[0]}), 'electric');
  assert.equal(PARTS[TYPES[0]].hidden, undefined);
  for (const type of TYPES) assert.doesNotMatch(PARTS[type].desc, /粒|つぶ|コンペイトウ|光子/);
});
const airborne = (parts, throttle = 1) => {
  const f = new Flight(parts, 'runway', 161700);
  f.throttle = throttle;
  f.stageNext();
  return f;
};
const stored = f => powerTotals(f.parts, f.charge).stored;
test('as the charge goes it comes down to what there is little by little, and leaves a tenth', () => {
  assert.equal(motorSupply(50, 0, 100, 1000), 50);
  assert.equal(motorSupply(50, 0, 1100, 1000), 100);
  assert.equal(motorSupply(0, 3, 0, 1000), 0);
  const f = airborne(preset('electric-plane'));
  try {
    f.brake = true;
    const {capacity} = powerTotals(f.parts, f.charge);
    let before = Infinity,
      jump = 0,
      held = false;
    for (let i = 0; i < 200 * 60; i++) {
      f.step(1 / 60);
      const draw = motorDemand(f.engineThrust);
      if (i > 2) jump = Math.max(jump, Math.abs(draw - before));
      before = draw;
      held ||= motorsHeld(f.engineThrust);
    }
    assert.ok(held);
    assert.ok(jump < 0.5, `${jump} EC/s from one step to the next`);
    assert.ok(Math.abs(stored(f) / capacity - RESERVE) < 0.01, `${stored(f)} of ${capacity} EC`);
    assert.ok(before < 0.2);
    assert.equal(engineState(f, f.parts.find(p => spec(p).motor).id).status, '電気が足りない');
    assert.match(cruisePropulsion(f), /電気/);
  } finally {
    f.dispose();
  }
});
test('the electricity it takes is that of the books, and only its loss warms the craft', () => {
  const f = airborne(preset('electric-plane'));
  try {
    const at = stored(f),
      warm = f.loopTemperature;
    for (let i = 0; i < 10 * 60; i++) f.step(1 / 60);
    assert.ok(Math.abs(at - stored(f) - 1000) < 5, `${at - stored(f)} EC in 10 s`);
    const report = powerReport(f),
      uses = report.uses.reduce((sum, l) => sum + l.rate, 0);
    assert.ok(Math.abs(uses - f.telemetry.power.consumption) < 0.5);
    assert.ok(f.loopTemperature - warm < 1, `${f.loopTemperature - warm} K`);
    assert.ok(f.heat.electrical > 8000 && f.heat.electrical < 9500, `${f.heat.electrical} W`);
  } finally {
    f.dispose();
  }
});
test('on the rails nothing is drawn for it', () => {
  const f = new Flight([part('capsule', [0, 0, 0]), part(TYPES[0], [0, 1.2, 0])], 'orbit');
  try {
    f.parts[1].parent = f.parts[0].id;
    f.stageNext();
    f.throttle = 0;
    const at = stored(f);
    f.step(1 / 60);
    advanceCoastFleet(f, 600, {maxSteps: 2000});
    assert.ok(Math.abs(stored(f) - at) < 0.5);
  } finally {
    f.dispose();
  }
});
/** A probe lying in a body with wings: what flies on worlds without oxygen. */
function winged(core, rocket = false) {
  const c = new CraftBuilder('sph'),
    nose = c.root(body(1, round(0.625), round(1.25)), [0, 1.3, 1]),
    lead = c.join(nose, core),
    tail = c.join(lead, body(3, round(1.25), round(0.625)));
  c.hang(nose, 0, TYPES[0], 1);
  if (rocket) c.join(tail, 'engineVacSmall');
  c.mount(tail, panel({span: 4, root: 1.4, tip: 1, lead: 2}), [0.5, 1.7, 0], [1, 0, 0], {copies: 'mirror'});
  return c.done();
}
test('an electric aircraft flies level whatever commands it, right side up, a rocket for the start or not', () => {
  for (const core of ['probe', 'probeDeep'])
    for (const rocket of [false, true]) {
      const parts = winged(core, rocket),
        f = new Flight(parts, 'runway');
      try {
        assert.equal(usesAxialControls(parts, PARTS), false, core);
        const up = new T.Vector3(0, 1, 0).applyQuaternion(f.instrumentRotation),
          ahead = new T.Vector3(0, 0, 1).applyQuaternion(f.instrumentRotation);
        assert.ok(up.y > 0.999 && ahead.z > 0.999, `${core}: ${up.toArray()} ${ahead.toArray()}`);
      } finally {
        f.dispose();
      }
    }
  assert.equal(usesAxialControls(preset('crew-ship'), PARTS), true);
});
test('the hall says how long the sample stays up; a generator that its heat allows keeps it up for good', () => {
  const read = (parts, world) => {
      const aero = createBodyAerodynamics(parts, true);
      try {
        return staysUp(parts, weightOf(parts), aero, world);
      } finally {
        aero.dispose();
      }
    },
    parts = preset('electric-plane'),
    {speed, draw, made, seconds} = read(parts);
  assert.ok(speed > 20 && speed < 32 && draw > 15 && draw < 30, `${speed} m/s, ${draw} EC/s`);
  assert.equal(made, 0);
  assert.ok(seconds > 180 && seconds < 320, `${seconds} s`);
  assert.equal(read(parts, MOON), null);
  assert.equal(read(preset('sport-jet')), null);
});
test('the sample takes off by itself, flies until its charge is down and comes to rest whole', () => {
  const f = airborne(preset('electric-plane')),
    speed = () => surfaceRelativeVelocity(f.pos, f.vel, f.universalTime).length(),
    climb = new TakeoffPrototype(f, {
      ...{speed: 30, altitude: 300, rotation: 8, integral: true, handoff: 'attitude'}
    });
  try {
    const parts = f.parts.length;
    let high = 0;
    for (let i = 0; i < 260 * 60 && !f.crashed; i++) {
      f.step(1 / 60, climb.update(f, 1 / 60));
      high = Math.max(high, f.orbit.altitude);
    }
    assert.equal(f.crashed, false);
    assert.equal(f.parts.length, parts);
    assert.ok(high > 80, `${high} m`);
    assert.ok(speed() < 8, `${speed()} m/s at the end`);
  } finally {
    f.dispose();
  }
});
test('the slow may be flown by the cruise pilot, and a starved propeller is told of once', () => {
  const f = airborne(preset('electric-plane'));
  try {
    f.step(1 / 60);
    assert.ok(slowestCruise(f) < 32);
  } finally {
    f.dispose();
  }
  const quiet = {started: true, landed: false, crashed: false, thrust: true, fuelRatio: 1, heat: 'ok'},
    said = more => flightAlerts({...quiet, stalled: false, ...more}).map(a => a.text);
  assert.equal(said({starved: true}).length, 1);
  assert.equal(said({starved: true, heldBack: true}).length, 1);
  assert.match(said({starved: true, heldBack: true})[0], /発電機の熱/);
  assert.equal(PRIMARY.id, 'planet');
});
