// How a craft built standing up stands on the launch pad: a quarter turn from how it stood in the workshop, so
// that its right side faces east and the key that turns the nose right leans it toward the sea, as in KSP.
// Applied once, at the departure (launch-fleet.ts); a craft of an older save keeps the attitude it was saved in.
import * as T from 'three';
import {PARTS} from './catalog.js';
import {partCenter, partRotation, type AeroPart} from './aero.js';
import {instrumentForward} from './command-frame.js';
import {bodyUp} from './celestial.js';
import {centerOfMass} from './center-of-mass.js';
import type {Flight} from './core.js';
import {boxCorners} from './part-frame.js';
import {surfaceVelocity} from './surface-frame.js';
/** A nose within this many degrees of straight up belongs to a craft that stands, a rocket. */
const STANDS = 45;
/** Metres a wheel may end above the lowest point and still carry the craft. */
const REST = 0.1;
/** Whether the lowest things of the craft are wheels: it drives off the pad, it does not lift off it. */
function onWheels(parts: readonly AeroPart[]): boolean {
  const low = (p: AeroPart) => {
    const q = partRotation(p);
    return partCenter(p).y + Math.min(...boxCorners(PARTS[p.type].size).map(c => c.applyQuaternion(q).y));
  };
  const floor = Math.min(...parts.map(low));
  return parts.some(p => PARTS[p.type].wheel && low(p) < floor + REST);
}
/** Whether this departure is a rocket on the launch pad: nose up, not on wheels, whatever its parts are. */
export function standsOnPad(
  f: Pick<Flight, 'environment' | 'parts' | 'rocketAxes' | 'instrumentRotation'>
): boolean {
  return (
    f.environment === 'land' &&
    instrumentForward(f.rocketAxes, f.instrumentRotation).y > Math.cos((STANDS * Math.PI) / 180) &&
    !onWheels(f.parts)
  );
}
/** Turns a craft just made for the launch pad a quarter turn there, if it is a rocket. */
export function turnToEast(f: Flight): void {
  if (!standsOnPad(f)) return;
  f.q
    .premultiply(new T.Quaternion().setFromAxisAngle(bodyUp(f.pos, f.universalTime), Math.PI / 2))
    .normalize();
  // The SAS holds the attitude the craft was made in.
  f.holdQ = f.q.clone();
  f.vel.copy(surfaceVelocity(centerOfMass(f), f.universalTime));
}
