import test from 'node:test';
import assert from 'node:assert/strict';
import {PARTS, part, preset} from '../dist/catalog.js';
import {Flight} from '../dist/core.js';
import {
  createFuel,
  fuelNetworks,
  engineBurn,
  solidThrustFraction,
  committedThrust
} from '../dist/resources.js';
import {setPartAction, setPartThrustLimit} from '../dist/part-actions.js';

/** A liquid tank over a liquid engine with a solid motor hung on the tank and a tank on top of the solid. */
function craft() {
  const tank = part('tank', [0, 2, 0]),
    engine = part('engine', [0, 0.4, 0], [0, 0, 0], tank.id),
    solid = part('testSolid', [1.25, 2, 0], [0, 0, 0], tank.id),
    above = part('tank', [1.25, 6, 0], [0, 0, 0], solid.id);
  return {parts: [tank, engine, solid, above], tank, engine, solid, above};
}

test('a solid motor is a supply of its own: it neither feeds nor is fed, and nothing passes through it', () => {
  const {parts, tank, engine, solid, above} = craft(),
    n = fuelNetworks(parts),
    own = n.network.get(solid.id);
  assert.deepEqual(
    own.parts.map(p => p.id),
    [solid.id]
  );
  assert.deepEqual(
    own.tanks.map(p => p.id),
    [solid.id]
  );
  assert.deepEqual(
    own.engines.map(p => p.id),
    [solid.id]
  );
  assert.deepEqual(
    n.network.get(engine.id).tanks.map(p => p.id),
    [tank.id]
  );
  // The tank standing on the solid is cut off from the core as well.
  assert.deepEqual(
    n.network.get(above.id).parts.map(p => p.id),
    [above.id]
  );
  // Burning both: each engine draws only from its own supply.
  const fuel = createFuel(parts);
  engineBurn(n, fuel, new Set([engine.id, solid.id]), 1, 0, 1);
  assert.ok(fuel.get(tank.id) < 1800 && fuel.get(solid.id) < 8000);
  assert.equal(fuel.get(above.id), 1800);
  const liquidOnly = createFuel(parts);
  engineBurn(n, liquidOnly, new Set([engine.id]), 1, 0, 1);
  assert.equal(liquidOnly.get(solid.id), 8000);
  assert.equal(
    liquidOnly.get(tank.id),
    fuel.get(tank.id),
    'the liquid side burns exactly as without the solid'
  );
});

test('a solid motor ignores the throttle and burns at its catalogue thrust and specific impulse', () => {
  const {parts, engine, solid} = craft(),
    n = fuelNetworks(parts),
    d = PARTS.testSolid;
  for (const throttle of [0, 0.3, 1]) {
    const fuel = createFuel(parts),
      thrust = engineBurn(n, fuel, new Set([engine.id, solid.id]), throttle, 0, 1);
    assert.ok(Math.abs(thrust.get(solid.id) - d.thrust) < 1e-6, 'full thrust at throttle ' + throttle);
    assert.ok(Math.abs(8000 - fuel.get(solid.id) - d.thrust / (d.isp * 9.80665)) < 0.2);
    assert.ok(Math.abs(thrust.get(engine.id) - PARTS.engine.thrust * throttle) < 1e-6);
  }
  // Sea level: thrust falls with the specific impulse like a liquid engine's.
  const sea = engineBurn(n, createFuel(parts), new Set([solid.id]), 0, 1.225, 1).get(solid.id);
  assert.ok(Math.abs(sea / d.thrust - d.ispSeaLevel / d.isp) < 1e-3);
});

test('a solid motor burns to depletion in about propellant × Isp × g / thrust seconds and then gives nothing', () => {
  const {parts, solid} = craft(),
    n = fuelNetworks(parts),
    fuel = createFuel(parts),
    d = PARTS.testSolid,
    expected = (d.fuel * d.isp * 9.80665) / d.thrust;
  let t = 0;
  while (engineBurn(n, fuel, new Set([solid.id]), 0, 0, 0.1).get(solid.id) > 0 && t < 200) t += 0.1;
  assert.ok(Math.abs(t - expected) < 0.5, `burn time ${t} vs ${expected}`);
  assert.ok(fuel.get(solid.id) < 1e-6);
});

