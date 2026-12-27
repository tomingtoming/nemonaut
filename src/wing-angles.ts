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

/**
 * The turn (in the hall's frame, about the root) that changes a wing's angles by so much (rad) and each of them alone: a wing
 * that toes in or out would else change its incidence with every degree of dihedral.
 */
export function wingTurn(
  p: Pick<FlightPart, 'r'>,
  {dihedral = 0, incidence = 0}: {dihedral?: number; incidence?: number}
): T.Quaternion {
  const start = new T.Quaternion().setFromEuler(new T.Euler(...p.r)),
    from = wingAngles(p),
    turn = new T.Quaternion(),
    // Upright, the tip has no higher to go: there each turn is about the wing's own axis, once.
    steps = Math.abs(from.dihedral) > 1.05 || !from.lying ? 1 : 5;
  let [up, nose] = [dihedral, incidence];
  for (let i = 0; i < steps; i++) {
    const q = turn.clone().multiply(start),
      e = new T.Euler().setFromQuaternion(q),
      {raise} = wingAngles({r: [e.x, e.y, e.z]}),
      span = new T.Vector3(1, 0, 0).applyQuaternion(q),
      chord = new T.Vector3(0, 1, 0).applyQuaternion(q),
      // Of the two ways round the chord, the one that lifts the tip.
      lift = Math.sign(chord.clone().cross(span).y) || 1;
    turn
      .premultiply(new T.Quaternion().setFromAxisAngle(span, nose * raise))
      .premultiply(new T.Quaternion().setFromAxisAngle(chord, up * lift));
    const now = new T.Euler().setFromQuaternion(turn.clone().multiply(start)),
      at = wingAngles({r: [now.x, now.y, now.z]});
    up = from.dihedral + dihedral - at.dihedral;
    nose = from.incidence + incidence - at.incidence;
    if (Math.abs(up) + Math.abs(nose) < 1e-7) break;
  }
  return turn;
}
