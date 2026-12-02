// Pitch command of a hand-flown departure: nothing until `rotate` seconds, then hold the nose
// `attitude` degrees above the horizon. A fixed full pull would zoom a clean aircraft into a stall.
import * as T from 'three';
import {bodyUp} from '../../dist/celestial.js';

export function departurePitch(f, t, {rotate = 10, attitude = 12} = {}) {
  if (t < rotate) return 0;
  const angle =
      (Math.asin(new T.Vector3(0, 0, 1).applyQuaternion(f.q).dot(bodyUp(f.pos, f.universalTime))) * 180) /
      Math.PI,
    rate = (-f.omega.clone().applyQuaternion(f.q.clone().invert()).x * 180) / Math.PI;
  return T.MathUtils.clamp((angle - attitude) * 0.2 + rate * 0.12, -1, 1);
}
