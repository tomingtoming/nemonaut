// The deep probe: what is inside its shell has a clock of its own, and the clock that is shown is the one that runs.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import '../dist/sample-craft.js';
import {AZUKI, OBORO, PRIMARY} from '../dist/bodies.js';
import {part, preset, spec} from '../dist/catalog.js';
import {advanceCoastFleet} from '../dist/coast-flight.js';
import {Flight} from '../dist/core.js';
import {crewed} from '../dist/fleet.js';
import {loadFlight, saveFlight} from '../dist/flight-save.js';
import {flightAlerts} from '../dist/flight-prompt.js';
import {groundTime, heatClock, hotGround, landsWith, touchdownSpeed} from '../dist/heat-clock.js';
import {vaultStep} from '../dist/vault.js';
const deep = () => {
  const c = part('probeDeep', [0, 0, 0]);
  return [
    c,
    part('heatShieldSmall', [0, -0.65, 0], [0, 0, 0], c.id),
    part('parachute', [0, 0.75, 0], [0, 0, 0], c.id)
  ];
};
/** Stands on the ground of Oboro. */
function stands(parts) {
  const f = new Flight(parts, 'oboro-surface', 1000);
  for (let i = 0; i < 240; i++) f.step(1 / 120, {});
  assert.ok(f.landed);
  return f;
}
test('The inside warms to where the store melts, stays there while it does, and goes on; back again as well', () => {
  const {vault} = spec(part('probeDeep')),
    step = (at, skin, s) => vaultStep(vault, at, skin, s);
  let at = {core: 290, melted: 0},
    plateau = 0;
  for (let t = 0; t < 6000 && at.core < 400; t += 10) {
    at = step(at, 480, 10);
    if (at.core === vault.melts) plateau += 10;
  }
  assert.ok(at.core >= 400 && at.melted === 1 && plateau > 300, plateau + ' s on the store');
  for (let t = 0; t < 40000; t += 10) at = step(at, 250, 10);
  assert.ok(at.melted === 0 && Math.abs(at.core - 250 - vault.load / vault.conductance) < 0.5);
  // Long steps, as on rails, come out where short ones do; no energy is lost at the melting point.
  let short = {core: 290, melted: 0};
  for (let i = 0; i < 1500; i++) short = step(short, 480, 1);
  const long = step({core: 290, melted: 0}, 480, 1500);
  assert.ok(Math.abs(short.core - long.core) < 0.5 && Math.abs(short.melted - long.melted) < 0.01);
});
test('On the ground the probe works for half an hour, by its clock, on rails and through a save', () => {
  const f = stands(deep()),
    said = heatClock(f).left,
    began = f.universalTime;
  assert.ok(said > 2000 && said < 4000, said + ' s');
  while (!f.crashed && f.universalTime - began < 9000) {
    const {left} = heatClock(f) ?? {left: 0};
    if (left > 120) advanceCoastFleet(f, left - 60, {maxSteps: 10000});
    f.step(1 / 60, {});
  }
  assert.ok(
    Math.abs(f.universalTime - began - said) < 0.05 * said,
    f.universalTime - began + ' s for ' + said
  );
  assert.equal(f.failureEvents[0].type, 'probeDeep');
  f.dispose();
  const g = stands(deep());
  advanceCoastFleet(g, 900, {maxSteps: 10000});
  const {core, melted} = g.thermal.get(g.parts[0].id);
  assert.ok(melted > 0);
  const back = loadFlight(JSON.parse(JSON.stringify(saveFlight(g)))),
    s = back.thermal.get(g.parts[0].id);
  assert.deepEqual([s.core, s.melted], [core, melted]);
  assert.ok(back.heat === undefined || back.heat === null || back.heat.state === 'ok');
  g.dispose();
  back.dispose();
});
test('A capsule has some minutes, and says so; where the air is not hot there is no clock', () => {
  const f = stands(preset('lunar-return')),
    clock = heatClock(f),
    [alert] = flightAlerts({
      ...{started: true, landed: true, crashed: false, thrust: false, fuelRatio: 1, heat: 'warning'},
      ...{stalled: false, clock}
    });
  assert.ok(clock.left > 60 && clock.left < 600, clock.left + ' s');
  assert.equal(clock.cold, null);
  assert.match(alert.text, /^熱の限界 あと (\d分 )?\d+秒$/);
  f.dispose();
  assert.ok(hotGround(OBORO) && !hotGround(PRIMARY) && !hotGround(AZUKI));
  for (const environment of ['land', 'moon-surface', 'azuki-surface', 'oboro-orbit']) {
    const g = new Flight(preset('lunar-return'), environment, 1000);
    g.step(1 / 60, {});
    assert.equal(heatClock(g), null, environment);
    g.dispose();
  }
});
test('The workshop reckons with the part that lands', () => {
  const probe = groundTime(deep(), OBORO),
    ship = preset('lunar-expedition'),
    lands = landsWith(ship);
  assert.ok(probe > 1500 && probe < 3000, probe + ' s');
  assert.ok(lands.some(p => p.type === 'capsule') && lands.length < ship.length / 2);
  const capsule = groundTime(ship, OBORO);
  assert.ok(capsule > 60 && capsule < 400, capsule + ' s');
});
test('Without a parachute the probe would break on the plain, and the workshop can say so', () => {
  const bare = [part('probeDeep', [0, 0, 0])],
    speed = touchdownSpeed(bare, OBORO);
  // It falls through the murk at some 90 m/s.
  assert.ok(speed > 60 && speed < 110, speed + ' m/s');
  assert.ok(touchdownSpeed(deep(), OBORO) < 9);
});
test('What is said before the descent is what the clock says at touchdown; a craft that comes cold has longer', () => {
  const said = groundTime(deep(), OBORO),
    f = stands(deep());
  // Flown from the edge of the air (2026-12-25): 2344 s at touchdown.
  assert.ok(Math.abs(said - 2344) < 90, said + ' s');
  assert.ok(Math.abs(groundTime(f.parts, OBORO, f) - said) < 90);
  const cold = {
    loopTemperature: 226,
    thermal: new Map(
      f.parts.map(p => [p.id, {temperature: 216, ablator: 0, failed: false, core: 222, melted: 0}])
    )
  };
  // Flown as well: 3130 s.
  assert.ok(Math.abs(groundTime(f.parts, OBORO, cold) - 3130) < 200);
});
test('Nobody sits in the deep probe', () => {
  assert.equal(crewed({parts: deep(), crashed: false}), false);
  assert.equal(crewed({parts: preset('lunar-return'), crashed: false}), true);
});
