// The clock of the fixed maneuver node for the readout beside the navball: Δv left, when to ignite and how
// long to burn. The burn time is captureBurnEstimate, the figure on the map's throttle buttons, and the
// ignition follows the rule of maneuverExecutionPlan: half the burn before an ordinary node, at the node's
// own time for plans that already name a burn start. So a hand-flown burn is timed like an automatic one.
// Pure apart from the remembered estimate: no DOM, no state.
import * as T from 'three';
import {terminalBurnDuration, terminalBurnThrottle} from './maneuver-thrust-profile.js';
import {captureBurnEstimate, type BurnEstimateVessel} from './lunar-capture.js';
import {burnStages, stagedBurnTime} from './burn-estimate.js';
import {instrumentForward} from './command-frame.js';
import {maneuverDirection, maneuverUntouched, type ManeuverNodeRecord} from './maneuver-node.js';
export interface NodeFlight extends BurnEstimateVessel {
  universalTime: number;
  throttle: number;
  maneuver?: ManeuverNodeRecord | null;
}
export interface NodeTiming {
  /** Δv of the whole plan and what is left of it (m/s). */
  total: number;
  remaining: number;
  complete: boolean;
  /** Where the thrust must push. */
  direction: T.Vector3 | null;
  /** Seconds of burn left at `throttle`; null without a lit rocket engine. */
  burnTime: number | null;
  /**
   * The plans to the Moon and back end slowly, the last 10 m/s at 10% and the last 2 at 1%: then this is the
   * whole burn with that finish, and `burnTime` at full thrust is the same. Null for every other plan.
   */
  slowFinish: number | null;
  /** The thrust the burn time is for: the present one while burning, else the plan's (100% by default). */
  throttle: number;
  /** Seconds of burn left at the plan's own thrust, whatever the throttle says now: what the orbit ahead is reckoned with. */
  planTime: number | null;
  /** That thrust. */
  planThrottle: number;
  /** False when the lit stage runs dry before the Δv is reached. */
  enough: boolean;
  /** Then the stages after it hold what is missing: `burnTime` counts through them all, with their own thrust. */
  staged: boolean;
  /**
   * The ignition was missed: its time has passed and nothing of the plan is burnt. A plan burnt in part
   * has no ignition ahead or behind: every readout shows — for it, whatever `ignitionIn` counts.
   */
  overdue: boolean;
  /** Seconds until the ignition (negative: overdue). Half of an unknown burn time counts as nothing. */
  ignitionIn: number;
  /** Fixed for "now": it starts as soon as the craft points along it. */
  onAlignment: boolean;
}
interface Estimate {
  node: ManeuverNodeRecord;
  active: string;
  remaining: number;
  duration: number | null;
  finish: number | null;
  enough: boolean;
  staged: boolean;
}
const estimates = new WeakMap<object, Estimate>();
// The estimate steps the burn through; between its refreshes (each 2% of Δv) the time is scaled.
function estimate(f: NodeFlight, node: ManeuverNodeRecord, remaining: number): Estimate {
  const active =
      f.parts
        .filter(p => f.active.has(p.id))
        .map(p => p.id)
        .join() + f.started,
    known = estimates.get(f);
  if (
    known?.node === node &&
    known.active === active &&
    Math.abs(known.remaining - remaining) <= known.remaining * 0.02
  )
    return known;
  let duration: number | null = null,
    finish: number | null = null,
    enough = false,
    staged = false;
  try {
    const burn = captureBurnEstimate(f, remaining);
    duration = burn.duration;
    enough = burn.enough;
    if (!enough) {
      const whole = stagedBurnTime(burnStages(f), remaining);
      if (whole !== null) {
        duration = whole;
        staged = true;
      }
    } else if (node.returnPlan || node.departure)
      finish = terminalBurnDuration(
        remaining,
        dv => captureBurnEstimate(f, dv).duration,
        node.tolerance ?? 0.5
      );
  } catch {}
  const made = {node, active, remaining, duration, finish, enough, staged};
  estimates.set(f, made);
  return made;
}
export function nodeTiming(f: NodeFlight): NodeTiming | null {
  const node = f.maneuver;
  if (!node) return null;
  const remaining = Math.hypot(...node.remaining),
    total = Math.hypot(...node.impulse),
    fixed = !!(
      node.capture ||
      node.returnPlan ||
      node.departure ||
      node.rendezvous ||
      node.plannedThrottle !== undefined
    ),
    planned = node.rendezvous?.burnThrottle ?? node.plannedThrottle ?? node.executionThrottle ?? 1,
    known = node.complete || remaining <= 0 ? null : estimate(f, node, remaining),
    full = known?.duration ? (known.duration * remaining) / known.remaining : null,
    finish =
      known?.finish && known.duration
        ? Math.max(
            0,
            known.finish -
              (known.duration * (1 - remaining / known.remaining)) / terminalBurnThrottle(remaining)
          )
        : null,
    throttle = f.throttle > 0 ? f.throttle : planned,
    ignitionIn = node.universalTime - f.universalTime - (fixed || full === null ? 0 : full / planned / 2);
  return {
    total,
    remaining,
    complete: node.complete,
    direction: remaining > 0 || node.complete ? maneuverDirection(node) : null,
    burnTime: full === null ? null : finish !== null && throttle === 1 ? finish : full / throttle,
    slowFinish: finish,
    planThrottle: planned,
    planTime: full === null ? null : (finish ?? full / planned),
    throttle,
    enough: known?.enough ?? true,
    staged: known?.staged ?? false,
    ignitionIn,
    overdue: ignitionIn < 0 && maneuverUntouched(node) && !node.complete && !node.onAlignment,
    onAlignment: !!node.onAlignment
  };
}
/** Degrees between the nose and where the fixed plan must push; null without an unfinished plan. The one figure beside the navball and in the window of the automatic burn. */
export function noseOff(
  f: NodeFlight & {q: T.Quaternion; rocketAxes: boolean; instrumentRotation: T.Quaternion},
  direction = f.maneuver && !f.maneuver.complete ? maneuverDirection(f.maneuver) : null
): number | null {
  if (!direction?.lengthSq()) return null;
  return (
    (instrumentForward(f.rocketAxes, f.instrumentRotation).applyQuaternion(f.q).angleTo(direction) * 180) /
    Math.PI
  );
}
export const offAxisText = (...of: Parameters<typeof noseOff>): string => {
  const off = noseOff(...of);
  return off === null ? '—' : off.toFixed(1) + '°';
};
/** A burn of the plan: thrust within 45° of it, from half a minute before its ignition. */
const BURN_ANGLE = Math.PI / 4,
  BURN_EARLY = 30;
/** Whether this thrust spends the plan. Long before the node, or across it, it does not: the countdown goes on. */
export const spendsPlan = (
  node: Pick<NodeTiming, 'direction' | 'onAlignment'>,
  thrust: T.Vector3,
  ignitionIn: number
): boolean =>
  !!node.direction &&
  thrust.angleTo(node.direction) < BURN_ANGLE &&
  (node.onAlignment || ignitionIn < BURN_EARLY);
