import test from 'node:test';
import assert from 'node:assert/strict';
import {PARTS, preset} from '../dist/catalog.js';
import {Flight, validateCraft} from '../dist/core.js';
import {createFuel, fuelNetworks, engineBurn} from '../dist/resources.js';
test('Booster burn preserves upper-stage fuel and separation preserves surviving tanks', () => {
  const parts = preset('launcher');
  validateCraft({version: 1, parts});
  const f = new Flight(parts, 'land'),
    upper = f.networks.network.get(parts[3].id).tanks.map(p => p.id);
  f.stageNext();
  f.throttle = 1;
  for (let i = 0; i < 1200; i++) f.step(1 / 120);
  for (const id of upper) assert.equal(f.fuel.get(id), 1800);
  assert.ok(f.fuelRatio < 1);
  // Shut down before it is let go: a booster that still pushes runs into the stage above (stage-ram.test.mjs).
  f.throttle = 0;
  for (let i = 0; i < 60; i++) f.step(1 / 120);
  f.stageNext();
  assert.equal(f.parts.length, 4);
  assert.equal(f.active.size, 1);
  for (const id of upper) assert.equal(f.fuel.get(id), 1800);
  for (let i = 0; i < 240; i++) f.step(1 / 120);
  f.throttle = 1;
  for (let i = 0; i < 120; i++) f.step(1 / 120);
  assert.ok(f.fuel.get(upper[0]) < 1800);
  assert.ok(f.lastThrust > 44000);
  f.dispose();
});
test('Engines share finite propellant without order bias or overdraw', () => {
  const p = preset('launcher'),
    fuel = createFuel(p),
    n = fuelNetworks(p),
    g = n.network.get(p[8].id);
  for (const tank of g.tanks) fuel.set(tank.id, 0.01);
  const thrust = engineBurn(n, fuel, new Set(g.engines.map(e => e.id)), 1, 1.225, 1),
    used = [...thrust].reduce(
      (sum, [id, f]) => sum + f / (PARTS[p.find(x => x.id === id).type].isp * 9.81),
      0
    );
  assert.ok(Math.abs(used - 0.03) < 1e-12);
  const values = g.engines.map(e => thrust.get(e.id));
  assert.ok(values.every(v => v === values[0]));
  assert.ok(g.tanks.every(t => fuel.get(t.id) === 0));
});
import {stagePerformance} from '../dist/resources.js';
test('Reference performance excludes dormant engines and discards booster dry mass', () => {
  const plan = stagePerformance(preset('launcher'));
  assert.equal(plan.length, 2);
  assert.equal(plan[0].thrust, 180000);
  assert.equal(plan[1].thrust, 45000);
  assert.equal(plan[1].mass, 4790);
  assert.ok(plan[0].twr > 1.5 && plan[0].twr < 1.6);
  assert.ok(plan[0].dv + plan[1].dv > 5800);
});
test('An engine cannot draw from a tank across a separator, even if both are still attached', () => {
  const p = preset('launcher'),
    f = new Flight(p, 'orbit'),
    g = f.networks.network.get(p[8].id);
  for (const tank of g.tanks) f.fuel.set(tank.id, 0);
  f.stageNext();
  f.throttle = 1;
  f.step(1 / 120);
  assert.equal(f.lastThrust, 0);
  assert.equal(f.fuel.get(p[1].id), 1800);
  assert.equal(f.fuel.get(p[2].id), 1800);
  assert.ok([...f.engineThrust.values()].every(v => v === 0));
  f.dispose();
});

test('Reference performance excludes fuel-starved clusters from thrust and Isp', () => {
  const p = preset('launcher'),
    baseline = stagePerformance(p);
  const root = p.find(x => !x.parent);
  const separator = {
    id: 'isolator',
    type: 'decoupler',
    parent: root.id,
    stage: 9,
    p: [0, 0, 0],
    r: [0, 0, 0]
  };
  const engine = {
    id: 'dry-engine',
    type: 'engine',
    parent: separator.id,
    stage: 0,
    p: [0, 0, 0],
    r: [0, 0, 0]
  };
  const plan = stagePerformance([...p, separator, engine]);
  assert.equal(plan[0].thrust, baseline[0].thrust);
  assert.ok(plan[0].twr < baseline[0].twr, 'dry hardware adds mass, never thrust');
  assert.ok(plan[0].dv < baseline[0].dv, 'dry hardware reduces delta-v');
  const dry = createFuel(p);
  for (const id of dry.keys()) dry.set(id, 0);
  assert.deepEqual(stagePerformance(p, dry), [], 'empty craft has no reference burns');
});

import {stageFuelLevels} from '../dist/stage-fuel.js';

