// The angles at which a wing or a fin stands in the hall, as its window shows and sets them. Pure.
import * as T from 'three';
import type {FlightPart} from './core.js';

export interface WingAngles {
  /** The tip up from level (rad). */
  dihedral: number;
  /** The leading edge turned about the span from the craft's long axis (rad): up on a wing, and to the side on a fin. */
  incidence: number;
  /** The chord runs along the hall: a wing or a tail of an aircraft, not a fin of a standing rocket. */
  lying: boolean;
  /** +1 or -1: which way about the span a turn raises the incidence. */
  raise: 1 | -1;
}
export function wingAngles(p: Pick<FlightPart, 'r'>): WingAngles {
  const q = new T.Quaternion().setFromEuler(new T.Euler(...p.r)),
    span = new T.Vector3(1, 0, 0).applyQuaternion(q),
    chord = new T.Vector3(0, 1, 0).applyQuaternion(q),
    lying = Math.abs(chord.y) < 0.7,
    // The hall's axis the chord looks along, seen square to the span.
    along = new T.Vector3(
      Math.abs(chord.x) > Math.abs(chord.z) ? Math.sign(chord.x) : 0,
      0,
      Math.abs(chord.x) > Math.abs(chord.z) ? 0 : Math.sign(chord.z) || 1
    ).projectOnPlane(span);
  const lift = span.clone().cross(chord),
    // Up; on an upright fin, where neither side is up, toward its own upper side.
    raise = Math.abs(lift.y) < 0.02 ? 1 : lift.y > 0 ? 1 : -1;
  let incidence = Math.asin(T.MathUtils.clamp(chord.y, -1, 1));
  if (lying && along.lengthSq() > 0.05) {
    along.normalize();
    incidence = Math.atan2(chord.dot(span.clone().cross(along)), chord.dot(along)) * raise;
  }
  return {dihedral: Math.asin(T.MathUtils.clamp(span.y, -1, 1)), incidence, lying, raise};
}
