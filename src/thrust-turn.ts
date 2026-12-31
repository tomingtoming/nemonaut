// Turning a craft with a weak burn: its lit engines swivel, so a little thrust steers it when the reaction
// wheels have no electricity. What such a turn takes and costs, at the lowest throttle that is quick enough:
// the seconds grow with one over the root of the thrust, the Δv with its root, so less thrust costs less.
// Flown with Trident, Luna Expedition and Pioneer Heavy over 15°, 90° and 170° at 1, 2 and 5% on an empty
// battery (tests/thrust-turn.test.mjs). Pure: no DOM, no state; steers nothing.
import * as T from 'three';
import {angularAcceleration, attitudeAuthority, tooWeak, turnTimeLeft} from './attitude-authority.js';
import {spec} from './catalog.js';
import type {Flight} from './core.js';
import {engineMaxThrust, solidBurning} from './resources.js';
const DEG = 180 / Math.PI;
/** Seconds before the ignition from which a hand-started turn makes sense: earlier it moves the orbit under the plan. */
export const TURN_EARLIEST = 60;
/** The longest such turn (s): the automatic burn's warp ends 90 s before the ignition (maneuver-warp.ts). */
export const TURN_LONGEST = 70;
/** Seconds such a turn may take when the ignition is `wait` seconds away: the later, the stronger the push. */
export const turnWithin = (wait: number): number => Math.min(TURN_LONGEST, Math.max(30, wait - 3));
/** The nose is on its direction and still enough to stay there until the ignition: degrees, and degrees a second. */
export const TURNED_ANGLE = 1,
  TURNED_RATE = 0.1;
/** Rest (s) between the end of the turn and the ignition. */
const SETTLE = 5;
export interface ThrustTurn {
  /** 0–1: the lowest throttle that turns the craft in time. */
  throttle: number;
  seconds: number;
  /** m/s spent; most of it counts for the plan, which takes any thrust off what is left of it. */
  deltaV: number;
}
/** How fast the nose turns, °/s: without the rotation about the length, which moves no direction. */
export function noseRate(f: Pick<Flight, 'q' | 'omega' | 'rocketAxes'>): number {
  const w = f.omega.clone().applyQuaternion(f.q.clone().invert());
  return (f.rocketAxes ? Math.hypot(w.x, w.z) : w.length()) * DEG;
}
/** What turning the nose by `angle` degrees with a weak burn takes; null when no lit engine steers this craft. */
export function thrustTurn(f: Flight, angle: number, within = TURN_LONGEST): ThrustTurn | null {
  if (!f.started || solidBurning(f)) return null;
  const full = new Map(
    f.parts
      .filter(
        p =>
          spec(p).thrustMedium === 'independent' &&
          f.active.has(p.id) &&
          p.fuelEnabled !== false &&
          !!f.networks.network.get(p.id)?.tanks.some(t => (f.fuel.get(t.id) ?? 0) > 0.001)
      )
      .map(p => [p.id, engineMaxThrust(p)] as const)
  );
  if (!full.size) return null;
  // The authority is proportional to the thrust: worked out once.
  const a = angularAcceleration(attitudeAuthority(f.parts, {fuel: f.fuel, thrust: full, wheels: 0})),
    strength = Math.min(a.x, a.z),
    rate = noseRate(f),
    push = [...full.values()].reduce((sum, n) => sum + n, 0) / f.stats.mass;
  if (tooWeak(strength * 0.2)) return null;
  let found: ThrustTurn | null = null;
  for (const throttle of [0.01, 0.02, 0.03, 0.05, 0.1, 0.2]) {
    if (tooWeak(strength * throttle)) continue;
    // A short turn lasts a little longer than the estimate: it creeps in until the rate is gone.
    // A craft that tumbles is stopped first.
    const seconds =
      turnTimeLeft(angle, 0, strength * throttle, false) * 1.05 + 4 + rate / (strength * throttle);
    found = {throttle, seconds, deltaV: push * throttle * seconds};
    if (seconds <= within) break;
  }
  return found;
}
/** Seconds before the ignition at which the automatic burn begins this turn. */
export const turnLead = (turn: ThrustTurn): number => turn.seconds + SETTLE;
export const throttleText = (turn: ThrustTurn): string => Math.round(turn.throttle * 100) + '%';
export const costText = (turn: ThrustTurn): string => '約' + Math.max(1, Math.round(turn.deltaV)) + ' m/s';
/** '（1%・約5 m/s）' behind the words 弱い噴射: the push of the turn and its cost; without it while the turn is on. */
export const pushText = (turn: ThrustTurn, cost = true): string =>
  '（' + [throttleText(turn), ...(cost ? [costText(turn)] : [])].join('・') + '）';
