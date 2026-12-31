// The generator that lives on glowing grains: it follows the demand, holds itself back before its heat harms the craft, is
// the same in slow and fast time and in a craft left alone, and goes off when it is burnt.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import '../dist/examples.js';
import {OBORO, PRIMARY} from '../dist/bodies.js';
import {PARTS, part, preset} from '../dist/catalog.js';
import {sunward} from '../dist/celestial.js';
import {advanceCoastFleet} from '../dist/coast-flight.js';
import {Flight} from '../dist/core.js';
import {recordFailure, takeBurntGrains} from '../dist/failure-events.js';
import {flightAlerts} from '../dist/flight-prompt.js';
import {blastsOf, stepGrainBlasts} from '../dist/grain-blast.js';
import {generate, generatorOf, HELD, HOLD, lastingPower, WASTE} from '../dist/grain-power.js';
import {carriesLight, HIDDEN_PARTS} from '../dist/kompeito.js';
import {fitLightParts, glowOf, updateLightParts} from '../dist/light-parts.js';
import {bodyAir} from '../dist/planet.js';
import {powerTotals} from '../dist/power.js';
import {drainText, powerReport} from '../dist/power-report.js';
import {steadyMix} from '../dist/sound-mix.js';
import {VESSEL_HEAT, vesselHeatCapacity, vesselHeatStep} from '../dist/vessel-heat.js';
import {advanceWorldPhysics} from '../dist/world-physics.js';

const RATED = PARTS.kompeitoGenerator.generator,
  VOID = {density: 0, temperature: 3},
  whole = () => false;
/** A pod or a small probe on a generator, and as many batteries and radiators as asked for. */
function craft(control = 'capsule', batteries = 0, radiators = 0) {
  const parts = [part(control, [0, 0, 0])],
    at = -(PARTS[control].size[1] + PARTS.kompeitoGenerator.size[1]) / 2,
    made = part('kompeitoGenerator', [0, at, 0], [0, 0, 0], parts[0].id);
  parts.push(made);
  for (let i = 0; i < batteries; i++) parts.push(part('battery', [0.7, at, 0.2 * i], [0, 0, 0], made.id));
  for (let i = 0; i < radiators; i++) parts.push(part('radiatorLarge', [0, at, 2 + i], [0, 0, 0], made.id));
  return parts;
}
/** On a circle over home, in the dark of its shadow or in the sun; its batteries at `share`. */
function flying(parts, dark = true, share = 0) {
  const f = new Flight(parts, 'orbit', 1000),
    sun = sunward(f.pos, 1000),
    r = PRIMARY.radius + 200000,
    out = sun.clone().multiplyScalar(dark ? -1 : 1),
    along = new T.Vector3(0, 1, 0).cross(out).normalize();
  f.universalTime = 1000;
  f.pos.copy(out.multiplyScalar(r)).add(new T.Vector3(0, -PRIMARY.radius, 0));
  f.vel.copy(along).multiplyScalar(Math.sqrt(PRIMARY.mu / r));
  f.omega.set(0, 0, 0);
  f.sasMode = 'off';
  f.sas = false;
  for (const p of parts) if (PARTS[p.type]?.battery) f.charge.set(p.id, PARTS[p.type].battery * share);
  return f;
}
const step = (f, seconds, dt = 1 / 60) => {
  for (let i = 0; i < Math.round(seconds / dt); i++)
    advanceWorldPhysics([f], f.universalTime, dt, f.vesselId);
};
const stored = f => powerTotals(f.parts, f.charge).stored;

