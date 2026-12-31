// What grains that went off leave of the space centre: how far each thing reaches, and that it belongs to its flight alone.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {preset} from '../dist/catalog.js';
import {Flight} from '../dist/core.js';
import '../dist/examples.js';
import {BREAKS} from '../dist/grain-blast.js';
import {blastArrives} from '../dist/grain-burst.js';
import {loadFlight, saveFlight} from '../dist/flight-save.js';
import {launchIntoFleet} from '../dist/launch-fleet.js';
import {PLANET} from '../dist/planet.js';
import {
  WAVE,
  carryScars,
  harmAt,
  reachOf,
  recallScars,
  savedScars,
  scarsOf,
  waveAfter
} from '../dist/scorch.js';
import {flightFromWorld, validateWorld, worldFromFlight} from '../dist/world-save.js';

const J = 299792458 ** 2,
  scar = (kg, height = 5, time = 0) => ({time, at: [0, PLANET.radius + height, 0], energy: kg * J}),
  between = (v, low, high, what) => assert.ok(v >= low && v <= high, `${what}: ${v}`);

test('a gram, a kilogram and a hundred reach by their energy: metres, kilometres, tens of kilometres', () => {
  const [gram, kilo, tank] = [0.001, 1, 100].map(kg => reachOf(scar(kg)));
  // Of a gram the pad and what is beside it are cleared, the hangar 2 km off keeps standing.
  between(gram.clears, 200, 400, 'cleared by a gram');
  between(gram.breaks, 1200, 1800, 'broken by a gram');
  between(gram.crater, 30, 90, 'bowl of a gram');
  between(kilo.clears, 2200, 3500, 'cleared by a kilogram');
  between(tank.breaks, 40e3, 90e3, 'broken by a tank');
  for (const key of Object.keys(gram)) assert.ok(gram[key] < kilo[key] && kilo[key] < tank[key], key);
  for (const r of [gram, kilo, tank]) {
    assert.ok(r.clears < r.breaks && r.breaks < r.fells && r.fells < r.rattles);
    assert.ok(r.glass < r.burns && r.burns < r.singes && r.crater < r.clears);
  }
  assert.equal(WAVE.breaks, BREAKS);
  assert.ok(Math.abs(harmAt(scar(0.001), gram.breaks).pressure / BREAKS - 1) < 0.01);
});
test('high up it does little, and from space next to nothing', () => {
  const low = reachOf(scar(0.001)),
    above = reachOf(scar(0.001, 2000)),
    far = reachOf(scar(0.001, 20000));
  assert.equal(above.crater, 0);
  assert.equal(above.clears, 0);
  assert.ok(above.burns < low.burns);
  assert.ok(Object.values(far).every(r => r === 0));
  // Of a kilogram in orbit the grass is singed at the most; behind the horizon nothing comes.
  assert.equal(reachOf(scar(1, 100000)).burns, 0);
  assert.equal(reachOf(scar(1, 100000)).breaks, 0);
  assert.equal(harmAt(scar(100, 5), 300e3).light, 0);
});
test('the wave is there when it is seen and heard, the light at once', () => {
  assert.equal(waveAfter(3400), blastArrives(3400));
});

const marked = (time = 5000) => {
  const f = new Flight(preset('rocket'), 'land', time);
  recallScars(f, [scar(0.001, 5, 4000)]);
  return f;
};
test('a flight keeps its marks through a save, a load and a change of craft; an older state has none', () => {
  const clean = saveFlight(new Flight(preset('rocket'), 'land', 3000), {}),
    f = marked(),
    record = saveFlight(f, {name: 'X', ...savedScars(f)}),
    back = loadFlight(structuredClone(record));
  assert.deepEqual(scarsOf(back), scarsOf(f));
  assert.equal(scarsOf(back).length, 1);
  assert.deepEqual(scarsOf(loadFlight(clean)), []);
  assert.deepEqual(savedScars(loadFlight(clean)), {});
  // By way of the game's own save, as after a reload of the page.
  const world = validateWorld(JSON.parse(JSON.stringify(worldFromFlight(record))));
  assert.deepEqual(scarsOf(loadFlight(flightFromWorld(world))), scarsOf(f));
  const other = new Flight(preset('rocket'), 'land', 5000);
  carryScars(f, other);
  assert.deepEqual(scarsOf(other), scarsOf(f));
});
test('a new launch finds the centre whole, also in the world where it was burnt', () => {
  const f = marked(),
    record = saveFlight(f, savedScars(f));
  record.detached = [];
  f.pos.add(new T.Vector3(0, 0, 0));
  let next;
  try {
    next = launchIntoFleet(record, {parts: preset('rocket'), environment: 'runway', name: 'Y'});
  } catch (e) {
    assert.fail(e.message);
  }
  assert.deepEqual(scarsOf(next), []);
  assert.deepEqual(savedScars(next), {});
});
test('what is not whole in a save is passed over, and stops no load', () => {
  const f = new Flight(preset('rocket'), 'land', 5000),
    good = scar(0.001, 5, 4000);
  for (const bad of [
    null,
    'x',
    [
      null,
      3,
      {},
      {...good, time: 9000},
      {...good, energy: -1},
      {...good, energy: 1e30},
      {...good, at: [0, NaN, 0]},
      {...good, at: [1, 2, 3]}
    ]
  ]) {
    recallScars(f, bad);
    assert.deepEqual(scarsOf(f), []);
  }
  recallScars(f, [good, null]);
  assert.equal(scarsOf(f).length, 1);
});
