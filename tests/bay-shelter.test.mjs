import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {Flight} from '../dist/core.js';
import {preset, part, PARTS} from '../dist/catalog.js';
import {fleet} from '../dist/fleet.js';
import {PRIMARY, bodyUp} from '../dist/celestial.js';
import {fixedToInertial, launchSiteOrientation, surfaceVelocity} from '../dist/surface-frame.js';
import {bayShelter, bayShelters, cargoHolds, holdAir, stillness} from '../dist/bay-shelter.js';
import {setPartAction} from '../dist/part-actions.js';
import {setGear} from '../dist/landing-gear.js';
import {releasableCargo} from '../dist/cargo-drop.js';
import {saveFlight, loadFlight} from '../dist/flight-save.js';
const near = (a, b, e, m) => assert.ok(Math.abs(a - b) <= e, `${m ?? ''} ${a} vs ${b}`);
/** The cargo aircraft at `speed` with its doors open, `altitude` above the runway's sea level. */
function airborne(speed, altitude = 800) {
  const f = new Flight(preset('transport-cargo'), 'runway', 161700),
    at = fixedToInertial(
      new T.Vector3(0, PRIMARY.radius + altitude, 4000).applyQuaternion(launchSiteOrientation('runway')),
      f.universalTime
    ),
    up = bodyUp(at, f.universalTime),
    east = new T.Vector3(1, 0, 0).cross(up).normalize();
  f.stageNext();
  f.throttle = 0.35;
  f.q
    .setFromRotationMatrix(new T.Matrix4().makeBasis(up.clone().cross(east).normalize(), up, east))
    .multiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(1, 0, 0), -0.025));
  f.holdQ = f.q.clone();
  f.pos.copy(at).sub(f.stats.com.clone().applyQuaternion(f.q));
  f.vel.copy(surfaceVelocity(at, f.universalTime)).addScaledVector(east, speed);
  f.step(1 / 120);
  setGear(f, false);
  doors(f, true);
  for (let i = 0; i < 30; i++) f.step(1 / 120);
  return f;
}
const doors = (f, open) => setPartAction(f, f.parts.find(p => p.type === 'cargoBay').id, 'cargoOpen', open);
/** Where the cargo is, in the carrier's axes. */
const seen = (c, f) =>
  c.pos
    .clone()
    .add(c.stats.com.clone().applyQuaternion(c.q))
    .sub(f.pos)
    .applyQuaternion(f.q.clone().invert());
