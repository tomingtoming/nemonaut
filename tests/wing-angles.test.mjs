import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {wingAngles, wingTurn} from '../dist/wing-angles.js';

const turned = (r, axis, angle) => {
  const e = new T.Euler().setFromQuaternion(
    new T.Quaternion()
      .setFromAxisAngle(axis, angle)
      .multiply(new T.Quaternion().setFromEuler(new T.Euler(...r)))
  );
  return [e.x, e.y, e.z];
};
test('a turn about the span shows as just that angle, on a wing, a canted fin and an upright one', () => {
  for (const tilt of [0, 5, 45, 72, 90])
    for (const side of [1, -1]) {
      // Chord along +Z; the span out to one side, its tip raised by `tilt`.
      const flat = side > 0 ? [Math.PI / 2, 0, 0] : [-Math.PI / 2, 0, Math.PI],
        base = turned(flat, new T.Vector3(0, 0, 1), (side * tilt * Math.PI) / 180),
        q = new T.Quaternion().setFromEuler(new T.Euler(...base)),
        span = new T.Vector3(1, 0, 0).applyQuaternion(q),
        was = wingAngles({r: base});
      assert.ok(Math.abs(was.incidence) < 1e-6, 'none at first');
      assert.ok(Math.abs((was.dihedral * 180) / Math.PI - tilt) < 1e-3, `${tilt} ${side}`);
      for (const degrees of [-4, 2, 8]) {
        const now = wingAngles({r: turned(base, span, (degrees * was.raise * Math.PI) / 180)});
        assert.ok(Math.abs((now.incidence * 180) / Math.PI - degrees) < 1e-3, `${tilt} ${side} ${degrees}`);
      }
    }
});
test('dihedral and incidence do not move each other, also on a wing that toes in or out', () => {
  const degrees = v => (v * 180) / Math.PI;
  for (const side of [1, -1])
    for (const toe of [-4, 0, 3]) {
      const flat = side > 0 ? [Math.PI / 2, 0, 0] : [-Math.PI / 2, 0, Math.PI],
        toed = turned(flat, new T.Vector3(0, 1, 0), (toe * Math.PI) / 180),
        apply = (r, change) => {
          const e = new T.Euler().setFromQuaternion(
            wingTurn({r}, change).multiply(new T.Quaternion().setFromEuler(new T.Euler(...r)))
          );
          return [e.x, e.y, e.z];
        },
        set = apply(toed, {incidence: (2.5 * Math.PI) / 180}),
        up = apply(set, {dihedral: (5 * Math.PI) / 180}),
        back = apply(up, {incidence: (-1 * Math.PI) / 180});
      assert.ok(Math.abs(degrees(wingAngles({r: up}).incidence) - 2.5) < 1e-3, `${side} ${toe}`);
      assert.ok(Math.abs(degrees(wingAngles({r: up}).dihedral) - 5) < 1e-3, `${side} ${toe}`);
      assert.ok(Math.abs(degrees(wingAngles({r: back}).dihedral) - 5) < 1e-3, `${side} ${toe}`);
      assert.ok(Math.abs(degrees(wingAngles({r: back}).incidence) - 1.5) < 1e-3, `${side} ${toe}`);
    }
});
