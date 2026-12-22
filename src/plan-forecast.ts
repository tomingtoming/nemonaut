// Where a fixed plan really leads: the present orbit plus the Δv left on it, burnt when it would be burnt now
// (KSP keeps the node on the orbit being flown), and whether that orbit is still the one the plan was made
// for. The core takes every engine thrust off the plan's remaining Δv as a vector, at any time and in any
// direction (maneuver-node.ts advanceManeuver): a turning burn shortens the Δv left without bringing the
// planned orbit nearer. So the vessel's orbit is compared with what the plan would have made of it so far.
// Pure: no DOM, no state.
import * as T from 'three';
import {coastDrift} from './coast-orbit.js';
import {advanceCelestialOrbit, bodyOrbitState, type OrbitState} from './celestial.js';
import {terminalBurnThrottle} from './maneuver-thrust-profile.js';
import {maneuverUntouched, type ManeuverNodeRecord} from './maneuver-node.js';

/** The time a node's burn is centred on. */
export const planMidTime = (node: ManeuverNodeRecord): number =>
  node.capture?.midTime ?? node.returnPlan?.midTime ?? node.departure?.midTime ?? node.universalTime;
/** The orbit a fixed node's burn was planned to lead to. */
export const plannedOrbit = (node: ManeuverNodeRecord): OrbitState =>
  bodyOrbitState(new T.Vector3(...node.position), new T.Vector3(...node.velocity), planMidTime(node));
/**
 * Why the plan no longer fits: 'orbit' — the craft is on another orbit than the plan's own burn accounts for
 * (drag, docking, RCS); 'thrust' — Δv was spent in another direction than the plan's; 'late' — part of the
 * burn is left and burning it from here leads elsewhere. '' while it fits.
 */
export type PlanDrift = '' | 'orbit' | 'thrust' | 'late';
export interface PlanForecast {
  /** The orbit that burning the rest leads to. */
  orbit: OrbitState;
  /** Where and how fast the craft is when it burns, and when that is. */
  position: T.Vector3;
  velocity: T.Vector3;
  universalTime: number;
  drift: PlanDrift;
}
/** Below this (m/s) a difference is no news: RCS touches, a separation's push. */
export const DRIFT = 2;
/** How far apart two orbits about one body are, as the Δv (m/s) at `speed` that would make the difference. */
export function orbitMismatch(a: OrbitState, b: OrbitState, speed: number): number {
  const spin = (o: OrbitState) => o.normal.clone().multiplyScalar(Math.sqrt(o.p));
  return (
    speed * Math.max(a.evec.distanceTo(b.evec) / 2, spin(a).distanceTo(spin(b)) / Math.sqrt(Math.max(1, b.p)))
  );
}
/** The same for shape, size and plane alone: where along it the apsides lie does not count. */
function shapeMismatch(a: OrbitState, b: OrbitState, speed: number): number {
  return (
    speed *
    Math.max(
      Math.abs(a.eccentricity - b.eccentricity) / 2,
      Math.abs(Math.sqrt(a.p) - Math.sqrt(b.p)) / Math.sqrt(Math.max(1, b.p)),
      a.normal.angleTo(b.normal)
    )
  );
}
/** The engine's acceleration (m/s²) at the start of the burn left and over the whole of it, at full thrust. */
export interface BurnStrength {
  first: number;
  mean: number;
}
/**
 * A burn to the Moon or back, flown as the automatic burn flies it: held in one direction from its start, with
 * the thrust taken back at the end. What a kick in one instant leads to is hundreds of kilometres off there.
 * The answer is the orbit it ends on, as of the middle of the burn.
 */
