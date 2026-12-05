// Angle-of-attack protection, as a fly-by-wire aircraft has it: while SAS (or an autopilot) flies the
// craft, the pitch command is eased off as the main wing nears its stall, so full stick holds the wing a
// few degrees below the stall instead of stalling it. With SAS off the pilot flies the raw elevators and
// can stall the craft.
import * as T from 'three';
import {PARTS} from './catalog.js';
import {partRotation, SURFACE_STALL_ANGLE, type AeroPart} from './aero.js';

const DEGREE = Math.PI / 180;
/** The highest angle of attack the protection lets the main wing reach: 3° under the stall. */
export const AOA_LIMIT = SURFACE_STALL_ANGLE - 3 * DEGREE;
/**
 * Below this the command is untouched; from here to the limit the pitch authority eases to nothing. A
 * wider band (6°) left an autopilot holding the wing at 10° too little elevator to hold it there: the
 * Swift and the Albatross sank into the ground short of the runway on the game's return.
 */
export const AOA_SOFT = AOA_LIMIT - 2 * DEGREE;
/** Look-ahead (s) on the pitch rate: the elevators move at about 1.6 rad/s, so they need warning. */
const LEAD = 0.8;

/**
 * The surfaces the protection watches: the level wing parts without a control axis (the wing itself,
 * not its ailerons or the tailplane's elevators), or every level surface when the craft has no such part.
 */
export function mainWings<P extends AeroPart>(parts: readonly P[]): P[] {
  const level = parts.filter(p => {
    if (!PARTS[p.type].wing) return false;
    return Math.abs(new T.Vector3(0, 0, 1).applyQuaternion(partRotation(p)).y) > 0.7;
  });
  const fixed = level.filter(p => !PARTS[p.type].controlAxis);
  if (!fixed.length) return level;
  // The largest fixed surfaces: a tailplane stands behind a wing of more area.
  const largest = Math.max(...fixed.map(p => PARTS[p.type].wing ?? 0));
  return fixed.filter(p => (PARTS[p.type].wing ?? 0) > largest * 0.6);
}
/**
 * The highest angle of attack (rad, nose up positive) among `wings` for the air flowing past the craft
 * at `velocity` (craft frame, the craft's motion through the air), measured as the wing loads measure it:
 * in the plane across the span, from the chord, with the incidence included.
 */
export function wingAngleOfAttack(wings: readonly AeroPart[], velocity: T.Vector3): number {
  let highest = -Infinity;
  for (const p of wings) {
    const q = partRotation(p),
      span = new T.Vector3(1, 0, 0).applyQuaternion(q),
      normal = new T.Vector3(0, 0, 1).applyQuaternion(q),
      chord = new T.Vector3(0, 1, 0).applyQuaternion(q),
      flow = velocity.clone().addScaledVector(span, -velocity.dot(span)),
      alpha = Math.atan2(-flow.dot(normal), flow.dot(chord));
    // Lift acts along the normal: a panel turned over (its normal down) lifts up at negative alpha.
    highest = Math.max(highest, normal.y < 0 ? -alpha : alpha);
  }
  return highest;
}
/**
 * The pitch command (negative pulls the nose up) limited for the wing's angle of attack `aoa` and the
 * nose-up pitch rate `rate` (rad/s); `limit` is the nose-up limit, lower than AOA_LIMIT with flaps out. Below AOA_SOFT nothing changes; from there the nose-up authority
 * eases linearly to none at AOA_LIMIT and past it the command pushes the nose down. The same holds for a
 * negative angle of attack and nose-down commands.
 */
export function protectPitch(command: number, aoa: number, rate: number, limit = AOA_LIMIT): number {
  const predicted = aoa + rate * LEAD,
    band = AOA_LIMIT - AOA_SOFT,
    up = T.MathUtils.clamp((limit - predicted) / band, -1, 1),
    down = T.MathUtils.clamp((AOA_LIMIT + predicted) / band, -1, 1);
  return T.MathUtils.clamp(command, -up, down);
}
