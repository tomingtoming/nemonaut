import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {wingAngles} from '../dist/wing-angles.js';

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
