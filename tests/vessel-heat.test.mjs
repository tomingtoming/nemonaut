import test from 'node:test';
import assert from 'node:assert/strict';
import {PARTS, part, preset} from '../dist/catalog.js';
import {Flight} from '../dist/core.js';
import {THERMAL} from '../dist/thermal.js';
import {saveFlight, loadFlight} from '../dist/flight-save.js';
import {
  VESSEL_HEAT,
  vesselHeatCapacity,
  hullRadiation,
  radiatorRadiation,
  engineWasteHeat,
  vesselHeatStep,
  overheatVictim,
  mergedHeat
} from '../dist/vessel-heat.js';

const quiet = {thrust: new Map(), consumption: 0, eclipse: true, density: 0, airTemperature: 3};
/** Runs the loop for `hours` in one-minute steps and returns the last reading. */
function settle(parts, input, hours, from = VESSEL_HEAT.initial) {
  let reading = {temperature: from};
  for (let i = 0; i < hours * 60; i++) reading = vesselHeatStep(parts, reading.temperature, 60, input);
  return reading;
}
const equilibrium = (parts, source) =>
  (source / (THERMAL.sigma * (hullRadiation(parts).emitting + radiatorRadiation(parts))) + 3 ** 4) ** 0.25;

test('the numbers are the real ones: 0.05% of jet power, 1361 W/m², and panels 25% efficient at 850 W per EC/s', () => {
  assert.equal(VESSEL_HEAT.wasteHeatFraction, 0.0005);
  assert.equal(VESSEL_HEAT.solarConstant, 1361);
  for (const type of ['solar', 'solarLarge', 'solarArray']) {
    const d = PARTS[type],
      area = d.size[0] * d.size[1];
    assert.ok(Math.abs((d.solarPower * VESSEL_HEAT.ecWatt) / (area * 1361) - 0.25) < 0.005, type);
  }
  // Jet power of the legacy 45 kN engine at Isp 300: 66 MW; 0.05% of it is 33 kW.
  const engine = part('engine');
  const heat = engineWasteHeat([engine], new Map([[engine.id, 45000]]));
  assert.ok(Math.abs(heat - 0.0005 * 0.5 * 45000 * 300 * 9.80665) < 1e-6);
  assert.ok(Math.abs(heat - 33097) < 1);
  // A jet's heat leaves with the airflow.
  const jet = part('jet');
  assert.equal(engineWasteHeat([jet], new Map([[jet.id, 18000]])), 0);
});

test('the loop settles at the radiative equilibrium of its sources, and cools toward 3 K in the dark', () => {
  const parts = preset('launcher'),
    hull = hullRadiation(parts),
    sun = (0.3 * 1361 * hull.area) / 4,
    lit = settle(parts, {...quiet, eclipse: false}, 200);
  assert.ok(Math.abs(lit.sunlight - sun) < 1e-6);
  assert.ok(Math.abs(lit.temperature - equilibrium(parts, sun)) < 0.5, 'sunlit: ' + lit.temperature);
  assert.ok(Math.abs(lit.hull - sun) / sun < 0.01, 'what comes in goes out');
  assert.ok(lit.temperature > 200 && lit.temperature < 230, 'a painted craft in the sun runs cold');
  const dark = settle(parts, quiet, 24);
  assert.ok(dark.temperature < VESSEL_HEAT.initial && dark.temperature > 3);
  // In air the loop follows the air.
  const air = settle(parts, {...quiet, density: 1.225, airTemperature: 288}, 5, 320);
  assert.ok(Math.abs(air.temperature - 288) < 1);
  // Splitting keeps the temperature; joining takes the capacity-weighted mean.
  const a = {parts: [part('tank')], loopTemperature: 300},
    b = {parts: [part('tank'), part('tank')], loopTemperature: 360};
  assert.ok(Math.abs(mergedHeat([a, b]) - 340) < 1e-9);
  assert.ok(vesselHeatCapacity(b.parts) === 2 * vesselHeatCapacity(a.parts));
});

test('reference flights of the presets stay far from the warning without radiators', () => {
  // The whole propellant of every stage burnt at full thrust, back to back, with the sun on the hull:
  // more heat than any real ascent puts in. Numbers for the report are in the assertion messages.
  for (const name of ['launcher', 'orbital-tug', 'asparagus', 'lander']) {
    const parts = preset(name),
      capacity = vesselHeatCapacity(parts);
    let energy = 0;
    for (const p of parts) {
      const d = PARTS[p.type];
      if (d.fuel && !d.solidMotor)
        energy += VESSEL_HEAT.wasteHeatFraction * 0.5 * d.fuel * (300 * 9.80665) ** 2;
    }
    // ½ · m · ve² is the jet energy of the propellant; no loss to space counted.
    const rise = energy / capacity;
    assert.ok(rise < 25, `${name}: +${rise.toFixed(1)} K for all propellant`);
    assert.ok(VESSEL_HEAT.initial + rise < VESSEL_HEAT.warning - 30, name);
  }
  // Flown: the launcher's first two minutes at full throttle.
  const f = new Flight(preset('launcher'), 'land');
  try {
    f.stageNext();
    f.throttle = 1;
    let peak = 0;
    for (let i = 0; i < 120 * 60; i++) {
      f.step(1 / 60);
      peak = Math.max(peak, f.loopTemperature);
    }
    assert.ok(peak < 300 && peak > 280, 'launcher peak ' + peak.toFixed(1) + ' K');
    assert.equal(f.heat.state, 'ok');
    assert.ok(f.heat.engines >= 0);
  } finally {
    f.dispose();
  }
});

