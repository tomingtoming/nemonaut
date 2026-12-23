import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {hungHigh} from './fixtures/high-cargo.mjs';
import {Flight} from '../dist/core.js';
import {preset, part} from '../dist/catalog.js';
import {fleet} from '../dist/fleet.js';
import {PRIMARY, bodyUp} from '../dist/celestial.js';
import {setPartAction} from '../dist/part-actions.js';
import {setGear} from '../dist/landing-gear.js';
import {containingCargoBay} from '../dist/cargo-access.js';
import {cargoDrop, cargoDropText, cargoDropWarns, readyDrop, releasableCargo} from '../dist/cargo-drop.js';
import {fixedToInertial, launchSiteOrientation, surfaceVelocity} from '../dist/surface-frame.js';
/** The cargo aircraft in the air at `speed`, doors open, at about its level attitude. */
function airborne(parts, speed, {gear = false, climb = 0, roll = 0} = {}) {
  const f = new Flight(parts, 'runway', 161700);
  f.stageNext();
  f.throttle = 0.35;
  const at = fixedToInertial(
      new T.Vector3(0, PRIMARY.radius + 800, 4000).applyQuaternion(launchSiteOrientation('runway')),
      f.universalTime
    ),
    up = bodyUp(at, f.universalTime),
    east = new T.Vector3(1, 0, 0).cross(up).normalize(),
    pitch = Math.max(-1, (1.8 * 109 * 109) / (speed * speed) - 0.3) + (climb / speed) * 57.3;
  f.q
    .setFromRotationMatrix(new T.Matrix4().makeBasis(up.clone().cross(east).normalize(), up, east))
    .multiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(1, 0, 0), (-pitch * Math.PI) / 180))
    .multiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 0, 1), (roll * Math.PI) / 180));
  f.holdQ = f.q.clone();
  f.pos.copy(at).sub(f.stats.com.clone().applyQuaternion(f.q));
  f.vel.copy(surfaceVelocity(at, f.universalTime)).addScaledVector(east, speed).addScaledVector(up, climb);
  f.step(1 / 120);
  if (!gear) setGear(f, false);
  assert.equal(setPartAction(f, f.parts.find(p => p.type === 'cargoBay').id, 'cargoOpen', true), true);
  for (let i = 0; i < 60; i++) f.step(1 / 120);
  return f;
}
/** Lets the cargo go and flies on: the failures of the fleet. */
function drop(f) {
  const [ring] = releasableCargo(f);
  f.decouplePart(ring);
  for (let i = 0; i < 4 * 120; i++) f.step(1 / 120);
  return fleet(f).flatMap(v => v.failureEvents ?? []);
}
for (const [label, speed, options] of [
  ['level at 107 m/s', 107, {}],
  ['with the gear down', 107, {gear: true}],
  ['slow', 85, {}],
  ['in a climb', 104, {climb: 10}],
  ['in a descent', 120, {climb: -10}],
  ['at 130 m/s', 130, {}],
  ['at 180 m/s', 180, {}],
  ['in a bank', 150, {roll: 30}]
])
  test(`the cargo transport drops its probe without a scratch: ${label}`, () => {
    const f = airborne(preset('transport-cargo'), speed, options);
    try {
      const told = readyDrop(f);
      assert.equal(told.hits, null);
      assert.match(cargoDropText(told), /当たらずに/);
      const parts = f.parts.length;
      assert.deepEqual(drop(f), []);
      assert.equal(f.parts.length, parts - 5);
      assert.equal(readyDrop(f), null, 'nothing left to let go');
    } finally {
      f.dispose();
    }
  });
