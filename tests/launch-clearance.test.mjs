import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {Flight} from '../dist/core.js';
import {preset} from '../dist/catalog.js';
import {assertLaunchClear, launchObstructions} from '../dist/launch-clearance.js';
import {altitude, localUp} from '../dist/planet.js';
import {surfaceVelocity} from '../dist/surface-frame.js';
import {launchWorld, retireWorldVessel} from '../dist/world-operations.js';
import {flightFromWorld, worldFromFlight} from '../dist/world-save.js';
import {loadFlight, saveFlight} from '../dist/flight-save.js';
test('Ground launch rejects occupied site atomically and identifies the vessel to clear', () => {
  const design = {parts: preset('rocket'), name: 'Parked rocket', environment: 'land'},
    world = launchWorld(worldFromFlight(null, {universalTime: 13000}), design),
    before = structuredClone(world);
  assert.throws(
    () => launchWorld(world, {...design, name: 'New rocket'}),
    e => e.code === 'launch_site_occupied' && e.blockers[0].id === world.activeVesselId
  );
  assert.deepEqual(world, before);
  const cleared = retireWorldVessel(world, world.activeVesselId, 'terminate').world;
  assert.equal(launchWorld(cleared, design).vessels.length, 1);
});
test('Physical overlap is checked across facility labels, including debris and large rotated parts', () => {
  const a = new Flight(preset('rocket'), 'land'),
    b = new Flight(preset('plane'), 'runway');
  try {
    b.pos.copy(a.pos);
    b.q.copy(a.q);
    b.vesselName = 'Runway craft';
    assert.equal(launchObstructions(a, [b])[0].name, 'Runway craft');
    b.crashed = true;
    assert.equal(launchObstructions(a, [b]).length, 1);
    b.pos.x += 500;
    assert.equal(launchObstructions(a, [b]).length, 0);
    b.parts[0].p[0] -= 500;
    assert.equal(launchObstructions(a, [b]).length, 1, 'geometry, not just root position');
    b.q.setFromAxisAngle(new T.Vector3(0, 0, 1), Math.PI / 2);
    assert.equal(launchObstructions(a, [b]).length, 0);
  } finally {
    a.dispose();
    b.dispose();
  }
});
test('Orbiting vessels and cleared ground positions do not block launches; practice placement remains independent', () => {
  const a = new Flight(preset('rocket'), 'land'),
    b = new Flight(preset('rocket'), 'orbit');
  try {
    assert.deepEqual(launchObstructions(a, [b]), []);
    assert.deepEqual(launchObstructions(b, [b]), []);
    b.pos.copy(a.pos).add(new T.Vector3(30, 0, 0));
    assert.deepEqual(launchObstructions(a, [b]), []);
  } finally {
    a.dispose();
    b.dispose();
  }
});
test('A vessel still in the air above the site blocks a ground launch: lifting off, hovering or falling back', () => {
  const a = new Flight(preset('rocket'), 'land'),
    b = new Flight(preset('rocket'), 'land');
  try {
    const up = localUp(a.pos);
    b.vesselName = 'Hopper';
    b.pos.copy(a.pos).addScaledVector(up, 12);
    for (const rise of [10, 0, -10]) {
      b.vel.copy(surfaceVelocity(b.pos, b.universalTime)).addScaledVector(up, rise);
      const blockers = launchObstructions(a, [b]);
      assert.deepEqual(blockers, [{id: b.vesselId, name: 'Hopper', airborne: true}], 'rise ' + rise);
    }
    for (const environment of ['runway', 'water']) {
      const site = new Flight(preset('rocket'), environment);
      try {
        const siteUp = localUp(site.pos);
        b.pos.copy(site.pos).addScaledVector(siteUp, 12);
        b.vel.copy(surfaceVelocity(b.pos, b.universalTime)).addScaledVector(siteUp, -10);
        assert.equal(launchObstructions(site, [b]).length, 1, 'falling onto the ' + environment);
      } finally {
        site.dispose();
      }
    }
    // Drifting sideways at 5 m/s from 40 m out, 300 m up: it comes down onto the pad within the fall.
    const east = new T.Vector3(0, 0, 1).projectOnPlane(up).normalize();
    b.pos.copy(a.pos).addScaledVector(up, 300).addScaledVector(east, 40);
    b.vel.copy(surfaceVelocity(b.pos, b.universalTime)).addScaledVector(east, -5);
    assert.equal(launchObstructions(a, [b]).length, 1, 'drifting back over the pad');
    assert.throws(
      () => assertLaunchClear(a, [b]),
      e => e.code === 'launch_site_occupied' && /Hopper（まだ上空を飛行中）/.test(e.message)
    );
  } finally {
    a.dispose();
    b.dispose();
  }
});
test('Vessels resting elsewhere, in orbit or gone downrange do not block, nor do other departure sites', () => {
  const a = new Flight(preset('rocket'), 'land'),
    b = new Flight(preset('rocket'), 'land');
  try {
    const up = localUp(a.pos),
      east = new T.Vector3(0, 0, 1).projectOnPlane(up).normalize(),
      at = (offset, height, velocity) => {
        b.pos.copy(a.pos).addScaledVector(east, offset).addScaledVector(up, height);
        b.vel.copy(surfaceVelocity(b.pos, b.universalTime)).add(velocity);
      };
    assert.deepEqual(launchObstructions(a, []), [], 'empty site');
    at(30, 0, new T.Vector3());
    assert.deepEqual(launchObstructions(a, [b]), [], 'parked beside the pad, landed flag not yet set');
    b.landed = true;
    at(200, 0, new T.Vector3());
    assert.deepEqual(launchObstructions(a, [b]), [], 'landed elsewhere');
    b.landed = false;
    at(20000, 3000, east.clone().multiplyScalar(600).addScaledVector(up, 100));
    assert.deepEqual(launchObstructions(a, [b]), [], 'flown far away downrange');
    at(0, 20000, up.clone().multiplyScalar(3500));
    assert.deepEqual(launchObstructions(a, [b]), [], 'escaping straight up');
    at(200, 50, east.clone().multiplyScalar(300));
    assert.deepEqual(launchObstructions(a, [b]), [], 'low pass moving away');
    for (const environment of ['runway', 'water', 'orbit', 'moon-surface', 'moon-orbit']) {
      const c = new Flight(preset('rocket'), environment);
      try {
        at(0, 12, up.clone().multiplyScalar(10));
        assert.deepEqual(launchObstructions(c, [b]), [], environment + ' departure, hopper above the pad');
      } finally {
        c.dispose();
      }
    }
  } finally {
    a.dispose();
    b.dispose();
  }
  const o = new Flight(preset('rocket'), 'orbit'),
    pad = new Flight(preset('rocket'), 'land');
  try {
    // Overhead in a stable orbit: not coming down here.
    const up = localUp(pad.pos);
    const radius = o.pos.distanceTo(new T.Vector3(0, -600000, 0)),
      speed = o.vel.length();
    o.pos.copy(pad.pos).addScaledVector(up, radius - pad.pos.distanceTo(new T.Vector3(0, -600000, 0)));
    o.vel.copy(new T.Vector3(0, 0, 1).projectOnPlane(up).normalize().multiplyScalar(speed));
    assert.deepEqual(launchObstructions(pad, [o]), [], 'in orbit overhead');
  } finally {
    o.dispose();
    pad.dispose();
  }
});
test('A rocket that hopped 12 m off the pad and cut its engine blocks the next launch from that pad', () => {
  const design = {parts: preset('rocket'), name: 'Hopper', environment: 'land'};
  let world = launchWorld(worldFromFlight(null, {universalTime: 13000}), design);
  const f = loadFlight(flightFromWorld(world));
  try {
    f.throttle = 1;
    f.stageNext();
    for (let i = 0; i < 264; i++) f.step(1 / 120);
    f.throttle = 0;
    assert.ok(!f.landed && !f.crashed && altitude(f.pos) > 5, 'still in the air');
    world = worldFromFlight(saveFlight(f), {universalTime: f.universalTime});
  } finally {
    f.dispose();
  }
  assert.throws(
    () => launchWorld(world, {...design, name: 'Second'}),
    e =>
      e.code === 'launch_site_occupied' &&
      e.blockers[0].airborne === true &&
      /Hopper（まだ上空を飛行中）/.test(e.message)
  );
  assert.equal(
    launchWorld(world, {...design, environment: 'runway'}).vessels.length,
    2,
    'the runway is still free'
  );
});