test('a small hull that keeps its reaction wheels saturated overheats; a radiator holds it', () => {
  // The only large consumer there is: a capsule's 7 kN·m wheels draw 7 EC/s per unit of command, 12.1 EC/s
  // (10.3 kW) with all three axes held hard over. On a 1.25 m capsule that is over the limit.
  const capsule = [part('capsule')],
    draw = (7000 / 1000) * Math.sqrt(3),
    input = {...quiet, eclipse: false, consumption: draw},
    bare = settle(capsule, input, 72),
    radiator = part('radiator'),
    cooled = settle([...capsule, radiator], input, 72);
  assert.ok(Math.abs(bare.electrical - draw * 850) < 1e-6);
  assert.ok(bare.temperature > VESSEL_HEAT.limit, 'bare: ' + bare.temperature.toFixed(0) + ' K');
  assert.equal(bare.state, 'over');
  assert.ok(
    cooled.temperature < VESSEL_HEAT.limit,
    'with a radiator: ' + cooled.temperature.toFixed(0) + ' K'
  );
  assert.ok(cooled.radiators > 1000 && cooled.radiators < cooled.electrical);
  // The radiator's share is its emitting area's share.
  const share =
    radiatorRadiation([radiator]) / (hullRadiation(capsule).emitting + radiatorRadiation([radiator]));
  assert.ok(Math.abs(cooled.radiators / (cooled.radiators + cooled.hull) - share) < 1e-9);
  // One axis held over (7 EC/s) only reaches the warning; ordinary attitude hold is nowhere near.
  const oneAxis = settle(capsule, {...input, consumption: 7}, 72);
  assert.equal(oneAxis.state, 'warning', oneAxis.temperature.toFixed(0) + ' K');
  const idle = settle(capsule, {...input, consumption: 0.2}, 72);
  assert.equal(idle.state, 'ok');
  // A failed radiator rejects nothing.
  const lost = settle([...capsule, radiator], {...input, failed: id => id === radiator.id}, 72);
  assert.ok(Math.abs(lost.temperature - bare.temperature) < 0.5);
  assert.equal(lost.radiators, 0);
});

test('over the limit the equipment fails in order: command parts, then batteries, one per 10 K', () => {
  const pod = part('capsule'),
    probe = part('probe'),
    battery = part('battery'),
    tank = part('tank'),
    parts = [tank, battery, probe, pod],
    failed = new Set(),
    is = id => failed.has(id);
  assert.equal(overheatVictim(parts, 399, is), null);
  assert.equal(overheatVictim(parts, 401, is), probe.id);
  failed.add(probe.id);
  assert.equal(overheatVictim(parts, 401, is), null, 'the next one needs 10 K more');
  assert.equal(overheatVictim(parts, 411, is), pod.id);
  failed.add(pod.id);
  assert.equal(overheatVictim(parts, 421, is), battery.id);
  failed.add(battery.id);
  assert.equal(overheatVictim(parts, 900, is), null, 'tanks and structure do not cook');
});

test('a flight over the limit loses its command part through the thermal failure path, and saves carry the loop', () => {
  const f = new Flight(preset('orbital-tug'), 'orbit');
  let restored;
  try {
    f.step(1 / 60);
    assert.ok(Math.abs(f.loopTemperature - VESSEL_HEAT.initial) < 0.1);
    f.loopTemperature = 372.5;
    restored = loadFlight(saveFlight(f));
    assert.equal(restored.loopTemperature, 372.5);
    restored.step(1 / 60);
    assert.equal(restored.heat.state, 'warning');
    assert.equal(restored.crashed, false);
    f.loopTemperature = 405;
    f.step(1 / 60);
    const command = f.parts.find(p => PARTS[p.type].control);
    assert.ok(!command || f.thermal.get(command.id).failed, 'the command part failed');
    assert.ok(f.failureEvents.some(e => e.cause === 'thermal'));
  } finally {
    f.dispose();
    restored?.dispose();
  }
  // A save from before the loop existed starts at 290 K.
  const old = new Flight(preset('orbital-tug'), 'orbit');
  try {
    const saved = saveFlight(old);
    delete saved.loopTemperature;
    const loaded = loadFlight(saved);
    assert.equal(loaded.loopTemperature, VESSEL_HEAT.initial);
    loaded.dispose();
  } finally {
    old.dispose();
  }
});

test('a radiator is stripped by re-entry heating and its term goes with it', () => {
  assert.equal(PARTS.radiator.maxTemperature, 600);
  // A bare tank: on the orbital tug the panel now peaks at 592 K, since the tug's Mach-dependent drag
  // slows it higher up (tests/golden/README.md, radiator-lost-in-entry).
  const root = part('tank'),
    radiator = part('radiator', [1.2, 0, 0], [0, 0, 0], root.id, 0),
    f = new Flight([root, radiator], 'entry');
  try {
    f.step(1 / 60);
    assert.ok(f.heat.radiators > 0, 'working at the start');
    let gone = null;
    for (let i = 0; i < 400 * 60 && gone === null && !f.crashed; i++) {
      f.step(1 / 60);
      const state = f.thermal.get(radiator.id);
      if (!state || state.failed) gone = i / 60;
    }
    assert.ok(gone !== null, 'the radiator failed during the entry');
    f.step(1 / 60);
    assert.equal(f.heat.radiators, 0);
  } finally {
    f.dispose();
  }
});
