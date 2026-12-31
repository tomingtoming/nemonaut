// What a turn to each SAS direction would take from the attitude of this moment: the angle, the seconds and
// the electricity against what is left. For the tooltips of the direction buttons; steers nothing.
import * as T from 'three';
import {angularAcceleration, attitudeAuthority, turnCharge, turnTimeLeft} from './attitude-authority.js';
import {inAirAsAircraft} from './attitude-state.js';
import {spec} from './catalog.js';
import {centerOfMass} from './center-of-mass.js';
import {instrumentForward} from './command-frame.js';
import type {Flight} from './core.js';
import {maneuverDirection} from './maneuver-node.js';
import {navDirections} from './navigation.js';
import {formatDuration} from './orbit-plan.js';
import {powerTotals} from './power.js';
import {relativeState} from './relative-navigation.js';
import {worldReading} from './world-target.js';
/** Where the SAS points the nose in `mode`; null for a direction this moment does not have. */
function direction(f: Flight, mode: string): T.Vector3 | null {
  if (mode === 'relativePrograde')
    return relativeState(f, f.navigationTarget)?.braking?.clone().negate() ?? null;
  if (mode === 'maneuver') return f.maneuver ? maneuverDirection(f.maneuver) : null;
  if (mode === 'target')
    return relativeState(f, f.navigationTarget)?.direction ?? worldReading(f)?.direction ?? null;
  if (mode === 'relativeRetrograde') return relativeState(f, f.navigationTarget)?.braking ?? null;
  const all = navDirections(centerOfMass(f), f.vel, f.universalTime, f.navigationFrame);
  for (const [name, way] of Object.entries(all)) if (name === mode && way instanceof T.Vector3) return way;
  return null;
}
/** The turn to every mode asked for, as a line each; '' where there is nothing to say (no wheels, in the air as an aircraft, on the ground). */
export function sasTurnTips(f: Flight, modes: readonly string[]): string[] {
  const torque = f.reactionEnabled
    ? f.parts.reduce((sum, p) => sum + (p.reactionEnabled === false ? 0 : (spec(p).reactionTorque ?? 0)), 0)
    : 0;
  if (!torque || f.landed || f.telemetry.groundContact || inAirAsAircraft(f)) return modes.map(() => '');
  const a = angularAcceleration(attitudeAuthority(f.parts, {fuel: f.fuel, rcs: f.rcsEnabled})),
    acceleration = Math.min(a.x, a.z),
    nose = instrumentForward(f.rocketAxes, f.instrumentRotation).applyQuaternion(f.q),
    {stored, capacity} = powerTotals(f.parts, f.charge),
    generation = f.telemetry.power?.generation ?? 0;
  return modes.map(mode => {
    const to = direction(f, mode);
    if (!to?.lengthSq()) return '';
    const angle = (nose.angleTo(to) * 180) / Math.PI;
    if (angle < 1) return '向きはもう合っています';
    const seconds = turnTimeLeft(angle, 0, acceleration),
      charge = turnCharge(angle, acceleration, torque);
    return (
      '今の向きから ' +
      Math.round(angle) +
      '° · 約' +
      (seconds < 99.5 ? Math.round(seconds) + '秒' : formatDuration(seconds)) +
      (capacity
        ? ' · 約' +
          Math.max(1, Math.round(charge)) +
          ' EC（残り ' +
          Math.floor(stored) +
          ' EC' +
          (charge * 1.15 > stored + generation * seconds ? '：足りず途中で止まります' : '') +
          '）'
        : '')
    );
  });
}
