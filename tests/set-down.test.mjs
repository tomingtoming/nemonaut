// Craft that the game of 2026-12-24 (dab87cf7) saved on Azuki while it was a bare ball, loaded where it has hills.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as T from 'three';
import {preset} from '../dist/catalog.js';
import {Flight} from '../dist/core.js';
import {AZUKI} from '../dist/bodies.js';
import {bodyState} from '../dist/celestial.js';
import {centerOfMass} from '../dist/center-of-mass.js';
import {fleet} from '../dist/fleet.js';
import {loadFlight, saveFlight} from '../dist/flight-save.js';
import {craftSetDown} from '../dist/set-down.js';
import {surfaceRelativeVelocity} from '../dist/surface-frame.js';
import {pointBelow} from '../dist/surface-point.js';
import {groundPrint, groundUnder, shapeGround} from '../dist/terrain.js';
import {groundHeight, groundSlope} from '../dist/azuki-ground.js';
import {flightFromWorld, validateWorld} from '../dist/world-save.js';
import '../dist/practice-craft.js';
const saved = JSON.parse(
    readFileSync(new URL('./fixtures/azuki-ball-dab87cf7.json', import.meta.url), 'utf8')
  ),
  over = v => {
    const g = groundUnder(v.pos, v.universalTime, AZUKI);
    return {
      slope: (g.normal.angleTo(g.up) * 180) / Math.PI,
      lean: (new T.Vector3(0, 1, 0).applyQuaternion(v.q).angleTo(g.normal) * 180) / Math.PI,
      height: v.pos.distanceTo(bodyState(AZUKI, v.universalTime).position) - AZUKI.radius - g.height,
      speed: surfaceRelativeVelocity(centerOfMass(v), v.vel, v.universalTime, AZUKI).length()
    };
  };
