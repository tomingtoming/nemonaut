import test from 'node:test';
import assert from 'node:assert/strict';
import {PLANET} from '../dist/planet.js';
import {projectTrackingPoint} from '../dist/tracking-orbits.js';
import {launchIntoFleet} from '../dist/launch-fleet.js';
import {preset} from '../dist/catalog.js';
import {saveFlight} from '../dist/flight-save.js';
import {trackingList} from '../dist/tracking.js';
const speed = Math.sqrt(PLANET.mu / 680000);
test('View rotation preserves distance, and fleet map extraction does not change the stored world', () => {
  const point = [100, 200, 300];
  assert.deepEqual(projectTrackingPoint(point, 0, 0), [300, 100, 200]);
  assert.ok(Math.abs(Math.hypot(...projectTrackingPoint(point, 0.7, 0.4)) - Math.hypot(...point)) < 1e-9);
  const a = launchIntoFleet(null, {parts: preset('rocket'), name: 'A', environment: 'orbit'}),
    b = launchIntoFleet(saveFlight(a), {parts: preset('rocket'), name: 'B', environment: 'orbit'});
  a.dispose();
  b.vel.set(speed, 0, 0);
  b.orbit = null;
  const record = saveFlight(b),
    before = structuredClone(record),
    rows = trackingList(record, {includeOrbit: true});
  assert.equal(rows.length, 2);
  assert.ok(rows.every(r => r.position.toArray().every(Number.isFinite) && r.orbit.body.id === 'planet'));
  assert.deepEqual(record, before);
  assert.deepEqual(trackingList(null, {includeOrbit: true}), []);
  b.dispose();
});
