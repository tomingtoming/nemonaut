// The craft of the practices do what their practice asks. (Docking, rendezvous, delivery, the hop to a marked place and
// the way home from the Moon are flown with them in the tests of those.)
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {examples, exampleGroups} from '../dist/examples.js';
import {preset, spec} from '../dist/catalog.js';
import {Flight, statistics, validateCraft} from '../dist/core.js';
import {loadCraft, saveCraft} from '../dist/craft-save.js';
import {loadFlight, saveFlight} from '../dist/flight-save.js';
import {bodyState, MOON} from '../dist/celestial.js';
import {setAscentAttitude, lunarOrbitReached} from '../dist/lunar-ascent.js';
import {setPartAction} from '../dist/part-actions.js';
import {RETIRED} from '../dist/library-plan.js';

const KINDS = exampleGroups.find(g => g.id === 'practice').keys;
const run = (f, seconds, input = {}) => {
  for (let i = 0; i < seconds * 120 && !f.crashed; i++) f.step(1 / 120, input);
};

test('no example needs a part that leaves the library', () => {
  for (const kind of Object.keys(examples))
    assert.deepEqual(
      preset(kind)
        .filter(p => RETIRED.has(p.type))
        .map(p => p.type),
      [],
      kind
    );
});
test('every practice craft saves, loads and stands where its practice starts', () => {
  for (const kind of [...KINDS, 'hopper', 'courier']) {
    const parts = preset(kind);
    validateCraft({version: 1, parts});
    assert.equal(loadCraft(JSON.parse(JSON.stringify(saveCraft(parts, kind)))).length, parts.length);
    const f = new Flight(parts, examples[kind][3]);
    run(f, 5);
    assert.equal(f.crashed, false, kind);
    assert.equal(f.parts.length, parts.length, kind);
    f.dispose();
  }
});
test('one press of Space parts the twins, and each has its own engine', () => {
  const f = new Flight(preset('twin'), 'orbit');
  f.stageNext();
  run(f, 6);
  assert.equal(f.detached.length, 1);
  const other = f.detached[0];
  assert.ok(f.pos.distanceTo(other.pos) > 2.5);
  for (const v of [f, other]) assert.equal(v.parts.filter(p => spec(p).thrust).length, 1);
  f.throttle = 1;
  const before = f.vel.clone().sub(other.vel).length();
  run(f, 5);
  assert.ok(Math.abs(f.vel.clone().sub(other.vel).length() - before) > 5);
  f.dispose();
});
test('Attitude Lab turns and moves by its thrusters alone', () => {
  const f = new Flight(preset('rcs'), 'orbit');
  f.sas = false;
  run(f, 3, {pitch: 1});
  assert.ok(f.omega.length() < 1e-4, 'no wheels');
  f.rcsEnabled = true;
  run(f, 3, {pitch: 1});
  assert.ok(f.omega.length() > 0.05);
  f.sas = true;
  run(f, 15);
  assert.ok(f.omega.length() < 0.02);
  f.dispose();
});
test('Meridian Ship’s burn as the guide tells it reaches the Moon', () => {
  const f = new Flight(preset('crew-ship'), 'transfer', 40000);
  while (f.universalTime < f.transferGuide.startTime - 1e-6)
    f.step(Math.min(1 / 120, f.transferGuide.startTime - f.universalTime));
  f.stageNext();
  f.throttle = 1;
  while (f.transferGuide.delivered < f.transferGuide.target && f.time < 300) {
    if (f.transferGuide.target - f.transferGuide.delivered < 100) f.throttle = 0.1;
    f.step(1 / 120);
  }
  assert.ok(f.time < 180);
  assert.ok(f.fuelRatio > 0.4);
  f.throttle = 0;
  f.sas = false;
  while (f.orbit.bodyId !== 'moon' && f.time < 40000 && !f.crashed) f.step(0.5);
  assert.equal(f.orbit.bodyId, 'moon');
  assert.ok(f.pos.distanceTo(bodyState(MOON, f.universalTime).position) < MOON.sphereOfInfluence + 100);
  f.dispose();
});
test('Entry Lab comes through the air shield first and lands under its parachute', () => {
  const f = new Flight(preset('reentry'), 'entry');
  f.armParachutes();
  run(f, 1000 - 1, {});
  assert.equal(f.crashed, false);
  assert.ok(f.landed);
  assert.equal(f.parts.length, 4);
  f.dispose();
});
test('Cargo Lab lets its satellite out through open doors, not through closed ones', () => {
  let f = new Flight(preset('cargo-lab'), 'orbit');
  const hold = f.parts.find(p => spec(p).cargoBay || p.shape?.use === 'bay');
  f.stageNext();
  assert.equal(f.detached.length, 0);
  assert.equal(setPartAction(f, hold.id, 'cargoOpen', true), true);
  const ring = f.parts.find(p => p.type === 'decoupler');
  assert.equal(f.canDecouplePart(ring.id), true);
  f.decouplePart(ring.id);
  assert.equal(f.detached.length, 1);
  f.sas = false;
  f.detached[0].sas = false;
  run(f, 25);
  assert.equal(f.crashed, false);
  const child = f.detached[0],
    away = child.pos
      .clone()
      .add(child.stats.com.clone().applyQuaternion(child.q))
      .sub(f.pos)
      .applyQuaternion(f.q.clone().invert());
  assert.ok(away.z > 2.5, 'out of the hold: ' + away.z);
  assert.equal(child.parts.length, 5);
  const saved = saveFlight(f);
  f.dispose();
  f = loadFlight(saved);
  assert.equal(f.detached.length, 1);
  f.dispose();
});
test('Halcyon Ascent leaves its lower stage on the Moon and reaches an orbit round it', () => {
  for (const ratio of [1, 0.6]) {
    const f = new Flight(preset('moonlander'), 'moon-surface', 40000);
    for (const [id, kg] of f.fuel) f.fuel.set(id, kg * ratio);
    f.stats = statistics(f.parts, f.fuel);
    f.buildColliders();
    run(f, 10);
    assert.ok(f.landed);
    f.throttle = 1;
    f.stageNext();
    let phase = 0;
    while (f.time < 900 && !f.crashed && !(lunarOrbitReached(f.orbit) && f.orbit.periapsis > 5000)) {
      if (phase === 0 && f.orbit.altitude > 300) {
        setAscentAttitude(f, 45);
        phase = 1;
      }
      if (phase === 1 && f.orbit.altitude > 3000) {
        setAscentAttitude(f, 0);
        phase = 2;
      }
      if (phase === 2 && f.orbit.apoapsis > 20000) {
        f.throttle = 0;
        phase = 3;
      }
      if (phase === 3 && f.orbit.vertical < 3) {
        f.throttle = 1;
        f.sasMode = 'prograde';
        phase = 4;
      }
      f.step(1 / 120);
    }
    assert.equal(f.crashed, false);
    assert.ok(
      lunarOrbitReached(f.orbit) && f.orbit.periapsis > 5000,
      'phase ' + phase + ' fuel ' + f.fuelRatio
    );
    assert.equal(f.detached.length, 1);
    assert.ok(f.detached[0].parts.some(p => p.type === 'landerLegSmall'));
    f.dispose();
  }
});
