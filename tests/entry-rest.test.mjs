// How a capsule meets the air: every craft's instruments look along the craft, and behind an open heat shield it turns
// that to the wind by itself, swinging less and less.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {createBodyAerodynamics} from '../dist/body-drag.js';
import {PARTS, part, preset, spec} from '../dist/catalog.js';
import {centerOfMass} from '../dist/center-of-mass.js';
import {instrumentForward} from '../dist/command-frame.js';
import {Flight} from '../dist/core.js';
import {examples} from '../dist/examples.js';
import {surfaceRelativeVelocity} from '../dist/surface-frame.js';

const DEG = 180 / Math.PI,
  up = new T.Vector3(0, 1, 0),
  commanded = Object.keys(examples).filter(k => preset(k).some(p => spec(p).control)),
  /** What rolls, swims or takes off from a runway lies level; all else stands on its end. */
  level = k => ['runway', 'water'].includes(examples[k][3]) || preset(k).some(p => spec(p).wheel),
  axis = k => (level(k) ? new T.Vector3(0, 0, 1) : up.clone());
test('the instruments of every sample look along the craft', () => {
  for (const kind of commanded) {
    const f = new Flight(preset(kind), 'orbit');
    try {
      const nose = instrumentForward(f.rocketAxes, f.instrumentRotation);
      assert.ok(nose.angleTo(axis(kind)) * DEG < 1, `${kind}: ${nose.toArray()}`);
    } finally {
      f.dispose();
    }
  }
});
test('SAS prograde and retrograde end with the craft itself on its path', () => {
  for (const kind of commanded.filter(k => !level(k)))
    for (const [mode, way] of [
      ['prograde', 1],
      ['retrograde', -1]
    ]) {
      const f = new Flight(preset(kind), 'orbit');
      try {
        f.started = true;
        f.sas = f.rcsEnabled = true;
        f.sasMode = mode;
        let off = 180;
        for (let i = 0; i < 240 * 30 && !(off < 2 && f.omega.length() < 0.01); i++) {
          f.step(1 / 30, {});
          off =
            up.clone().applyQuaternion(f.q).angleTo(f.orbit.relativeVelocity.clone().multiplyScalar(way)) *
            DEG;
        }
        assert.ok(off < 3, `${kind} ${mode}: ${off}`);
      } finally {
        f.dispose();
      }
    }
});
/** The capsules of the game as they come down: what hangs on the pod but its nose cover and its shield is gone. */
const pod = (type, ring = false) => {
  const c = part(type, [0, 0, 0]),
    shield = part('heatShieldSmall', [0, -0.75, 0], [0, 0, 0], c.id);
  return [
    c,
    part('capsuleNose', [0, 0.85, 0], [0, 0, 0], c.id),
    shield,
    ...(ring ? [part('capsuleRing', [0, -0.92, 0], [0, 0, 0], shield.id)] : [])
  ];
};
const CAPSULES = {
  capsule: () => pod('capsule'),
  'capsule with its ring': () => pod('capsule', true),
  'wide capsule': () => pod('capsuleWide'),
  'Entry Lab': () => preset('reentry'),
  'deep probe': () => {
    const c = part('probeDeep', [0, 0, 0]);
    return [
      c,
      part('parachute', [0, 0.75, 0], [0, 0, 0], c.id),
      part('heatShieldSmall', [0, -0.65, 0], [0, 0, 0], c.id)
    ];
  }
};
/** Falls in without a hand on it, its nose `start` degrees off its way; the swing (degrees off the shield) by height. */
function fall(parts, start, dt) {
  const f = new Flight(parts, 'entry'),
    way = () => surfaceRelativeVelocity(centerOfMass(f), f.vel, f.universalTime),
    side = new T.Vector3(1, 0, 0).cross(way()).normalize(),
    swing = new Map();
  try {
    f.sas = false;
    f.q.setFromUnitVectors(
      up,
      way()
        .normalize()
        .applyAxisAngle(side, start / DEG)
    );
    f.omega.set(0, 0, 0);
    while (f.orbit === undefined || f.orbit.altitude > 14000) {
      f.step(dt, {});
      const km = Math.floor(f.orbit.altitude / 1000),
        off = 180 - up.clone().applyQuaternion(f.q).angleTo(way()) * DEG;
      swing.set(km, Math.max(swing.get(km) ?? 0, off));
      assert.ok(!f.crashed && f.time < 400);
    }
    return swing;
  } finally {
    f.dispose();
  }
}
test('left alone a capsule settles heat shield first as the air thickens, from any attitude', () => {
  for (const [name, make] of Object.entries(CAPSULES))
    for (const start of [0, 60, 90, 135]) {
      const swing = fall(make(), start, 1 / 60),
        at = km => swing.get(km);
      assert.ok(at(36) < 0.8 * Math.max(...swing.values()), `${name} from ${start}: ${at(36)} at 36 km`);
      assert.ok(at(24) < 12 && at(18) < 4, `${name} from ${start}: ${at(24)} at 24 km, ${at(18)} at 18 km`);
    }
});
test('the swing dies away alike at every step rate', () => {
  const [a, b] = [1 / 60, 1 / 240].map(dt => fall(pod('capsule'), 90, dt));
  for (const km of [40, 36, 32])
    assert.ok(Math.abs(a.get(km) - b.get(km)) < 6, `${km} km: ${a.get(km)}, ${b.get(km)}`);
});
test('no other craft is touched by it: with a stage under the shield, with wings, long, wide or without a shield', () => {
  const rest = parts => {
    const a = createBodyAerodynamics(parts);
    try {
      return a.shield;
    } finally {
      a.dispose();
    }
  };
  for (const kind of commanded) {
    const own = rest(preset(kind));
    assert.equal(!!own, ['reentry', 'recovery'].includes(kind), kind);
  }
  assert.ok(rest(pod('capsule')) && rest(pod('capsule', true)));
  const [c, ...more] = pod('capsule'),
    on = (type, at) => [c, ...more, part(type, at, [0, 0, 0], c.id)];
  assert.equal(rest(on('tank', [0, -2, 0])), null, 'a stage below');
  assert.equal(rest(on('fin', [0.9, 0, 0])), null, 'a wing');
  assert.equal(rest(on('tank', [0, 3, 0])), null, 'too long');
  assert.equal(rest(on('tank', [2, 0.5, 0])), null, 'too wide');
  assert.equal(rest([c]), null, 'no shield');
  assert.ok(PARTS.capsule.control);
});
