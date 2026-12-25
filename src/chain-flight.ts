// The chain of burns (maneuver-chain.ts) on the vessel that flies it: how long before a burn the craft must
// begin to turn, the later burns worked out again from the orbit being flown, and the next one taking the
// place of the finished one, computed afresh for the orbit the craft is really on. No DOM.
import {satelliteById} from './bodies.js';
import * as T from 'three';
import {spec} from './catalog.js';
import {bodyOrbitState, type OrbitState} from './celestial.js';
import {centerOfMass} from './center-of-mass.js';
import {instrumentForward} from './command-frame.js';
import type {Flight} from './core.js';
import {captureBurnEstimate, captureNode, lunarCapturePlan} from './lunar-capture.js';
import {burnStages, stagedBurnTime} from './burn-estimate.js';
import {
  chainElapsed,
  chainOf,
  followChain,
  placedNode,
  placeLater,
  planNumber,
  type LaterPlan
} from './maneuver-chain.js';
import {leastLead} from './maneuver-operations.js';
import {burnAcross} from './staged-burn.js';
import type {ManeuverNodeRecord} from './maneuver-node.js';
import {followEncounter} from './moon-encounter.js';
import {plannedOrbit, planMidTime} from './plan-forecast.js';
import {vesselForecast} from './vessel-forecast.js';

/** How slowly the craft turns on its reaction wheels (soonLead's measure, s). */
export function slowness(f: Flight): number {
  const {x, y, z} = f.body.principalInertia(),
    torque = f.reactionEnabled ? f.parts.reduce((sum, p) => sum + (spec(p).reactionTorque ?? 0), 0) : 0;
  return torque > 0 ? Math.sqrt(Math.max(x, y, z) / torque) : 10;
}
/** Seconds for half a turn on the wheels, with its settling. */
export const turnSeconds = (f: Flight): number => leastLead(Math.PI, 0, slowness(f));
/** The orbit the vessel is on now. */
export const orbitNow = (f: Flight): OrbitState => bodyOrbitState(centerOfMass(f), f.vel, f.universalTime);
/** Seconds of burn for `dv` at full thrust, through the stages where the lit one does not hold it; null without an engine. */
export function burnSeconds(f: Flight, dv: number): number | null {
  try {
    const burn = captureBurnEstimate(f, dv);
    return burn.enough ? burn.duration : stagedBurnTime(burnStages(f), dv);
  } catch {
    return stagedBurnTime(burnStages(f), dv);
  }
}
/** The thrust the planner gives a burn of this size when it chooses it: a short one is flown at 10%. */
const autoThrottle = (f: Flight, dv: number): number => ((burnSeconds(f, dv) ?? 0) < 3 ? 0.1 : 1);
/** All the Δv (m/s) the craft still has, through all its stages. */
export const craftDeltaV = (f: Flight): number => burnStages(f).reduce((sum, s) => sum + s.dv, 0);
/** Works the later burns out again. `active`: the orbit the vessel's own plan leads to, when it is known already. */
export function followFlight(f: Flight, active: OrbitState | null = null): void {
  const chain = chainOf(f);
  if (!chain.later.length) return;
  const node = f.maneuver,
    offset = f.time - f.universalTime,
    o = orbitNow(f);
  if (node && !node.complete) followChain(chain, active ?? vesselForecast(f, node, o).orbit, offset);
  else followChain(chain, o, offset, chainElapsed(chain, o));
}
export interface ChainStep {
  /** 'next': the next plan is the vessel's now; 'wait': it waits for the Moon's sphere; 'refused': it has no place. */
  kind: 'idle' | 'next' | 'wait' | 'refused';
  reason: string;
  /** Of 'wait': when the craft enters the Moon's sphere of influence. */
  arrival: number | null;
}
const step = (kind: ChainStep['kind'], reason = '', arrival: number | null = null): ChainStep => ({
  kind,
  reason,
  arrival
});
/** The plan made afresh on the orbit being flown, the craft having the time to turn to it. */
function afresh(f: Flight, plan: LaterPlan): {node: ManeuverNodeRecord; moved: boolean} {
  if (plan.place.at === 'moon')
    return {
      node: captureNode(
        lunarCapturePlan(f, dv => burnAcross(f, dv)),
        f
      ),
      moved: false
    };
  const o = orbitNow(f),
    elapsed = chainElapsed(chainOf(f), o),
    forward = instrumentForward(f.rocketAxes, f.instrumentRotation).applyQuaternion(f.q),
    lead = (impulse: T.Vector3) => {
      const dv = impulse.length(),
        throttle = plan.place.auto ? autoThrottle(f, dv) : (plan.node.executionThrottle ?? 1);
      return leastLead(forward.angleTo(impulse), (burnSeconds(f, dv) ?? 0) / throttle, slowness(f));
    },
    first = placeLater(o, plan, {elapsed, lead: lead(new T.Vector3(...plan.node.impulse))}),
    // Another burn, another turn and another length of it.
    placed = placeLater(o, plan, {elapsed, lead: lead(first.impulse)}),
    node = placedNode(placed, plan.node, f.time);
  if (plan.place.auto) node.executionThrottle = autoThrottle(f, placed.deltaV);
  return {node, moved: placed.moved};
}
/**
 * The burn before is done (or was taken out): the next plan takes its place, computed for the orbit that was
 * really reached. Nothing happens while the vessel has a plan to burn or an engine is on.
 */
export function advanceChain(f: Flight): ChainStep {
  const chain = chainOf(f),
    [next] = chain.later,
    before = f.maneuver;
  if (!next || (before && !before.complete) || f.throttle > 0) return step('idle');
  const o = orbitNow(f);
  if (before) {
    chain.since = planMidTime(before);
    // As it was when its engine was cut: the way to the Moon is another orbit once the craft is there.
    if (chain.last?.node !== before)
      chain.last = {
        node: before,
        ...planNumber(f),
        deltaV: Math.hypot(...before.impulse),
        planned: plannedOrbit(before),
        orbit: o
      };
  }
  if (next.place.at === 'moon' && !satelliteById(o.bodyId)) {
    const enter = followEncounter(o)?.enter ?? null;
    return enter === null ? step('refused', '今の軌道は衛星の重力圏に入りません') : step('wait', '', enter);
  }
  let made: ReturnType<typeof afresh>;
  try {
    made = afresh(f, next);
  } catch (error) {
    return step('refused', error instanceof Error ? error.message : String(error));
  }
  if (before) chain.done++;
  chain.later.shift();
  chain.open = false;
  chain.edits++;
  f.maneuver = made.node;
  chain.note = made.moved ? '前の噴射のすぐあとになるため、次の周回に移しました' : '';
  followFlight(f);
  return step('next');
}