test('a thrust curve scales thrust by the burnt fraction and a pre-launch limit and load apply', () => {
  const curve = [
    [0, 1],
    [0.5, 0.6],
    [1, 0.2]
  ];
  PARTS.testSolid.thrustCurve = curve;
  try {
    assert.equal(solidThrustFraction('testSolid', 0), 1);
    assert.ok(Math.abs(solidThrustFraction('testSolid', 0.25) - 0.8) < 1e-12);
    assert.equal(solidThrustFraction('testSolid', 0.5), 0.6);
    assert.ok(Math.abs(solidThrustFraction('testSolid', 0.75) - 0.4) < 1e-12);
    assert.equal(solidThrustFraction('testSolid', 2), 0.2);
    const {parts, solid} = craft(),
      n = fuelNetworks(parts),
      fuel = createFuel(parts);
    fuel.set(solid.id, 4000);
    const half = engineBurn(n, fuel, new Set([solid.id]), 1, 0, 0.01).get(solid.id);
    assert.ok(Math.abs(half / PARTS.testSolid.thrust - 0.6) < 1e-3);
    // Loaded to half in the workshop: the curve runs over the loaded propellant.
    solid.fuelLoad = 0.5;
    solid.thrustLimit = 0.5;
    const loaded = createFuel(parts);
    assert.equal(loaded.get(solid.id), 4000);
    const start = engineBurn(fuelNetworks(parts), loaded, new Set([solid.id]), 1, 0, 0.01).get(solid.id);
    assert.ok(Math.abs(start / PARTS.testSolid.thrust - 0.5) < 1e-3);
  } finally {
    delete PARTS.testSolid.thrustCurve;
  }
  assert.equal(solidThrustFraction('testSolid', 0.7), 1);
  assert.equal(solidThrustFraction('engine', 0.7), 1);
});

test('in flight a lit solid cannot be stopped, limited or throttled; staging lights it', () => {
  const {parts, solid, engine} = craft();
  for (const p of parts) p.stage = 0;
  const pod = part('capsule', [0, 3.6, 0]);
  parts.find(p => p.parent === null).parent = pod.id;
  parts.unshift(pod);
  const f = new Flight(parts, 'orbit');
  try {
    assert.ok(committedThrust(solid) && !committedThrust(engine));
    assert.equal(setPartAction(f, solid.id, 'engine', true), false, 'no ignition by hand');
    assert.equal(f.active.has(solid.id), false);
    f.stageNext();
    assert.ok(f.active.has(solid.id));
    assert.equal(setPartAction(f, solid.id, 'engine', false), false);
    assert.equal(setPartThrustLimit(f, solid.id, 0.2), false);
    assert.equal(setPartThrustLimit(f, engine.id, 0.2), true);
    assert.equal(setPartAction(f, engine.id, 'engine', false), true);
    f.throttle = 0;
    f.step(1 / 60);
    assert.ok(f.active.has(solid.id));
    assert.ok(f.engineThrust.get(solid.id) > PARTS.testSolid.thrust * 0.99);
    assert.ok(f.fuel.get(solid.id) < 8000);
  } finally {
    f.dispose();
  }
});

test('craft without solid motors burn bit for bit as before', () => {
  // The same call through the public function on a stock craft: one kernel pass, same buffer.
  const parts = preset('launcher'),
    n = fuelNetworks(parts),
    engines = new Set(n.groups.flatMap(g => g.engines.map(e => e.id)));
  const a = createFuel(parts),
    b = createFuel(parts),
    ta = engineBurn(n, a, engines, 0.7, 0.6, 0.5),
    tb = engineBurn(n, b, engines, 0.7, 0.6, 0.5, undefined, undefined, 250);
  assert.deepEqual([...ta], [...tb]);
  assert.deepEqual([...a], [...b]);
  assert.ok(parts.every(p => !PARTS[p.type].solidMotor && !PARTS[p.type].thrustLapseSpeed));
});

