import test from 'node:test';
import assert from 'node:assert/strict';
import {PARTS, part} from '../dist/catalog.js';
import {createFuel, fuelNetworks, engineBurn, thrustLapse} from '../dist/resources.js';
import {screwSpinTarget, SCREW_TIP_SPEED} from '../dist/screw-spin.js';

const rig = type => {
  const tank = part('tank', [0, 2, 0]),
    engine = part(type, [0, 0.4, 0], [0, 0, 0], tank.id);
  return {parts: [tank, engine], tank, engine};
};

test('an airscrew gives its static thrust at rest and T0 / (1 + v / vHalf) at speed', () => {
  const {parts, engine} = rig('testAirscrew'),
    n = fuelNetworks(parts),
    d = PARTS.testAirscrew,
    burn = v =>
      engineBurn(n, createFuel(parts), new Set([engine.id]), 1, 1.225, 0.01, undefined, undefined, v);
  assert.equal(d.thrustLapseSpeed, 120);
  assert.ok(Math.abs(burn(0).get(engine.id) - d.thrust) < 1e-6);
  for (const v of [30, 60, 120, 240]) {
    assert.ok(Math.abs(thrustLapse('testAirscrew', v) - 1 / (1 + v / 120)) < 1e-15);
    assert.ok(Math.abs(burn(v).get(engine.id) - d.thrust / (1 + v / 120)) < 1e-6, 'at ' + v);
  }
  assert.ok(Math.abs(burn(120).get(engine.id) / d.thrust - 0.5) < 1e-9);
  // Thinner air still scales it, as for every air-breathing engine.
  const thin = engineBurn(
    n,
    createFuel(parts),
    new Set([engine.id]),
    1,
    0.6125,
    0.01,
    undefined,
    undefined,
    60
  );
  assert.ok(Math.abs(thin.get(engine.id) / burn(60).get(engine.id) - 0.5) < 1e-6);
  // Fuel flow falls with the thrust (same specific impulse).
  const slow = createFuel(parts),
    fast = createFuel(parts);
  engineBurn(n, slow, new Set([engine.id]), 1, 1.225, 1, undefined, undefined, 0);
  engineBurn(n, fast, new Set([engine.id]), 1, 1.225, 1, undefined, undefined, 120);
  const used = fuel => 1800 - [...fuel.values()][0];
  assert.ok(Math.abs(used(fast) / used(slow) - 0.5) < 1e-6);
});

test('a jet has no lapse: its thrust does not depend on airspeed', () => {
  const {parts, engine} = rig('jet'),
    n = fuelNetworks(parts);
  assert.equal(PARTS.jet.thrustLapseSpeed, undefined);
  assert.equal(thrustLapse('jet', 300), 1);
  const at = v =>
    engineBurn(n, createFuel(parts), new Set([engine.id]), 1, 1.225, 0.01, undefined, undefined, v);
  assert.equal(at(0).get(engine.id), at(300).get(engine.id));
  assert.equal(
    at(0).get(engine.id),
    engineBurn(n, createFuel(parts), new Set([engine.id]), 1, 1.225, 0.01).get(engine.id)
  );
});

test('a rotor turns at its own tip speed; water screws keep theirs', () => {
  assert.equal(screwSpinTarget(100, 100, 0.5), SCREW_TIP_SPEED / 0.5);
  assert.equal(screwSpinTarget(100, 100, 0.95, 40), 40 / 0.95);
  assert.equal(screwSpinTarget(50, 100, 1, 40), 20);
  assert.equal(screwSpinTarget(0, 100, 1, 40), 0);
});

test('a flight delivers the lapsed thrust: what take-off forecasts and landing plans step through', async () => {
  const {Flight} = await import('../dist/core.js'),
    {preset} = await import('../dist/catalog.js'),
    {surfaceRelativeVelocity} = await import('../dist/surface-frame.js');
  const parts = preset('plane');
  for (const p of parts) if (PARTS[p.type].thrustMedium === 'air') p.type = 'testAirscrew';
  const f = new Flight(parts, 'runway');
  try {
    const engine = f.parts.find(p => p.type === 'testAirscrew');
    f.throttle = 1;
    f.stageNext();
    f.step(1 / 120);
    const rest = f.engineThrust.get(engine.id);
    assert.ok(Math.abs(rest / PARTS.testAirscrew.thrust - 1) < 0.02, 'static thrust at rest: ' + rest);
    for (let i = 0; i < 12 * 120; i++) f.step(1 / 120);
    const speed = surfaceRelativeVelocity(f.pos, f.vel, f.universalTime).length(),
      now = f.engineThrust.get(engine.id);
    assert.ok(speed > 15, 'rolling: ' + speed);
    assert.ok(Math.abs(now / rest - 1 / (1 + speed / 120)) < 0.03, `thrust ${now} at ${speed} m/s`);
  } finally {
    f.dispose();
  }
});