test('it makes what is drawn and what the batteries take, in the dark, and nothing more', () => {
  const f = flying(craft('capsule'));
  try {
    const {capacity} = powerTotals(f.parts, f.charge);
    step(f, 2);
    assert.ok(Math.abs(stored(f) - 2 * RATED) < 1.5, `${stored(f)} EC after 2 s`);
    assert.equal(f.telemetry.power.eclipse, true);
    assert.ok(Math.abs(f.telemetry.power.generation - RATED) < 1e-6);
    assert.ok(Math.abs(f.telemetry.power.stored - stored(f)) < 1e-9);
    for (const p of f.parts) if (PARTS[p.type].battery) f.charge.set(p.id, PARTS[p.type].battery);
    f.loopTemperature = 290;
    step(f, 5);
    assert.ok(Math.abs(stored(f) - capacity) < 1e-6);
    assert.ok(generatorOf(f).rate < 1e-6, 'an idle one makes nothing');
    assert.ok(f.loopTemperature < 290, 'and stays cool');
  } finally {
    f.dispose();
  }
});
test('a turn on the wheels is paid by it within the step', () => {
  const f = flying(craft('capsule'), true, 1);
  try {
    for (let i = 0; i < 120; i++) advanceWorldPhysics([f], f.universalTime, 1 / 60, f.vesselId, {pitch: 1});
    const {consumption, generation, ratio} = f.telemetry.power;
    assert.ok(consumption > 6 && consumption < 13, `${consumption} EC/s`);
    assert.ok(Math.abs(generation - consumption) < 1e-6);
    assert.equal(ratio, 1);
  } finally {
    f.dispose();
  }
});
test('its heat never brings a craft to the warning, however long it is asked for all it has', () => {
  for (const [parts, sources] of [
    [craft('probe'), 0],
    [craft('capsule'), 3000],
    [craft('capsule', 0, 4), 3000]
  ])
    for (const dt of [1 / 60, 1, 30, 300, 3600]) {
      let at = 290,
        most = 0,
        last = null;
      const inert = {thrust: new Map(), consumption: sources / VESSEL_HEAT.ecWatt, eclipse: true};
      for (let t = 0; t < (dt < 1 ? 600 : 40000); t += dt) {
        // (All that it makes goes into batteries that are emptied each time.)
        const charge = new Map(parts.filter(p => PARTS[p.type].battery).map(p => [p.id, -1e9]));
        last = generate({parts, charge}, dt, at, sources, VOID, whole);
        at = vesselHeatStep(parts, at, dt, {
          ...inert,
          ...{density: 0, airTemperature: 3, waste: last.waste}
        }).temperature;
        most = Math.max(most, at);
      }
      assert.ok(most < HOLD + 0.5, `${dt} s: ${most} K`);
      if (dt >= 1 && last.hot) {
        assert.ok(at > HOLD - 1, `${dt} s: it uses what there is, ${at} K`);
        // For good it gives what the hull and the radiators carry off, whatever the step.
        const again = vesselHeatStep(parts, HOLD, 1e-3, {...inert, ...{density: 0, airTemperature: 3}}),
          off = again.hull + again.radiators - sources;
        assert.ok(Math.abs(last.rate * WASTE - off) < 0.02 * off, `${dt} s: ${last.rate} EC/s`);
      }
    }
});
test('the hall knows what it gives for good, and radiators raise it to all it has', () => {
  const [bare, some, many] = [0, 1, 9].map(n => lastingPower(craft('capsule', 0, n)));
  assert.ok(bare.rate > 1 && bare.rate < 15, `${bare.rate} EC/s`);
  assert.ok(some.rate > bare.rate + 5 && some.rate < RATED, `${some.rate} EC/s`);
  assert.equal(many.rate, RATED);
  assert.equal(lastingPower(preset('orbiter')), null);
});
test('the same in slow and in fast time: batteries and heat', () => {
  const make = () => flying(craft('capsule', 8), true, 0.1),
    [slow, fast] = [make(), make()];
  try {
    step(slow, 40);
    const done = advanceCoastFleet(fast, 40);
    assert.ok(Math.abs(done.advanced - 40) < 1e-6, done.reason);
    assert.ok(Math.abs(stored(slow) - stored(fast)) < 0.02 * stored(slow), `${stored(slow)} ${stored(fast)}`);
    assert.ok(
      Math.abs(slow.loopTemperature - fast.loopTemperature) < 1,
      `${slow.loopTemperature} ${fast.loopTemperature}`
    );
    assert.ok(Math.abs(slow.heat.electrical - fast.heat.electrical) < 0.05 * (1 + slow.heat.electrical));
  } finally {
    slow.dispose();
    fast.dispose();
  }
});
test('a craft without panels that is left alone comes back with full batteries', () => {
  const [f, other] = [flying(craft('capsule'), false), flying(craft('probe', 2))];
  try {
    other.pos.add(new T.Vector3(0, 0, 50000));
    f.detached = [other];
    advanceCoastFleet(f, 600, {maxSteps: 2000, stride: 1000});
    const {capacity} = powerTotals(other.parts, other.charge);
    assert.ok(stored(other) > 0.99 * capacity, `${stored(other)} of ${capacity} EC`);
    assert.ok(other.loopTemperature < HOLD + 0.5);
    assert.ok(generatorOf(other));
  } finally {
    f.detached = [];
    f.dispose();
    other.dispose();
  }
});
test('under the clouds of Oboro it feeds a probe in its insulated body down to the ground, a pod as long as that lives', () => {
  const most = (control, height) => {
    const parts = craft(control),
      air = bodyAir(OBORO, height),
      charge = new Map();
    return generate({parts, charge}, 1, Math.max(300, air.temperature), 0, air, whole).most;
  };
  for (const height of [0, 20000, 40000]) assert.equal(most('probeDeep', height), RATED);
  assert.equal(most('capsule', 40000), RATED);
  assert.equal(most('capsule', 0), 0);
});
test('burnt open it goes off with its five milligrams; knocked off it does not', () => {
  const f = flying(craft('capsule')),
    made = f.parts[1];
  try {
    assert.equal(f.fuel.has(made.id) && f.fuel.get(made.id) > 0, false, 'it is no tank');
    recordFailure(f, made, 'impact');
    assert.deepEqual(takeBurntGrains(f), []);
    f.failureEvents = [];
    recordFailure(f, made, 'thermal');
    assert.deepEqual(
      takeBurntGrains(f).map(b => b.grains),
      [HELD]
    );
  } finally {
    f.dispose();
  }
});
test('its five milligrams take the craft that carried them, and in space none that is a few kilometres off', () => {
  const [f, near] = [flying(craft('capsule')), flying(craft('probe'))];
  try {
    near.pos.add(new T.Vector3(0, 0, 3000));
    recordFailure(f, f.parts[1], 'thermal');
    stepGrainBlasts([f, near], f.vesselId);
    const [blast] = blastsOf(f);
    assert.ok(Math.abs(blast.energy - 4.49e11) < 2e9, `${blast.energy} J`);
    assert.equal(blast.flown, true);
    assert.deepEqual(blast.lost, []);
    assert.equal(near.crashed, false);
  } finally {
    f.dispose();
    near.dispose();
  }
});
test('a craft that only takes its electricity from grains is reckoned as any other', () => {
  assert.ok(HIDDEN_PARTS.has('kompeitoGenerator'));
  assert.equal(carriesLight(craft('capsule')), false);
  assert.equal(carriesLight([part('kompeitoTank', [0, 0, 0])]), true);
});
test('the panel tells what it gives, and one line why it gives less', () => {
  const f = flying(craft('probe', 8), true, 0);
  try {
    f.loopTemperature = HOLD;
    step(f, 0.2);
    const report = powerReport(f),
      [line] = report.sources;
    assert.equal(report.generator, 'hot');
    assert.ok(Math.abs(line.rate - f.telemetry.power.generation) < 1e-6 && line.most === RATED);
    assert.match(drainText(report, line.rate, false), /弱めている/);
  } finally {
    f.dispose();
  }
  const quiet = {started: true, landed: false, crashed: false, thrust: false, fuelRatio: 1, heat: 'ok'};
  assert.equal(flightAlerts({...quiet, stalled: false}).length, 0);
  const [said] = flightAlerts({...quiet, stalled: false, heldBack: true});
  assert.match(said.title, /ラジエーター/);
});
test('its windows glow and it hums with what it gives', () => {
  const o = new T.Group(),
    visual = new T.Group(),
    grains = new T.Group();
  grains.name = 'Grains';
  visual.add(grains);
  fitLightParts(o, visual, 1, true);
  const glow = o.getObjectByName('Glow');
  assert.equal(glow.visible, false);
  for (let t = 0; t < 8; t += 0.05) updateLightParts(o, t, 0, 0, 1);
  assert.ok(glowOf(o) > 0.99 && glow.visible && grains.visible);
  const bright = glow.material.color.r;
  for (let t = 8; t < 16; t += 0.05) updateLightParts(o, t, 0, 0, 0.1);
  assert.ok(glow.material.color.r < 0.5 * bright && glow.visible);
  for (let t = 16; t < 30; t += 0.05) updateLightParts(o, t, 0, 0, 0);
  assert.equal(glow.visible, false);
  const mix = generator =>
    steadyMix({
      ...{engines: [], density: 0, speed: 0, entry: 0, chute: 0, rolling: 0, soft: false, jets: 0},
      ...{sailing: null, under: false, pad: false, eye: 20, warp: 1, generator}
    }).find(s => s.name === 'engine-hull');
  assert.equal(mix(0), undefined);
  assert.ok(mix(1).level > mix(0.2).level && mix(1).rate > mix(0.2).rate);
});
test('what it costs the craft: nothing where it is not', () => {
  const f = new Flight(preset('orbiter'), 'orbit');
  try {
    step(f, 0.1);
    assert.equal(generatorOf(f), null);
    assert.ok(vesselHeatCapacity(f.parts) > 0);
  } finally {
    f.dispose();
  }
});
