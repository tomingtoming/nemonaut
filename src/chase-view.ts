// The view from behind for a craft that drives, sails or flies forward: which way is ahead of it, where the
// camera stands for that (V, and the view a flight starts with), and how the view stays with the ground while
// the planet turns under a parked craft. A rocket has no such way: its views are in camera-up.ts and
// body-view.ts. No scene, no DOM.
import {Vector3, type Quaternion} from 'three';
import {partRotation} from './aero.js';
import {spec} from './catalog.js';
import {instrumentForward} from './command-frame.js';
import {bodyUp} from './celestial.js';
import {surfaceOrientation, surfaceRelativeVelocity} from './surface-frame.js';
import type {Flight} from './core.js';
type Chased = Pick<
  Flight,
  'rocketAxes' | 'instrumentRotation' | 'q' | 'pos' | 'vel' | 'parts' | 'universalTime' | 'driveEnabled'
> & {landed?: boolean; telemetry: {groundContact?: boolean}};
/** A nose steeper than this (sine of its angle over the level) shows no way ahead. */
const STEEP = 0.94,
  /** Its movement over the ground (m/s) then does, from here on. */
  MOVING = 5;
/** A craft that goes by its wheels and has no wings. */
export const onRoad = (f: Chased): boolean =>
  !f.rocketAxes && f.parts.some(p => spec(p).poweredWheel) && !f.parts.some(p => spec(p).wing);
const onGround = (f: Chased): boolean => !!f.landed || !!f.telemetry.groundContact;
/** The level direction the craft is flown in (a unit vector), null for a rocket and for a craft that stands on its tail. */
export function wayAhead(f: Chased): Vector3 | null {
  const up = bodyUp(f.pos, f.universalTime),
    level = (v: Vector3) => v.addScaledVector(up, -v.dot(up));
  if (f.rocketAxes) {
    // A rover flown from a capsule: its instruments look up, its wheels say where W drives it.
    const wheel = f.driveEnabled ? f.parts.find(p => spec(p).poweredWheel) : undefined;
    if (!wheel || !onGround(f)) return null;
    const ahead = new Vector3(1, 0, 0).applyQuaternion(partRotation(wheel)).applyQuaternion(f.q).cross(up);
    return ahead.lengthSq() > 0.1 ? ahead.normalize() : null;
  }
  const nose = instrumentForward(false, f.instrumentRotation).applyQuaternion(f.q);
  if (Math.abs(nose.dot(up)) < STEEP) return level(nose).normalize();
  const over = level(surfaceRelativeVelocity(f.pos, f.vel, f.universalTime));
  return over.length() > MOVING ? over.normalize() : null;
}
/** Degrees over the level behind a craft on land or in the air, and on the water, where the view follows a shallow dive. */
const OVER = 14,
  OVER_WATER = 7,
  /** Behind a car: over its roof the road is seen. And so many times farther off than any other craft of its size. */
  OVER_CAR = 19,
  CAR_AWAY = 1.7;
/** The way from the craft to the camera behind it, which looks past the craft where it is going. */
export function chaseOffset(
  distance: number,
  up: Vector3,
  ahead: Vector3,
  /** True: on the water. */
  on: boolean | 'road' = false
): Vector3 {
  const over = ((on === 'road' ? OVER_CAR : on ? OVER_WATER : OVER) * Math.PI) / 180;
  return ahead
    .clone()
    .multiplyScalar(-Math.cos(over))
    .addScaledVector(up, Math.sin(over))
    .multiplyScalar(on === 'road' ? CAR_AWAY * distance : distance);
}
/** How far (rad, about the up of the place) a car on its wheels has turned since it was last looked at: the view behind it turns with it. */
export function roadTurn(f: Chased, was: Vector3 | null): {ahead: Vector3 | null; turn: number} {
  const ahead = onRoad(f) && onGround(f) ? wayAhead(f) : null;
  if (!ahead || !was) return {ahead, turn: 0};
  const up = bodyUp(f.pos, f.universalTime),
    turn = Math.atan2(was.clone().cross(ahead).dot(up), was.dot(ahead));
  // (Turned over, or set down elsewhere: no drive turns it so.)
  return {ahead, turn: Math.abs(turn) < 0.5 ? turn : 0};
}
/** How far the ground under the craft has turned in `seconds`, for a view that stands on it; null: the view keeps its place among the stars. */
export function groundTurn(f: Chased & Pick<Flight, 'orbit'>, seconds: number): Quaternion | null {
  const o = f.orbit;
  if (!o || !(seconds > 0)) return null;
  return onGround(f) || (!f.rocketAxes && o.altitude < o.body.atmosphereTop)
    ? surfaceOrientation(seconds, o.body)
    : null;
}