test('A world with craft on the bare ball: each stands on the ground of its place and goes on standing', () => {
  craftSetDown();
  const world = validateWorld(structuredClone(saved.world));
  assert.equal(craftSetDown(), 8, 'the seven that stood and the one that came down');
  assert.deepEqual(
    world.vessels.map(v => v.vesselId),
    saved.world.vessels.map(v => v.vesselId)
  );
  const root = loadFlight(flightFromWorld(world)),
    all = new Map(fleet(root).map(v => [v.vesselName, v]));
  assert.equal(craftSetDown(), 0, 'once');
  const places = {plain: [30, 0], canyon: [-9, 40], volcano: [16, -78], dunes: [-6, 122]};
  for (const name of ['plain', 'canyon', 'volcano', 'dunes', 'wall', 'wall-neighbour', 'cliff']) {
    const v = all.get(name),
      {slope, lean, height, speed} = over(v);
    assert.ok(v.landed && !v.crashed, name);
    assert.ok(
      slope < 12 && lean < 0.5 && speed < 0.01,
      `${name}: slope ${slope} lean ${lean} speed ${speed}`
    );
    assert.ok(Math.abs(height - v.floor) < 0.1, `${name}: ${height} m over the ground`);
    const at = pointBelow(v.pos, v.universalTime, 'azuki');
    if (places[name]) {
      assert.ok(Math.abs(at.latitude - places[name][0]) < 1e-3, name);
      assert.ok(Math.abs(at.longitude - places[name][1]) < 1e-3, name);
    }
  }
  const apart = all.get('wall').pos.distanceTo(all.get('wall-neighbour').pos);
  assert.ok(Math.abs(apart - 25) < 1, 'neighbours stay neighbours: ' + apart);
  const flying = over(all.get('descending'));
  assert.ok(!all.get('descending').landed && Math.abs(flying.height - 435.8) < 1);
  assert.ok(Math.abs(flying.speed - 64) < 1, 'as fast against the ground as it was');
  assert.deepEqual(
    all.get('orbit').pos.toArray(),
    saved.world.vessels.find(v => v.vesselName === 'orbit').pos,
    'an orbit is left alone'
  );
  for (let i = 0; i < 1200; i++) root.step(1 / 120, {});
  for (const name of ['plain', 'canyon', 'volcano', 'dunes', 'wall', 'wall-neighbour', 'cliff']) {
    const v = all.get(name);
    assert.ok(v.landed && !v.crashed && !v.failureEvents.length, name);
    assert.ok(Math.abs(over(v).height - v.floor) < 0.1, name + ' still stands');
  }
  root.dispose();
});
test('A rover with its brakes on and a wreck are set down as they stood', () => {
  for (const [record, crash] of [
    [saved.rover, false],
    [saved.wreck, true]
  ]) {
    craftSetDown();
    const f = loadFlight(record),
      {height} = over(f);
    assert.ok(craftSetDown() > 0 && height > 0 && height < 5);
    for (let i = 0; i < 2400; i++) f.step(1 / 120, {});
    assert.ok(f.landed && over(f).speed < 0.1, 'at rest');
    assert.ok(Math.abs(over(f).height - height) < 0.5);
    assert.equal(!!f.failureEvents.length, crash, 'nothing more breaks');
    f.dispose();
  }
});
test('Saves of today are not touched: on Azuki, on its walls, on other bodies', () => {
  craftSetDown();
  for (const environment of ['azuki-surface', 'azuki-orbit', 'moon-surface', 'land', 'water', 'runway']) {
    const f = new Flight(preset('moonlander'), environment, 5000);
    for (let i = 0; i < 240; i++) f.step(1 / 120, {});
    const g = loadFlight(JSON.parse(JSON.stringify(saveFlight(f))));
    assert.deepEqual(g.pos.toArray(), f.pos.toArray(), environment);
    assert.deepEqual(g.vel.toArray(), f.vel.toArray(), environment);
    f.dispose();
    g.dispose();
  }
  assert.equal(craftSetDown(), 0);
});
test('When the ground is reshaped, what stood on it stands on it again, higher or lower; a save says which it was', () => {
  const make = kind => {
      const f = new Flight(preset(kind), 'azuki-surface', 5000);
      for (let i = 0; i < 600; i++) f.step(1 / 120, {});
      assert.ok(f.landed, kind);
      return JSON.parse(JSON.stringify(saveFlight(f)));
    },
    saves = [make('moonlander'), make('rover')],
    today = groundPrint('azuki'),
    shape = add =>
      shapeGround('azuki', (x, y, z, slope) =>
        slope ? groundSlope(x, y, z, slope) + add : groundHeight(x, y, z) + add
      );
  for (const s of saves) assert.equal(s.ground, today);
  const flying = new Flight(preset('moonlander'), 'azuki-orbit', 5000);
  assert.equal(saveFlight(flying).ground, undefined, 'nothing is noted where nothing stands');
  flying.dispose();
  try {
    for (const add of [47, 2, -47, -2])
      for (const saved of saves)
        for (const marked of [true, false]) {
          shape(0);
          const before = loadFlight(structuredClone(saved)),
            stood = over(before).height,
            leaned = over(before).lean;
          before.dispose();
          shape(add);
          assert.notEqual(groundPrint('azuki'), today);
          craftSetDown();
          const record = structuredClone(saved);
          if (!marked) delete record.ground;
          const f = loadFlight(record),
            what = `${saved.vesselName} ${add} m ${marked}`;
          // Without the mark only a gap larger than the craft tells.
          assert.equal(craftSetDown(), marked || Math.abs(add) > 10 ? 1 : 0, what);
          if (marked || Math.abs(add) > 10) {
            assert.ok(Math.abs(over(f).height - stood) < 0.15, `${what}: ${over(f).height} for ${stood}`);
            assert.ok(Math.abs(over(f).lean - leaned) < 3, what);
            for (let i = 0; i < 600; i++) f.step(1 / 120, {});
            assert.ok(f.landed && !f.crashed && !f.failureEvents.length, what);
            assert.ok(Math.abs(over(f).height - stood) < 0.15, what + ' goes on standing');
          }
          f.dispose();
        }
  } finally {
    shapeGround('azuki', (x, y, z, slope) => (slope ? groundSlope(x, y, z, slope) : groundHeight(x, y, z)));
  }
  const f = loadFlight(saves[0]);
  assert.equal(craftSetDown(), 0, 'on the ground it was saved on it is not touched');
  assert.deepEqual(f.pos.toArray(), saves[0].pos);
  f.dispose();
});