test('Every thrust part burns and gauges fuel as its family did before thrustMedium existed', () => {
  // Solid motors are not part of the frozen families: they burn their own propellant at full throttle
  // (tests/solid-motor.test.mjs). An airscrew at rest is an air-breathing engine like the jets.
  for (const [type, saved] of Object.entries(PARTS).filter(
    // (Nor does a light drive burn what they burn: tests/light-parts.test.mjs.)
    // (An electric propeller burns nothing: tests/electric-motor.test.mjs.)
    ([, d]) => d.thrust > 0 && !d.solidMotor && !d.grains && !d.motor
  )) {
    // Frozen pre-migration families: the expected calculation must not read thrustMedium.
    const air = [
      'jet',
      'jetLarge',
      'transportJet',
      'testAirscrew',
      'jetAfterburner',
      'airscrewSmall',
      'airscrewPod',
      'airscrewLarge'
    ].includes(type);
    const water = ['propeller', 'propellerLarge', 'screwLarge', 'screwShrouded'].includes(type);
    const parts = [
      {id: 'supply', type: 'tank', stage: 0},
      {id: 'motor', type, parent: 'supply', stage: 0}
    ];
    const network = fuelNetworks(parts);
    assert.equal(network.network.get('motor').engines.length, water ? 0 : 1, type);
    assert.equal(stageFuelLevels(parts).size, water ? 0 : 1, type);
    assert.equal(stagePerformance(parts).length, water ? 0 : 1, type);
    for (const density of [0, 0.6125, 1.225]) {
      const fuel = createFuel(parts);
      const before = fuel.get('supply');
      const pressure = (density / 1.225) * 101325;
      const isp =
        saved.ispSeaLevel === undefined
          ? saved.isp
          : saved.isp + ((saved.ispSeaLevel - saved.isp) * pressure) / 101325;
      const expected = water ? 0 : saved.thrust * 0.5 * (air ? density / 1.225 : isp / saved.isp);
      const actual = engineBurn(network, fuel, new Set(['motor']), 0.5, density, 0.01);
      assert.ok(Math.abs((actual.get('motor') || 0) - expected) < 1e-8, `${type} at ${density}`);
      assert.ok(Math.abs(before - fuel.get('supply') - (expected * 0.01) / (isp * 9.81)) < 1e-9, type);
    }
  }
});

test('Unequal stores drain in proportion to remaining mass in either part order', () => {
  const parts = preset('launcher');
  const booster = fuelNetworks(parts).groups.find(g => g.engines.length === 4);
  const initial = createFuel(parts);
  const amounts = [0, 25, 75];
  booster.tanks.forEach((tank, i) => initial.set(tank.id, amounts[i]));
  const [full, limited] = booster.engines;
  limited.thrustLimit = 0.25;
  const active = new Set([full.id, limited.id]);
  const thrust = PARTS[full.type].thrust;
  const demand = (1.25 * thrust) / (PARTS[full.type].isp * 9.81);
  for (const order of [parts, [...parts].reverse()]) {
    for (const dt of [1, 100]) {
      const fuel = new Map(initial);
      const actual = engineBurn(fuelNetworks(order), fuel, active, 1, 0, dt);
      const remaining = Math.max(0, 100 - demand * dt);
      const fraction = Math.min(1, 100 / (demand * dt));
      const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-8, a + ' vs ' + b);
      assert.equal(actual.size, 2);
      near(actual.get(full.id), thrust * fraction);
      near(actual.get(limited.id), thrust * 0.25 * fraction);
      for (const [id, kg] of initial) {
        const shared = booster.tanks.some(t => t.id === id);
        near(fuel.get(id), shared ? (kg * remaining) / 100 : kg);
      }
    }
  }
});

test('Staging partitions partially used tanks by id before either vessel burns again', () => {
  const f = new Flight(preset('launcher'), 'orbit');
  try {
    f.stageNext();
    f.throttle = 0.6;
    f.step(1 / 120);
    const before = new Map(f.fuel);
    f.stageNext();
    const child = f.detached[0];
    const combined = [...f.fuel, ...child.fuel];
    assert.equal(combined.length, before.size);
    assert.deepEqual(new Map(combined), before);
    for (const [vessel, other] of [
      [f, child],
      [child, f]
    ]) {
      const held = new Map(other.fuel);
      const local = new Map(vessel.fuel);
      assert.ok(local.size > 0);
      for (const id of local.keys()) assert.ok(vessel.parts.some(p => p.id === id));
      const engines = vessel.networks.groups.flatMap(g => g.engines.map(p => p.id));
      engineBurn(vessel.networks, vessel.fuel, new Set(engines), 1, 0, 1);
      for (const [id, kg] of local) assert.ok(vessel.fuel.get(id) < kg);
      assert.deepEqual(other.fuel, held);
    }
  } finally {
    f.dispose();
  }
});

test('Air intake sampling can run a separate burn without overwriting shared fuel data', () => {
  const network = fuelNetworks(preset('transport-cargo'));
  const engines = network.groups.flatMap(g => g.engines);
  const active = new Set(engines.map(p => p.id));
  const parts = network.groups.flatMap(g => g.parts);
  const expected = createFuel(parts),
    actual = new Map(expected);
  const before = engineBurn(network, expected, active, 1, 1.225, 1, 101325, () => 0.75);
  const other = fuelNetworks(preset('launcher'));
  const others = new Set(other.groups.flatMap(g => g.engines.map(p => p.id)));
  const reserve = createFuel(other.groups.flatMap(g => g.parts));
  let sampled = 0;
  const after = engineBurn(network, actual, active, 1, 1.225, 1, 101325, () => {
    engineBurn(other, reserve, others, 0.5, 0, 1);
    sampled++;
    return 0.75;
  });
  assert.ok(engines.length > 0);
  assert.equal(sampled, engines.length);
  assert.deepEqual(after, before);
  assert.deepEqual(actual, expected);
});
