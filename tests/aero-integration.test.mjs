import assert from 'node:assert/strict';
import test from 'node:test';
import golden from './golden/aero-integration.json' with {type: 'json'};
import {Euler, Quaternion, Vector3} from 'three';
import {hungHigh} from './fixtures/high-cargo.mjs';
import {surfaceForce} from '../tools/golden/wing-reference.mjs';
import {wingLoads} from '../dist/wing-loads.js';
import {Flight} from '../dist/core.js';
import {preset, PARTS} from '../dist/catalog.js';
import {bodyUp} from '../dist/celestial.js';
import {surfaceVelocity, surfaceAngularVelocity} from '../dist/surface-frame.js';
import {deorbitPlan} from '../dist/deorbit-plan.js';
import {finiteBurnPreview} from '../dist/finite-burn.js';

test('batched wing loads preserve mixed media, part order and previous reads on resize', () => {
  // Air at rest and in subsonic, transonic and supersonic flow, and water (no compressibility).
  const rows = [
    [0, 340, 20],
    [1.225, 340, 21],
    [500, Infinity, 22],
    [1000, Infinity, 23],
    [1.225, 340, 290],
    [0.4, 300, 330],
    [0.4, 300, 420],
    [0.2, 295, 900]
  ].map(([medium, soundSpeed, speed], i) => ({
    orientation: new Quaternion().setFromEuler(new Euler(0.03 * i, 0.6, -0.2)),
    velocity: new Vector3(2, speed, 3),
    angle: (i % 4) * 0.16,
    area: PARTS.wing.wing,
    aspect: 3 + (i % 4),
    medium,
    soundSpeed,
    thickness: 0.04 + 0.02 * (i % 5),
    // Every other row with flaps or spoilers out, across the shifted stall and past it.
    section:
      i % 2
        ? {
            camber: (i % 4 === 3 ? -1 : 1) * (0.3 + 0.2 * (i % 3)),
            stallShift: (-1 - i) * (Math.PI / 180),
            extraDrag: 0.02 * i,
            liftShare: i % 3 ? 1 : 0.4
          }
        : undefined
  }));
  const loads = wingLoads(rows);
  assert.deepEqual(wingLoads([]), []);
  wingLoads([...rows, ...rows].reverse());
  assert.equal(loads.length, rows.length);
  rows.forEach((row, i) => {
    const reference = surfaceForce(
      {type: 'wing'},
      row.orientation,
      row.velocity,
      row.medium,
      row.soundSpeed,
      row.angle,
      row.aspect,
      row.thickness,
      row.section
    );
    assert.equal(loads[i].stalled, reference.stalled);
    assert.ok(Math.abs(loads[i].alpha - reference.alpha) < 1e-12);
    assert.ok(Math.abs(loads[i].cl - reference.cl) < 1e-12);
    assert.ok(loads[i].force.distanceTo(reference.force) <= 1e-8 + reference.force.length() * 1e-10);
  });
  // A missing speed of sound is an error, not silently subsonic flight.
  const [missing] = wingLoads([{...rows[1], soundSpeed: undefined}]);
  assert.ok(Number.isNaN(missing.force.x));
});

