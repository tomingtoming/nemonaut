// Where the flown vessel's plan leads and whether it still fits, from the state of the vessel: the one answer
// of the map's plan panel and of the flight screen. The reckoning itself is plan-forecast.ts. No DOM.
import type {Flight} from './core.js';
import {burnFlying} from './autopilot-status.js';
import {bodyOrbitState, type OrbitState} from './celestial.js';
import {centerOfMass} from './center-of-mass.js';
import {captureBurnEstimate} from './lunar-capture.js';
import {maneuverUntouched, type ManeuverNodeRecord} from './maneuver-node.js';
import {MOON, satelliteById} from './bodies.js';
import {followCorrection} from './moon-correction.js';
import {followEncounter} from './moon-encounter.js';
import {homePeriapsis} from './lunar-return.js';
import {boundFor, planetById} from './planet-mission.js';
import {nodeTiming, spendsPlan} from './node-timing.js';
import {planForecast, type BurnStrength, type PlanDrift, type PlanForecast} from './plan-forecast.js';
/** The way to the Moon still passes it, and the way home still ends in the air: the limits its search keeps, and some more. */
function stillArrives(node: ManeuverNodeRecord, after: OrbitState): boolean {
  if (node.departure) {
    const planet = planetById(node.departure.body);
    if (planet) return boundFor(after, planet) !== null;
    const pass = followEncounter(after);
    if (node.departure.mend !== undefined) {
      const moon = satelliteById(node.departure.body) ?? MOON,
        second = followCorrection(after, moon, 3600);
      return !!second && second.deltaV < 1.3 * node.departure.mend + 20;
    }
    return !!pass && pass.enter !== null && pass.altitude > 3000 && pass.altitude < 1.2e6;
  }
  const home = homePeriapsis(after);
  return home !== null && home > 5000 && home < 75000;
}
/** Where the plan leads from the present orbit, and whether that orbit is still the plan's. */
export function vesselForecast(f: Flight, node: ManeuverNodeRecord, o: OrbitState): PlanForecast {
  const timing = nodeTiming(f),
    thrust = f.telemetry.engineForce,
    automatic = burnFlying() && !maneuverUntouched(node),
    spending =
      automatic ||
      (f.throttle > 0 && !!timing && !!thrust?.lengthSq() && spendsPlan(timing, thrust, timing.ignitionIn));
  let strength: BurnStrength | null = null;
  if ((node.departure || node.returnPlan) && !node.complete)
    try {
      const left = Math.hypot(...node.remaining),
        burn = captureBurnEstimate(f, left);
      if (burn.enough) strength = {first: burn.acceleration, mean: left / burn.duration};
    } catch {
      // Without a lit engine the plan's own prediction stands.
    }
  const ahead = planForecast(
    node,
    o,
    strength ? Math.hypot(...node.remaining) / strength.mean : (timing?.planTime ?? null),
    spending,
    strength
  );
  // A few metres a second that mean nothing elsewhere miss the Moon, or hit it: there it is the pass that counts.
  return strength && !spending && !ahead.drift && !stillArrives(node, ahead.orbit)
    ? {...ahead, drift: 'orbit'}
    : ahead;
}
const drifts = new WeakMap<Flight, {node: object; at: number; drift: PlanDrift}>();
/** Why the fixed plan no longer fits ('' while it does), worked out once a second for the flight screen. */
export function planDrift(f: Flight): PlanDrift {
  const node = f.maneuver;
  if (!node || node.complete || f.landed) return '';
  let known = drifts.get(f);
  if (known?.node !== node || Math.abs(f.universalTime - known.at) >= 1) {
    const orbit = bodyOrbitState(centerOfMass(f), f.vel, f.universalTime);
    known = {node, at: f.universalTime, drift: vesselForecast(f, node, orbit).drift};
    drifts.set(f, known);
  }
  return known.drift;
}
/** The drift in the map panel's words, for the prompt of the flight screen. */
export const driftText = (drift: PlanDrift): string =>
  drift === 'late'
    ? '今から残りを噴射すると、マニューバとは違う軌道になります'
    : drift
      ? '軌道が変わりました：噴射 Δvの残りはマニューバに合いません · 軌道マップで作り直す'
      : '';
