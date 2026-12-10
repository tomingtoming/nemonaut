import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {landingFixture} from '../tools/landing-profile.mjs';
import {landingTrim, planLandingTrim} from '../dist/landing-trim.js';
import {bodyUp, bodyGravity, bodyAltitude} from '../dist/celestial.js';
import {surfaceVelocity, surfaceAngularVelocity} from '../dist/surface-frame.js';
import {compassFrame} from '../dist/navigation.js';
import {controlDeflection} from '../dist/aero.js';
import {stabilizerDeflection, STABILIZER_NOSE_UP} from '../dist/stabilizer-trim.js';
import {atmosphere} from '../dist/planet.js';
const rad = Math.PI / 180;
for (const kind of ['plane', 'plane-large', 'transport-cargo'])
  test(`${kind} static trim agrees with the live force and moment calculation`, () => {
    const f = landingFixture({kind, fuelLoad: 0.5, offset: 0});
    try {
      const center = f.pos.clone().add(f.stats.com.clone().applyQuaternion(f.q)),
        up = bodyUp(center, f.universalTime),
        east = compassFrame(center, f.universalTime).east;
      const density = atmosphere(bodyAltitude(center, f.universalTime)).density,
        gravity = bodyGravity(center, f.universalTime).length();
      const trim = landingTrim(f, {speed: 90, density, gravity});
      assert.ok(trim);
      assert.ok(Math.abs(trim.pitchCommand) < 0.8);
      assert.ok(Math.abs(trim.liftError) < 1);
      assert.ok(Math.abs(trim.pitchTorque) < 1);
      const pitch = (trim.alpha - 3) * rad,
        forward = east.clone().multiplyScalar(Math.cos(pitch)).addScaledVector(up, Math.sin(pitch)),
        right = up.clone().cross(east).normalize();
      f.q.setFromRotationMatrix(
        new T.Matrix4().makeBasis(right, forward.clone().cross(right).normalize(), forward)
      );
      const inverse = f.q.clone().invert();
      f.pos.copy(center).sub(f.stats.com.clone().applyQuaternion(f.q));
      f.vel
        .copy(surfaceVelocity(center, f.universalTime))
        .addScaledVector(east, 90 * Math.cos(-3 * rad))
        .addScaledVector(up, 90 * Math.sin(-3 * rad));
      f.omega.copy(surfaceAngularVelocity());
      f.throttle = trim.throttle;
      f.sas = false;
      f.reactionEnabled = false;
      f.rcsEnabled = false;
      // An airliner trims with its stabilizer (stabilizer-trim.ts), the elevators at neutral.
      f.stabilizer = f.stabilizerTarget = trim.stabilizer ?? 0;
      const byId = new Map(f.parts.map(p => [p.id, p]));
      for (const p of f.parts)
        f.deflections.set(
          p.id,
          controlDeflection(p, f.stats.com, {pitch: trim.pitchCommand}) +
            stabilizerDeflection(p, byId, f.stabilizer)
        );
      const weight = f.stats.mass * gravity;
      f.step(1 / 120, {pitch: trim.pitchCommand});
      assert.ok(
        Math.abs(f.telemetry.force.dot(up) - weight) < weight * 0.001,
        'vertical force must balance weight'
      );
      assert.ok(
        Math.abs(f.telemetry.force.dot(east)) < weight * 0.001,
        'horizontal force must balance at constant speed'
      );
      assert.ok(
        Math.abs(f.telemetry.torque.clone().applyQuaternion(inverse).x) < weight * f.stats.aero.chord * 0.001,
        'pitch moment must be balanced'
      );
    } finally {
      f.dispose();
    }
  });
test('light cargo trims at its lift-only speed on the stabilizer alone; without elevators not at all', () => {
  const f = landingFixture({kind: 'transport-cargo', fuelLoad: 0.25});
  try {
    // The trimmable stabilizer trims with the elevators at neutral. With the 9 m stabilizer (tail volume
    // 0.22) it reached its nose-up stop below 57 m/s and the elevators took the rest; the full-size tail
    // (transportTailplane, tail volume 0.84) trims 54 m/s at about -2°, far from the stop, and 70 m/s
    // near 0°.
    const slow = landingTrim(f, {speed: 54}),
      trimmed = landingTrim(f, {speed: 70});
    assert.ok(slow.stabilizer > STABILIZER_NOSE_UP + 6 && slow.pitchCommand === 0, JSON.stringify(slow));
    assert.ok(trimmed.stabilizer > slow.stabilizer && trimmed.pitchCommand === 0, JSON.stringify(trimmed));
    for (const p of f.parts) p.controlEnabled = false;
    assert.equal(landingTrim(f, {speed: 70}), null);
  } finally {
    f.dispose();
  }
});
test('planning preserves live state and refuses an aircraft without pitch control', () => {
  const f = landingFixture({kind: 'transport-cargo', fuelLoad: 0.25});
  const snapshot = () =>
    JSON.stringify({
      parts: f.parts,
      fuel: [...f.fuel],
      pos: f.pos.toArray(),
      vel: f.vel.toArray(),
      q: f.q.toArray(),
      throttle: f.throttle,
      time: f.universalTime
    });
  try {
    const before = snapshot(),
      plan = planLandingTrim(f);
    // 48.3 m/s on flaps 3 at 90 t with the full-size tail (it trims the flaps without the stabilizer stop).
    assert.ok(plan && plan.speed > 45 && plan.speed < 90, String(plan?.speed));
    assert.equal(snapshot(), before);
    assert.ok(Math.abs(plan.pitchCommand) < 0.8);
    assert.ok(plan.throttle > 0 && plan.throttle < 1);
    for (const p of f.parts) p.controlEnabled = false;
    assert.equal(planLandingTrim(f), null);
  } finally {
    f.dispose();
  }
});
