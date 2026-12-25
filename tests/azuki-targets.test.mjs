// Landing on a named place of Azuki as a player does it first: from the practice orbit, with a lander whose engine is
// not lit yet, and from orbits that the day has to bring the place under.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import '../dist/examples.js';
import {NAMED_PLACES} from '../dist/named-places.js';
import {AZUKI} from '../dist/bodies.js';
import {preset} from '../dist/catalog.js';
import {Flight} from '../dist/core.js';
import {RocketLanding} from '../dist/rocket-landing.js';
import {pointBelow, pointDistance} from '../dist/surface-point.js';
import {flyLanding, place} from './fixtures/landing.mjs';
const site = id => NAMED_PLACES.find(p => p.id === id).landing,
  plan = (f, id) => RocketLanding.plan(f, {target: site(id), touchdown: 0.7}).plan;
test('From the practice orbit the lander that drops its lower half comes down on the dunes, for what was told', () => {
  const f = new Flight(preset('moonlander'), 'azuki-orbit', 5),
    whole = f.parts.length,
    pilot = new RocketLanding();
  f.step(1 / 120, {});
  pilot.start(f, {target: site('dunes'), touchdown: 0.7});
  const told = pilot.forecast.deltaV,
    {state, broken} = flyLanding(f, pilot);
  assert.equal(state, 'complete');
  assert.ok(!broken && f.parts.length < whole, 'half of it stayed behind');
  const miss = pointDistance(pointBelow(f.pos, f.universalTime, 'azuki'), site('dunes'));
  assert.ok(miss < 50, miss + ' m off');
  assert.ok(Math.abs(pilot.spent / told - 1) < 0.08, `${pilot.spent} m/s for ${told}`);
  f.dispose();
});
test('A place beside the orbit is waited for when the day brings it under it, and what cannot be is told', () => {
  const f = new Flight(preset('moonlander'), 'azuki-orbit', 5),
    r = AZUKI.radius + 60000,
    tilted = (degrees, node) => {
      const i = (degrees * Math.PI) / 180,
        n = (node * Math.PI) / 180;
      place(
        f,
        AZUKI,
        new T.Vector3(0, Math.cos(n), Math.sin(n)).multiplyScalar(r),
        new T.Vector3(Math.sin(i), -Math.sin(n) * Math.cos(i), Math.cos(n) * Math.cos(i)).multiplyScalar(
          Math.sqrt(AZUKI.mu / r)
        )
      );
    };
  tilted(30, 60);
  const later = plan(f, 'volcano');
  assert.ok(later.burns[0].time - f.universalTime > 5000, 'hours later');
  assert.ok(later.burns[0].deltaV < 130, later.burns[0].deltaV + ' m/s');
  assert.ok(later.forecast.miss < 50);
  tilted(0, 0);
  assert.throws(() => plan(f, 'caps'), /軌道面が目標から 8\d\.\d° ずれています：Δvが足りません/);
  f.dispose();
});
test('From the orbit an arrival leaves, the stage over the legs is dropped on the way and the target is still met', () => {
  const f = new Flight(preset('moon-expedition'), 'orbit', 1000);
  f.stageNext();
  f.stageNext();
  // 80 by 345 km, tilted by 14 degrees; the fixture passes over the coasts on rails as the game does.
  const low = AZUKI.radius + 80000,
    high = AZUKI.radius + 345000,
    i = (14 * Math.PI) / 180,
    n = 1.1;
  place(
    f,
    AZUKI,
    new T.Vector3(0, Math.cos(n), Math.sin(n)).multiplyScalar(high),
    new T.Vector3(Math.sin(i), -Math.sin(n) * Math.cos(i), Math.cos(n) * Math.cos(i)).multiplyScalar(
      Math.sqrt(AZUKI.mu * (2 / high - 2 / (high + low)))
    )
  );
  const pilot = new RocketLanding();
  pilot.start(f, {target: site('canyon'), touchdown: 0.7});
  const told = pilot.forecast.deltaV,
    {state, broken} = flyLanding(f, pilot);
  assert.equal(state, 'complete');
  assert.ok(!broken);
  assert.ok(pointDistance(pointBelow(f.pos, f.universalTime, 'azuki'), site('canyon')) < 50);
  assert.ok(pilot.spent < told * 1.2, `${pilot.spent} m/s for ${told}`);
  f.dispose();
});
