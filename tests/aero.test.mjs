import {surfaceAngularVelocity, surfaceVelocity} from '../dist/surface-frame.js';
import {bodyUp} from '../dist/celestial.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {PARTS, preset, part} from '../dist/catalog.js';
import {Flight, statistics} from '../dist/core.js';
import {surfaceForce, partRotation, aeroPoint, controlDeflection, neutralPoint} from '../dist/aero.js';
import {atmosphere} from '../dist/planet.js';
import {bodyDrag, createBodyAerodynamics} from '../dist/body-drag.js';
// The static margin with the body's lift and moment, gear as given.
function stabilityWithBody(parts, com, gearDeployed = false) {
  const body = createBodyAerodynamics(parts, gearDeployed);
  try {
    return neutralPoint(parts, com, (flow, density, sound) =>
      bodyDrag(body, new T.Quaternion(), flow, density, sound, com)
    );
  } finally {
    body.dispose();
  }
}
// Flight below Mach 0.6, where the surfaces' drag does not depend on the Mach number.
const SOUND = atmosphere(0).soundSpeed;
const run = (f, s, input = {}) => {
  for (let i = 0; i < s * 120; i++) f.step(1 / 120, input);
};
test('Aircraft uses one steerable nose wheel, two main wheels, and separate controls', () => {
  const p = preset('plane');
  assert.equal(p.filter(x => x.type === 'nosegear').length, 1);
  assert.equal(p.filter(x => x.type === 'maingear').length, 2);
  for (const t of ['elevator', 'aileron', 'rudder']) assert.ok(p.some(x => x.type === t));
  assert.ok(p.filter(x => x.type === 'wing').every(x => !PARTS[x.type].controlAxis));
});
test('Aerodynamic authority vanishes at rest and in vacuum and scales with speed squared', () => {
  const p = part('elevator'),
    q = new T.Quaternion(),
    v = new T.Vector3(0, 50, 0);
  assert.equal(surfaceForce(p, q, new T.Vector3(), 1.225, SOUND, 0.2).force.length(), 0);
  assert.equal(surfaceForce(p, q, v, 0, SOUND, 0.2).force.length(), 0);
  const a = surfaceForce(p, q, v, 1.225, SOUND, 0.1).force.length(),
    b = surfaceForce(p, q, v.clone().multiplyScalar(2), 1.225, SOUND, 0.1).force.length();
  assert.ok(Math.abs(b / a - 4) < 1e-8);
});
test('Post-stall lift drops instead of remaining at the clamped maximum', () => {
  const p = part('wing'),
    q = new T.Quaternion(),
    v = new T.Vector3(0, 80, 0);
  const peak = surfaceForce(p, q, v, 1.225, SOUND, 0.25),
    stall = surfaceForce(p, q, v, 1.225, SOUND, 0.8);
  assert.equal(stall.stalled, true);
  assert.ok(Math.abs(stall.cl) < Math.abs(peak.cl));
});
test('Aileron commands generate opposite vertical forces at left/right wings', () => {
  const ps = preset('plane'),
    com = statistics(ps).com;
  const fs = ps
    .filter(p => p.type === 'aileron')
    .map(
      p =>
        surfaceForce(
          p,
          partRotation(p),
          new T.Vector3(0, 0, 80),
          1.225,
          SOUND,
          controlDeflection(p, com, {roll: 1})
        ).force.y
    );
  assert.ok(fs[0] * fs[1] < 0);
});
test('Elevator and rudder produce commanded moments about the actual COM', () => {
  const ps = preset('plane'),
    com = statistics(ps).com;
  for (const [type, axis, component] of [
    ['elevator', 'pitch', 'x'],
    ['rudder', 'yaw', 'y']
  ]) {
    let moment = 0;
    for (const p of ps.filter(p => p.type === type)) {
      const a = controlDeflection(p, com, {[axis]: 1}),
        f = surfaceForce(p, partRotation(p), new T.Vector3(0, 0, 80), 1.225, SOUND, a).force;
      moment += aeroPoint(p).sub(com).cross(f)[component];
    }
    assert.ok(moment > 100, `${type}: ${moment}`);
  }
});
test('Aircraft cockpit alone cannot rotate through fictitious control torque', () => {
  const p = part('cockpit');
  const f = new Flight([p], 'runway');
  f.pos.y = 100;
  f.sas = false;
  f.stageNext();
  run(f, 1, {pitch: 1, yaw: 1, roll: 1});
  assert.ok(f.omega.clone().sub(surfaceAngularVelocity()).length() < 1e-6);
  f.dispose();
});
test('Fuel use moves COM and Rapier mass follows the assembled mass', () => {
  const p = preset('plane'),
    f = new Flight(p, 'runway');
  const full = statistics(p, 1),
    empty = statistics(p, 0);
  assert.ok(full.com.distanceTo(empty.com) > 0.1);
  f.fuelRatio = 0.3;
  f.step(1 / 120);
  assert.ok(Math.abs(f.body.mass() - statistics(p, 0.3).mass) < 0.02);
  const c = f.body.localCom();
  assert.ok(new T.Vector3(c.x, c.y, c.z).distanceTo(statistics(p, 0.3).com) < 0.002);
  f.dispose();
});
function pitchDerivative(ps) {
  const com = statistics(ps).com;
  const torque = a => {
    const q = new T.Quaternion().setFromAxisAngle(new T.Vector3(1, 0, 0), -a);
    let sum = 0;
    for (const p of ps) {
      if (!PARTS[p.type].wing) continue;
      const f = surfaceForce(
        p,
        q.clone().multiply(partRotation(p)),
        new T.Vector3(0, 0, 80),
        1.225,
        SOUND
      ).force;
      sum += aeroPoint(p).sub(com).applyQuaternion(q).cross(f).x;
    }
    return sum;
  };
  return (torque(0.01) - torque(-0.01)) / 0.02;
}
test('Moving CG behind aerodynamic center reverses pitch restoring tendency', () => {
  const stable = preset('plane'),
    aft = structuredClone(stable);
  aft.find(p => p.type === 'tank').p[2] = -3;
  assert.ok(pitchDerivative(stable) > 0);
  assert.ok(pitchDerivative(aft) < 0);
  // The preset's own margin awaits its re-fit to the downwash and the body's lift (todo test below): here
  // only that moving the centre of mass aft takes the margin away.
  const margin = parts => stabilityWithBody(parts, statistics(parts).com).staticMargin;
  assert.ok(margin(aft) < margin(stable) - 0.5);
  assert.ok(margin(aft) < 0);
});
test("the workshop static margin puts the neutral point where the flight's pitching moment stops changing", () => {
  for (const kind of ['plane', 'plane-large', 'transport']) {
    const parts = preset(kind),
      stats = statistics(parts),
      // The flight starts on the runway with its gear down.
      stability = stabilityWithBody(parts, stats.com, true),
      chord = Math.max(
        ...parts.filter(p => PARTS[p.type].wing && /wing/i.test(p.type)).map(p => PARTS[p.type].chord)
      );
    // The craft at 80 m/s, controls neutral and untrimmed, at two angles of attack: one step each.
    const sample = degrees => {
      const f = new Flight(structuredClone(parts), 'runway', 161700);
      try {
        f.sas = false;
        f.trim = 0;
        const center = f.pos.clone().add(stats.com.clone().applyQuaternion(f.q));
        const up = bodyUp(center, f.universalTime);
        center.addScaledVector(up, 1000);
        const forward = new T.Vector3(0, 0, 1).applyQuaternion(f.q),
          path = forward.clone().addScaledVector(up, -forward.dot(up)).normalize(),
          right = up.clone().cross(path);
        // Level along the runway heading, then nose up about the craft's own pitch axis.
        f.q.setFromRotationMatrix(new T.Matrix4().makeBasis(right, up, path));
        f.q.multiply(
          new T.Quaternion().setFromAxisAngle(new T.Vector3(1, 0, 0), -T.MathUtils.degToRad(degrees))
        );
        f.pos.copy(center).sub(stats.com.clone().applyQuaternion(f.q));
        f.vel.copy(surfaceVelocity(center, f.universalTime)).addScaledVector(path, 80);
        f.omega.copy(surfaceAngularVelocity());
        f.step(1 / 120, {});
        return {
          moment: f.telemetry.torque.clone().applyQuaternion(f.q.clone().invert()).x,
          lift: f.telemetry.force.dot(up)
        };
      } finally {
        f.dispose();
      }
    };
    const [low, high] = [1, 3].map(sample),
      margin = (high.moment - low.moment) / (high.lift - low.lift) / chord;
    assert.ok(
      Math.abs(stability.staticMargin - margin) < 0.01,
      kind + ' ' + stability.staticMargin + ' vs ' + margin
    );
    assert.ok(Math.abs(stability.center.z - (stats.com.z - margin * chord)) < 0.01 * chord);
  }
});
test('the Swift, the Albatross and the airliner are statically stable', () => {
  for (const kind of ['plane', 'plane-large', 'transport']) {
    const parts = preset(kind),
      margin = stabilityWithBody(parts, statistics(parts).com).staticMargin;
    assert.ok(margin > 0.1, kind + ' ' + margin);
  }
});
test('Moving tail closer to CG reduces elevator moment arm', () => {
  const ps = preset('plane'),
    com = statistics(ps).com,
    p = ps.find(p => p.type === 'elevator'),
    near = structuredClone(p);
  near.p[2] = com.z - 0.3;
  const moment = x =>
    Math.abs(
      aeroPoint(x)
        .sub(com)
        .cross(surfaceForce(x, partRotation(x), new T.Vector3(0, 0, 80), 1.225, SOUND, 0.15).force).x
    );
  assert.ok(moment(p) > moment(near) * 3);
});
test('Airframe layout changes Rapier rotational inertia', () => {
  const a = preset('plane'),
    b = structuredClone(a);
  for (const p of b) if (p.type === 'maingear') p.p[0] *= 3;
  const f = new Flight(a, 'runway'),
    g = new Flight(b, 'runway');
  const i = f.body.principalInertia(),
    j = g.body.principalInertia();
  assert.ok(Math.abs(i.x + i.y + i.z - j.x - j.y - j.z) > 100);
  f.dispose();
  g.dispose();
});