test('a burning solid survives a save and load, blocks coasting, and its stage shows in the diagnostics', async () => {
  const {saveFlight, loadFlight} = await import('../dist/flight-save.js'),
    {coastBlocker} = await import('../dist/coast-flight.js'),
    {stagePerformance} = await import('../dist/resources.js'),
    {enginePlumeKind} = await import('../dist/engine-plume.js');
  const {parts, solid} = craft();
  for (const p of parts) p.stage = 0;
  const pod = part('capsule', [0, 3.6, 0]);
  parts.find(p => p.parent === null).parent = pod.id;
  parts.unshift(pod);
  // Workshop read-out: one stage, both engines, sea-level thrust below vacuum thrust.
  const plan = stagePerformance(parts);
  assert.equal(plan.length, 1);
  assert.ok(Math.abs(plan[0].thrust - (PARTS.testSolid.thrust + PARTS.engine.thrust)) < 1e-6);
  assert.ok(plan[0].seaTwr < plan[0].twr && plan[0].dv > 0);
  assert.equal(enginePlumeKind(PARTS.testSolid), 'solid');
  assert.equal(enginePlumeKind(PARTS.engine), 'kerosene');
  const f = new Flight(parts, 'orbit');
  let restored;
  try {
    f.stageNext();
    f.throttle = 0;
    for (let i = 0; i < 120; i++) f.step(1 / 60);
    const left = f.fuel.get(solid.id);
    assert.ok(left < 8000 && left > 0);
    assert.ok(coastBlocker(f), 'no coasting while a solid burns, even at zero throttle');
    restored = loadFlight(saveFlight(f));
    assert.ok(restored.active.has(solid.id));
    assert.equal(restored.fuel.get(solid.id), left);
    restored.step(1 / 60);
    assert.ok(restored.engineThrust.get(solid.id) > PARTS.testSolid.thrust * 0.99);
    assert.ok(restored.fuel.get(solid.id) < left);
  } finally {
    f.dispose();
    restored?.dispose();
  }
});

test('autopilots that command thrust refuse over a solid motor, and say why', async () => {
  const {cruiseAuthority} = await import('../dist/cruise-pilot.js'),
    {ascentReadiness} = await import('../dist/ascent-readiness.js'),
    {solidBurning, solidUnspent, SOLID_BURNING} = await import('../dist/resources.js');
  // An aeroplane with a solid strapped under it: cruise, take-off, landing and runway return share this gate.
  const plane = preset('plane'),
    body = plane.find(p => PARTS[p.type].fuel),
    booster = part('testSolid', [0, -1.5, 0], [0, 0, 0], body.id, 0);
  const f = new Flight([...plane, booster], 'runway');
  try {
    assert.equal(cruiseAuthority(f), null, 'unlit: nothing committed yet');
    assert.ok(solidUnspent(f) && !solidBurning(f));
    f.stageNext();
    assert.ok(solidBurning(f));
    assert.equal(cruiseAuthority(f), SOLID_BURNING);
    f.fuel.set(booster.id, 0);
    assert.equal(cruiseAuthority(f), null, 'spent: free again');
  } finally {
    f.dispose();
  }
  // The guided ascent refuses a craft that carries an unspent solid at all.
  const rocket = preset('launcher'),
    tank = rocket.find(p => PARTS[p.type].fuel),
    strap = part('testSolid', [1.25, 0, 0], [0, 0, 0], tank.id, 0);
  const pad = new Flight([...rocket, strap], 'land'),
    plain = new Flight(preset('launcher'), 'land');
  try {
    assert.match(ascentReadiness(pad) ?? '', /固体ブースター/);
    assert.doesNotMatch(ascentReadiness(plain) ?? '', /固体ブースター/);
  } finally {
    pad.dispose();
    plain.dispose();
  }
});

test('spent solid boosters are due for separation; unspent ones and craft without them are not', async () => {
  const {separationDue, spentSolidsDue} = await import('../dist/stage-fuel.js');
  const tank = part('tank', [0, 2, 0]),
    engine = part('engine', [0, 0.4, 0], [0, 0, 0], tank.id),
    ring = part('radialDecoupler', [0.8, 2, 0], [0, 0, 0], tank.id, 1),
    booster = part('testSolid', [1.6, 2, 0], [0, 0, 0], ring.id),
    parts = [tank, engine, ring, booster],
    fuel = createFuel(parts);
  assert.equal(separationDue(parts, fuel, 0), false);
  fuel.set(booster.id, 100);
  assert.equal(spentSolidsDue(parts, fuel, 0), false);
  fuel.set(booster.id, 0);
  assert.equal(spentSolidsDue(parts, fuel, 0), true);
  assert.equal(separationDue(parts, fuel, 0), true);
  assert.equal(separationDue(parts, fuel, 1), false, 'nothing further to drop');
  const stock = preset('launcher');
  assert.equal(spentSolidsDue(stock, createFuel(stock), 0), false);
});

test('on the pad the goal names the boosters instead of offering an ascent that would be refused', async () => {
  const {flightGoal} = await import('../dist/flight-guide.js'),
    pad = {
      rocket: true,
      aircraft: false,
      fromHome: true,
      started: false,
      onGround: true,
      maxAltitude: 0,
      chute: 'none'
    };
  assert.equal(flightGoal(pad).action, 'ascent');
  const goal = flightGoal({...pad, boosters: true});
  assert.equal(goal.action, null);
  assert.match(goal.text, /固体ブースターを切り離してから/);
});