test('cargo that hung high under the ceiling only brushes the folded wheels, and is told so', () => {
  const f = airborne(hungHigh(), 107),
    down = airborne(hungHigh(), 107, {gear: true});
  try {
    const told = readyDrop(f);
    assert.equal(told.hits, null);
    assert.equal(told.foldedGear, true);
    assert.match(cargoDropText(told), /軽く当たります.*脚を下ろす/);
    assert.equal(cargoDropWarns(told), false);
    // Up to v23 the wind blew it into the wall behind the bay and the tail broke off.
    assert.deepEqual(drop(f), []);
    assert.match(cargoDropText(readyDrop(down)), /当たらずに/);
    assert.deepEqual(drop(down), []);
  } finally {
    f.dispose();
    down.dispose();
  }
});
/** A flat payload, two metres wide, on the bay's rear mount: wider than the gap between the folded wheels. */
function flat() {
  const parts = hungHigh(),
    bay = parts.find(p => p.type === 'cargoBay'),
    ring = parts.find(p => p.type === 'decoupler'),
    cargo = new Set([ring.id]);
  for (const p of parts) if (cargo.has(p.parent)) cargo.add(p.id);
  const add = (type, y, parent) => {
    const p = part(type, [0, y, -3], [Math.PI, 0, 0], parent);
    kept.push(p);
    return p.id;
  };
  const kept = parts.filter(p => !cargo.has(p.id)),
    mount = add('decoupler', 7.19, bay.id),
    plate = add('deckPanel', 7.03, mount),
    probe = add('probe', 6.78, plate);
  add('battery', 6.43, probe);
  return kept;
}
test('cargo that would break on the folded gear is told beforehand, whatever the speed, and gear down clears it', () => {
  const f = airborne(flat(), 150),
    down = airborne(flat(), 107, {gear: true});
  try {
    const told = readyDrop(f);
    assert.ok(told.hits);
    assert.equal(told.clearUpTo, null);
    assert.match(cargoDropText(told), /に当たります · 脚を下ろす/);
    assert.equal(cargoDropWarns(told), true);
    assert.ok(drop(f).some(e => e.type === 'maingearLarge' && e.speed > 9));
    assert.equal(readyDrop(down).hits, null);
    assert.deepEqual(drop(down), []);
  } finally {
    f.dispose();
    down.dispose();
  }
});
test('in a banked turn the cargo falls towards the belly, and is told so', () => {
  const f = airborne(preset('transport-cargo'), 107, {roll: -35});
  try {
    assert.match(cargoDropText(readyDrop(f)), /当たらずに/);
    assert.deepEqual(drop(f), []);
  } finally {
    f.dispose();
  }
});
test('cargo with wings gets no promise', () => {
  const drop = {hits: null, touches: null, foldedGear: false, winged: true, clearUpTo: 100};
  assert.match(cargoDropText(drop), /翼のある積荷/);
  assert.equal(cargoDropWarns(drop), true);
});
test('no word about the wind in space, on the ground or behind closed doors', () => {
  const lab = new Flight(preset('cargo-lab'), 'orbit'),
    parked = new Flight(preset('transport-cargo'), 'runway');
  try {
    lab.stageNext();
    assert.equal(readyDrop(lab), null, 'closed');
    setPartAction(lab, lab.parts.find(p => p.type === 'cargoBay').id, 'cargoOpen', true);
    assert.equal(releasableCargo(lab).length, 1);
    assert.equal(readyDrop(lab), null, 'no air');
    parked.stageNext();
    parked.brake = true;
    setPartAction(parked, parked.parts.find(p => p.type === 'cargoBay').id, 'cargoOpen', true);
    for (let i = 0; i < 120; i++) parked.step(1 / 120);
    const ring = releasableCargo(parked)[0];
    assert.ok(
      containingCargoBay(
        parked.parts,
        parked.parts.find(p => p.id === ring)
      )
    );
    assert.equal(cargoDrop(parked, ring), null, 'on the ground');
    // And let go there it lands on the runway whole.
    parked.decouplePart(ring);
    for (let i = 0; i < 3 * 120; i++) parked.step(1 / 120);
    assert.deepEqual(
      fleet(parked).flatMap(v => v.failureEvents ?? []),
      []
    );
  } finally {
    lab.dispose();
    parked.dispose();
  }
});
