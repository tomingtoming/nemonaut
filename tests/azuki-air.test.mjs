// The thin air of the red planet and its day: the numbers, what a parachute does in it, a landing from an orbit
// through it and the way up again.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {preset} from '../dist/catalog.js';
import {Flight} from '../dist/core.js';
import {AZUKI, MOON, PRIMARY} from '../dist/bodies.js';
import {atmosphere, bodyAir} from '../dist/planet.js';
import {parachuteBlocker} from '../dist/recovery.js';
import {pointUnit} from '../dist/surface-point.js';
import {surfaceVelocity} from '../dist/surface-frame.js';
import {bodyState} from '../dist/celestial.js';
import {RocketLanding} from '../dist/rocket-landing.js';
import {AscentSession} from '../dist/ascent-session.js';
import {CANYON} from '../dist/azuki-ground.js';
import {levelNear, steepness, tooSteep} from '../dist/terrain.js';
import {flyLanding, orbit} from './fixtures/landing.mjs';

test('Each body has its own air, and home keeps the one it had', () => {
  assert.equal(bodyAir(MOON, 0).density, 0);
  for (const h of [0, 3000, 25000, 69000]) assert.deepEqual(bodyAir(PRIMARY, h), atmosphere(h));
  const ground = bodyAir(AZUKI, 4500);
  assert.ok(Math.abs(ground.pressure - 1200) < 2);
  assert.ok(ground.density > 0.028 && ground.density < 0.031, String(ground.density));
  assert.ok(ground.soundSpeed > 220 && ground.soundSpeed < 240);
  // Twice as dense on the floor of the canyon.
  assert.ok(bodyAir(AZUKI, 0).density / ground.density > 1.9);
  // Nothing burns in it; it thins out all the way and ends.
  assert.equal(ground.oxygen, 0);
  assert.equal(atmosphere(0).oxygen, atmosphere(0).density);
  let last = Infinity;
  for (let h = 0; h <= 45000; h += 250) {
    const {density} = bodyAir(AZUKI, h);
    assert.ok(density < last && density >= 0, 'thinner at ' + h);
    last = density;
  }
  assert.equal(bodyAir(AZUKI, 45000).density, 0);
});
test('A parachute opens faster in thin air, and at home as before', () => {
  const falling = (speed, density) => parachuteBlocker({altitude: 1000, speed, vertical: -speed, density});
  assert.equal(falling(249, atmosphere(1000).density) || 'opens', 'opens');
  assert.equal(falling(251, atmosphere(1000).density), '速度250 m/s以上');
  assert.equal(falling(400, bodyAir(AZUKI, 1000).density), '');
  assert.match(falling(460, bodyAir(AZUKI, 1000).density), /450 m/);
  assert.equal(falling(100, 0), '大気不足');
});
test('The landing is planned from any circle, and a steep target is moved to level ground', () => {
  const f = new Flight(preset('moonlander'), 'orbit', 1000);
  for (const height of [60000, 300000, 1000000, 3000000]) {
    orbit(f, AZUKI, height);
    const {plan} = RocketLanding.plan(f, {target: null, touchdown: 0.7});
    assert.ok(plan.forecast.speed < 1 && plan.forecast.lowest > 5, String(height));
    assert.ok(plan.forecast.deltaV < 1100, height + ': ' + plan.forecast.deltaV);
    assert.ok(steepness(plan.goal.unit, AZUKI) < Math.tan(0.08), 'level where it comes down');
  }
  // The wall of the great canyon, somewhere on the way north from its middle.
  const north = new T.Vector3(...CANYON.pole),
    wall = Array.from({length: 400}, (_, i) =>
      new T.Vector3(...CANYON.middle).addScaledVector(north, i * 0.0008).normalize()
    ).find(u => steepness(u, AZUKI) > Math.tan(0.35));
  assert.ok(wall && tooSteep(wall, AZUKI));
  const level = levelNear(wall, AZUKI, 8000);
  assert.ok(steepness(level, AZUKI) < steepness(wall, AZUKI) / 2);
  assert.equal(levelNear(wall, MOON), wall);
});
test('Its ground turns once in six and a half hours', () => {
  const at = bodyState(AZUKI, 0),
    v = surfaceVelocity(at.position.clone().add(new T.Vector3(0, AZUKI.radius, 0)), 0, AZUKI).sub(
      at.velocity
    );
  assert.ok(Math.abs(v.length() - (2 * Math.PI * AZUKI.radius) / 23400) < 1e-6 && v.z > 0);
});
test('A lander comes down through the air to its target for less than on a ball without it, and flies up again', () => {
  const f = new Flight(preset('moonlander'), 'orbit', 1000);
  orbit(f, AZUKI, AZUKI.guide.start);
  const landing = new RocketLanding();
  const target = {body: 'azuki', latitude: 0, longitude: 20};
  // (A steep one would be moved to level ground beside it.)
  assert.ok(!tooSteep(pointUnit(target), AZUKI));
  landing.start(f, {target, touchdown: 0.7});
  const r = flyLanding(f, landing);
  assert.equal(r.state, 'complete', r.message);
  assert.ok(!r.broken && r.touch < 2 && r.tilt < 10, JSON.stringify(r));
  assert.ok(r.from(target) < 60 && !landing.diverted, 'from the target: ' + r.from(target));
  // To stop from a circle without air takes the 933 m/s it goes over the ground, and the fall besides.
  assert.ok(landing.spent < 933, String(landing.spent));
  const up = new AscentSession(),
    mass = f.stats.mass;
  up.start(f);
  let q = 0;
  for (let i = 0; i < 1200 * 120 && up.owner && f.orbit.periapsis < AZUKI.atmosphereTop; i++) {
    up.step(f, 1 / 120);
    f.step(1 / 120);
    q = Math.max(q, (f.telemetry.atmosphere.density * f.telemetry.surfaceSpeed ** 2) / 2);
  }
  assert.ok(f.orbit.stable && f.orbit.bodyId === 'azuki', up.message);
  assert.ok(q < 6000, 'gently through the air: ' + q);
  assert.ok(f.stats.mass < mass && !f.failureEvents.length);
});