function flownOrbit(
  start: {position: T.Vector3; velocity: T.Vector3},
  from: number,
  middle: number,
  impulse: T.Vector3,
  {first, mean}: BurnStrength,
  tolerance: number
): OrbitState {
  const total = impulse.length(),
    direction = impulse.clone().normalize();
  let {position: pos, velocity: vel} = start,
    time = from,
    left = total;
  for (let i = 0; i < 6000 && left > tolerance; i++) {
    const strength =
        Math.max(mean / 4, first + (2 * (mean - first) * (total - left)) / total) *
        terminalBurnThrottle(left),
      dt = Math.min(0.25, Math.max(0.01, (left - tolerance) / strength)),
      next = advanceCelestialOrbit(pos, vel, direction.clone().multiplyScalar(strength), dt, time);
    ({pos, vel} = next);
    time += dt;
    left -= strength * dt;
  }
  const body = bodyOrbitState(start.position, start.velocity, from).body,
    back = coastDrift(pos, vel, time, middle - time);
  return bodyOrbitState(back.position, back.velocity, middle, body);
}
/**
 * `present`: the orbit being flown, of its universalTime. `burnTime`: seconds the Δv left takes, null when
 * unknown. `strength`: of the engine for it, for the plans to the Moon and back. `spending`: the plan's own burn runs now; it is judged when it pauses.
 */
export function planForecast(
  node: ManeuverNodeRecord,
  present: OrbitState,
  burnTime: number | null,
  spending = false,
  strength: BurnStrength | null = null
): PlanForecast {
  const planned = plannedOrbit(node),
    now = present.universalTime,
    after = new T.Vector3(...node.velocity),
    impulse = new T.Vector3(...node.impulse),
    left = new T.Vector3(...node.remaining),
    middle = planMidTime(node),
    asPlanned: PlanForecast = {
      orbit: planned,
      position: new T.Vector3(...node.position),
      velocity: after.clone().sub(impulse),
      universalTime: middle,
      drift: ''
    };
  if (node.complete || planned.bodyId !== present.bodyId) return asPlanned;
  const total = impulse.length(),
    speed = planned.speed,
    time = Math.max(middle, now + (burnTime ?? 0) / 2);
  let forecast = asPlanned;
  try {
    const coasted = (to: number) =>
        coastDrift(
          present.r.clone().add(present.center),
          present.relativeVelocity.clone().add(present.bodyVelocity),
          now,
          to - now
        ),
      at = coasted(time),
      from = Math.max(now, node.universalTime);
    forecast = {
      orbit:
        strength && (node.departure || node.returnPlan)
          ? flownOrbit(coasted(from), from, time, left, strength, node.tolerance ?? 0.5)
          : bodyOrbitState(at.position, at.velocity.clone().add(left), time, present.body),
      ...at,
      universalTime: time,
      drift: ''
    };
  } catch {
    return asPlanned;
  }
  if (spending) return forecast;
  // Whatever happened on the way: where the rest of the burn still leads to the planned orbit, nothing did.
  const kicked = bodyOrbitState(forecast.position, forecast.velocity.clone().add(left), time, present.body),
    // To meet a target it matters which way the orbit lies too.
    astray = (node.rendezvous ? orbitMismatch : shapeMismatch)(kicked, planned, speed);
  if (astray <= Math.max(DRIFT, total * 0.02)) return forecast;
  // The orbit as the plan's burn would have left it so far.
  const expected = bodyOrbitState(asPlanned.position, after.clone().sub(left), middle, present.body),
    off = orbitMismatch(present, expected, speed),
    spent = impulse.clone().sub(left),
    along = spent.dot(impulse) / total,
    across = Math.sqrt(Math.max(0, spent.lengthSq() - along * along)),
    // A burn of some length is spread along the orbit; the angle it covers is what it may be off by.
    arc = ((burnTime ?? 0) * (total / Math.max(1, left.length())) * speed) / planned.radius;
  let drift: PlanDrift = '';
  if (maneuverUntouched(node)) drift = off > Math.max(DRIFT, total * 0.02) ? 'orbit' : '';
  else if (across > Math.max(DRIFT, spent.length() * 0.2) || along < -DRIFT) drift = 'thrust';
  else if (off > Math.max(DRIFT, total * 0.02 + spent.length() * (0.1 + 0.6 * Math.min(1, arc))))
    drift = 'orbit';
  else if (astray > total * 0.05) drift = 'late';
  return {...forecast, drift};
}