function flightLoads(kind, localFlow, fuel, parts = preset(kind)) {
  for (const p of parts) if (PARTS[p.type].fuel) p.fuelLoad = fuel;
  const flight = new Flight(parts, 'runway', 161700);
  try {
    flight.pos.addScaledVector(bodyUp(flight.pos, flight.universalTime), 800);
    const com = flight.stats.com.clone().applyQuaternion(flight.q).add(flight.pos);
    flight.vel
      .copy(surfaceVelocity(com, flight.universalTime))
      .add(new Vector3(...localFlow).applyQuaternion(flight.q));
    flight.omega.copy(surfaceAngularVelocity()).add(new Vector3(0.04, -0.06, 0.1).applyQuaternion(flight.q));
    flight.sas = false;
    // No reaction wheels: the only pure torque left is the body's aerodynamic moment.
    flight.reactionEnabled = false;
    // The runway sets an airliner's trimmable stabilizer before the taxi; these loads are recorded untrimmed.
    flight.stabilizer = flight.stabilizerTarget = 0;
    // Observe forces at the physics boundary; only the body's drag and lift act at the COM of these
    // unpowered airborne craft, with the body's moment about it.
    const loads = [],
      torques = [],
      original = flight.body.addForceAtPoint.bind(flight.body),
      originalTorque = flight.body.addTorque.bind(flight.body),
      inverse = flight.q.clone().invert();
    flight.body.addForceAtPoint = (force, point, wake) => {
      if (force.lengthSq() > 0)
        loads.push({force: force.clone().applyQuaternion(inverse), point: point.clone()});
      return original(force, point, wake);
    };
    flight.body.addTorque = (torque, wake) => {
      torques.push(new Vector3(torque.x, torque.y, torque.z).applyQuaternion(inverse));
      return originalTorque(torque, wake);
    };
    flight.step(1 / 120, {pitch: 0.45, roll: -0.55, yaw: 0.3});
    assert.equal(flight.telemetry.contacts, 0);
    assert.equal(flight.telemetry.engineForce.length(), 0);
    const center = com.clone().sub(flight.physicsOrigin);
    const centerLoads = loads.filter(load => load.point.distanceTo(center) < 1e-7);
    assert.equal(centerLoads.length, 1);
    const body = centerLoads[0];
    const surfaces = loads.filter(load => load !== body);
    assert.equal(surfaces.length, parts.filter(p => PARTS[p.type].wing).length);
    const force = new Vector3(),
      moment = new Vector3();
    for (const wing of surfaces) {
      force.add(wing.force);
      moment.add(wing.point.clone().sub(body.point).applyQuaternion(inverse).cross(wing.force));
    }
    assert.ok(torques.length <= 1);
    const torque = torques[0] ?? new Vector3();
    return {
      body: body.force.toArray(),
      torque: torque.toArray(),
      // The applied moment: the wings' about the centre of mass and the pure torques.
      total: moment.clone().add(torque).toArray(),
      wings: force.toArray(),
      moment: moment.toArray(),
      appliedMoment: flight.telemetry.torque.clone().applyQuaternion(inverse).toArray(),
      stalled: flight.telemetry.stallCount
    };
  } finally {
    flight.dispose();
  }
}

function returnForecast() {
  const f = new Flight(preset('returner'), 'orbit');
  try {
    f.stageNext();
    f.stageNext();
    const com = f.stats.com.clone().applyQuaternion(f.q).add(f.pos);
    const plan = deorbitPlan(com, f.vel, 0, {delay: 360});
    const result = finiteBurnPreview(f, plan.preview.impulse, 360, {throttle: 0.01, step: 0.1});
    assert.equal(result.atmospheric, true);
    return {periapsis: result.orbit.periapsis, cutoff: result.endTime};
  } finally {
    f.dispose();
  }
}
const scenarios = {
  small: () => flightLoads('plane', [3, -5, 80], 1),
  stalled: () => flightLoads('plane', [-9, -40, 75], 0.5),
  transport: () =>
    // As recorded: before its cargo moved to a rack at the front of the bay.
    flightLoads('transport-cargo', [2, -6, 75], 0.5, hungHigh())
};
for (const [name, run] of Object.entries(scenarios)) {
  test('airframe loads and wing moments: ' + name, () => {
    const actual = run(),
      expected = golden[name];
    assert.equal(actual.stalled, expected.stalled);
    for (const field of ['body', 'torque', 'wings', 'moment']) {
      for (const [axis, value] of actual[field].entries()) {
        const ref = expected[field][axis];
        assert.ok(
          Math.abs(value - ref) <= 0.1 + Math.abs(ref) * 1e-4,
          name + ' ' + field + ' axis ' + axis + ': ' + value + ' vs ' + ref
        );
      }
    }
    assert.ok(new Vector3(...actual.total).distanceTo(new Vector3(...actual.appliedMoment)) < 1e-5);
  });
}
test('atmospheric finite-burn prediction retains its cutoff and periapsis', () => {
  const actual = returnForecast();
  assert.ok(Math.abs(actual.periapsis - golden.forecast.periapsis) < 1);
  assert.ok(Math.abs(actual.cutoff - golden.forecast.cutoff) < 0.01);
});