test('the air in a hold is the carrier’s own; an end open to the wind lets it blow along the bay', () => {
  const motion = new T.Vector3(3, 4, 100),
    axis = new T.Vector3(0, 0, 1);
  assert.deepEqual(holdAir(motion, axis, [1, 0]).toArray(), [3, 4, 100], 'closed in front');
  assert.deepEqual(holdAir(motion, axis, [0, 1]).toArray(), [3, 4, 0], 'open in front');
  assert.deepEqual(holdAir(motion.clone().negate(), axis, [0, 1]).toArray(), [-3, -4, -100], 'backwards');
  // The dynamic pressure left over is the share outside.
  for (const share of [0, 0.25, 0.5, 1]) near((1 - stillness(share)) ** 2, 1 - share, 1e-12);
  const [transport] = cargoHolds(preset('transport-cargo')),
    bare = part('cargoBay', [0, 0, 0]),
    [pipe] = cargoHolds([bare]);
  assert.deepEqual(transport.closed, [1, 1], 'the fuselage stands before both ends');
  assert.deepEqual(pipe.closed, [0, 0]);
  assert.deepEqual(cargoHolds(preset('plane')), []);
});
test('cargo let go in the open bay feels still air, and the wind by its share outside', () => {
  const f = airborne(120);
  try {
    assert.equal(bayShelters(fleet(f)), null, 'one craft');
    f.decouplePart(releasableCargo(f)[0]);
    const c = f.detached[0],
      start = seen(c, f);
    assert.deepEqual([...bayShelter(c, f).shares.values()], [1, 1, 1, 1, 1]);
    assert.equal(bayShelter(f, c), null, 'the cargo shelters nobody');
    f.step(1 / 120);
    // Nothing but the residue of its 0.5 m/s through the hold's air.
    assert.ok(c.telemetry.force.length() < 1, String(c.telemetry.force.length()));
    let last = 1,
      between = 0;
    for (let i = 0; i < 480; i++) {
      const held = bayShelter(c, f)?.shares,
        share = held ? [...held.values()].reduce((a, b) => a + b, 0) / c.parts.length : 0;
      // It leaves once and does not flicker.
      assert.ok(share <= last + 0.02, `${share} after ${last}`);
      if (share > 0.05 && share < 0.95) between++;
      // In still air it only falls: no drift aft (25 m/s² before the bay sheltered it).
      if (share === 1) assert.ok(Math.abs(seen(c, f).z - start.z) < 0.5);
      last = share;
      f.step(1 / 120);
    }
    assert.equal(last, 0);
    assert.ok(between > 10, `faded in over ${between} steps`);
    assert.ok(seen(c, f).z < -50, 'and the wind has it outside');
    assert.equal(bayShelters(fleet(f)), null);
    assert.deepEqual(
      fleet(f).flatMap(v => v.failureEvents),
      []
    );
  } finally {
    f.dispose();
  }
});
test('cargo loose behind shut doors rides along in flight', () => {
  const f = airborne(120);
  try {
    f.decouplePart(releasableCargo(f)[0]);
    assert.equal(doors(f, false), true);
    const c = f.detached[0];
    for (let i = 0; i < 6 * 120; i++) f.step(1 / 120);
    assert.deepEqual(
      fleet(f).flatMap(v => v.failureEvents),
      []
    );
    assert.deepEqual([...bayShelter(c, f).shares.values()], [1, 1, 1, 1, 1]);
    assert.ok(Math.abs(seen(c, f).z - 3) < 0.5);
  } finally {
    f.dispose();
  }
});
test('the hold’s air turns with the carrier', () => {
  const f = airborne(120);
  try {
    f.decouplePart(releasableCargo(f)[0]);
    const c = f.detached[0],
      s = bayShelter(c, f),
      id = c.parts[0].id,
      a = new T.Vector3(0, 6, 0).applyQuaternion(f.q).add(f.pos),
      b = new T.Vector3(0, 6, 3).applyQuaternion(f.q).add(f.pos),
      apart = s.part(id, b).sub(s.part(id, a));
    f.omega.add(new T.Vector3(0.2, 0, 0).applyQuaternion(f.q));
    const turned = bayShelter(c, f),
      now = turned.part(id, b).sub(turned.part(id, a)),
      expected = new T.Vector3(0.2, 0, 0).cross(new T.Vector3(0, 0, 3)).applyQuaternion(f.q);
    assert.ok(now.sub(apart).distanceTo(expected) < 1e-9);
  } finally {
    f.dispose();
  }
});
test('no shelter in space, beside the bay or under the hull', () => {
  const lab = new Flight(preset('cargo-lab'), 'orbit'),
    f = airborne(120);
  try {
    lab.stageNext();
    doors(lab, true);
    lab.decouplePart(releasableCargo(lab)[0]);
    assert.ok(bayShelter(lab.detached[0], lab), 'it stands in the bay');
    assert.equal(bayShelters(fleet(lab)), null, 'where no wind blows');
    f.decouplePart(releasableCargo(f)[0]);
    const c = f.detached[0],
      home = c.pos.clone();
    for (const [x, y] of [
      [0, -8],
      [9, 0],
      [0, 9]
    ]) {
      c.pos.copy(home).add(new T.Vector3(x, y, 0).applyQuaternion(f.q));
      assert.equal(bayShelter(c, f), null, `${x}, ${y}`);
    }
  } finally {
    lab.dispose();
    f.dispose();
  }
});
test('a flight saved while its cargo falls through the bay goes on the same', () => {
  const f = airborne(120);
  let g;
  try {
    f.decouplePart(releasableCargo(f)[0]);
    for (let i = 0; i < 40; i++) f.step(1 / 120);
    g = loadFlight(saveFlight(f));
    for (let i = 0; i < 60; i++) {
      f.step(1 / 120);
      g.step(1 / 120);
    }
    assert.ok(f.detached[0].pos.distanceTo(g.detached[0].pos) < 1e-5);
  } finally {
    f.dispose();
    g?.dispose();
  }
});
test('the shelter covers the whole hold of the catalogue part', () => {
  const [hold] = cargoHolds([part('cargoBay', [0, 0, 0])]);
  assert.equal(hold.radius * 2, PARTS.cargoBay.size[0]);
  assert.equal(hold.half * 2, PARTS.cargoBay.size[1]);
});
