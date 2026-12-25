import {AZUKI, MOON, PRIMARY, SUN, satelliteById} from './bodies.js';
import {validateRendezvousBurn} from './rendezvous-burn.js';
import {relativeMotion} from './celestial.js';
import * as T from 'three';
import {orbitalBasis} from './orbital-basis.js';
import {PLANET} from './planet.js';
import {maneuverPreview} from './maneuver.js';
import {validPlannerGoal, type PlannerGoal} from './maneuver-operations.js';
export interface ManeuverBurnWindow {
  midTime: number;
  duration: number;
  deltaV: number;
}
export interface ManeuverOrbitBurn extends ManeuverBurnWindow {
  periapsis: number;
  /** Of a departure: the moon it goes to; absent for the first one. */
  body?: string;
  /** Of a departure that needs a second burn on the way, into the plane of the moon's orbit: its Δv (m/s). */
  mend?: number;
  /** Of a capture that the lit stage does not hold: the automatic burn goes on with the next one. */
  staged?: true;
}
export interface ManeuverReturnPlan extends ManeuverBurnWindow {
  predictedPeriapsis: number;
  exitTime: number;
  targetPeriapsis?: number;
}
export interface ManeuverNodeRecord {
  universalTime: number;
  time: number;
  position: T.Vector3Tuple;
  velocity: T.Vector3Tuple;
  impulse: T.Vector3Tuple;
  remaining: T.Vector3Tuple;
  complete: boolean;
  rendezvous?: import('./rendezvous-burn.js').RendezvousContractInput;
  tolerance?: number;
  plannedThrottle?: number;
  /** The thrust the automatic burn uses for this node unless the player picks another; no contract. */
  executionThrottle?: number;
  onAlignment?: boolean;
  stopAtTarget?: boolean;
  /** What the planner's operation made this burn for; absent for a hand-shaped one. */
  goal?: PlannerGoal;
  capture?: ManeuverOrbitBurn;
  returnPlan?: ManeuverReturnPlan;
  departure?: ManeuverOrbitBurn;
}
export interface ManeuverNodePreview {
  universalTime: number;
  time: number;
  deltaV: number;
  burnPos: T.Vector3;
  afterVel: T.Vector3;
  impulse: T.Vector3;
}
export interface ManeuverNodeOptions {
  plannedThrottle?: number;
  rendezvous?: import('./rendezvous-burn.js').RendezvousContractInput;
  onAlignment?: boolean;
}
export interface ManeuverEditValues {
  universalTime: number;
  prograde: number;
  normal: number;
  radial: number;
}
export function createManeuverNode(
  preview: ManeuverNodePreview,
  time: number,
  {plannedThrottle, rendezvous, onAlignment}: ManeuverNodeOptions = {}
): ManeuverNodeRecord {
  if (onAlignment && (rendezvous !== undefined || plannedThrottle !== undefined))
    throw Error('今すぐのマニューバには推力契約を付けられません');
  if (rendezvous !== undefined) {
    validateRendezvousBurn(rendezvous);
    if (plannedThrottle !== undefined) throw Error('噴射契約が重複しています');
  }
  if (plannedThrottle !== undefined && ![0.01, 0.1, 1].includes(plannedThrottle))
    throw Error('指定推力が不正です');
  if (Math.abs(preview.deltaV) < 0.5) throw Error('固定するΔvは0.5 m/s以上にしてください');
  return {
    universalTime: preview.universalTime,
    time: time + preview.time,
    position: preview.burnPos.toArray(),
    velocity: preview.afterVel.toArray(),
    impulse: preview.impulse.toArray(),
    remaining: preview.impulse.toArray(),
    complete: false,
    ...(rendezvous === undefined ? {} : {rendezvous: {...rendezvous}, tolerance: 0.05}),
    ...(plannedThrottle === undefined ? {} : {plannedThrottle}),
    ...(onAlignment ? {onAlignment: true} : {})
  };
}
/** Nothing of this node's burn has been flown yet. */
export function maneuverUntouched(node: Pick<ManeuverNodeRecord, 'impulse' | 'remaining'>): boolean {
  return new T.Vector3(...node.impulse).distanceTo(new T.Vector3(...node.remaining)) <= 1e-5;
}
/** The node's time has passed with nothing burnt: it needs a new time (a node for "now" waits for the attitude). */
export function maneuverOverdue(node: ManeuverNodeRecord | null | undefined, universalTime: number): boolean {
  return (
    !!node &&
    !node.complete &&
    !node.onAlignment &&
    node.universalTime < universalTime &&
    maneuverUntouched(node)
  );
}
/** The name of a guide's button: `text`, or what a press does to an unfinished plan of another kind. */
export const guidedPlanLabel = (
  node: ManeuverNodeRecord | null | undefined,
  own: boolean,
  text: string
): string => (node && !node.complete && !own ? '今のマニューバを置き換える（' + text + '）' : text);
/** Why the burn of this plan cannot be changed on the map ('' when it can). */
export function maneuverEditRefusal(node: ManeuverNodeRecord, now: number): string {
  if (node.complete) return '噴射済みのマニューバです';
  if (node.capture || node.returnPlan || node.departure || node.rendezvous)
    return '専用のマニューバ（会合・衛星・帰還）は、作った欄で作り直してください';
  if (!(node.universalTime > now)) return '予定時刻を過ぎています。先に新しい時刻を選んでください';
  return '';
}
/** The prograde / normal / radial parts of a node's burn, for giving the same burn another time. */
export function maneuverComponents(node: ManeuverNodeRecord): Omit<ManeuverEditValues, 'universalTime'> {
  const impulse = new T.Vector3(...node.impulse),
    local = relativeMotion(
      new T.Vector3(...node.position),
      new T.Vector3(...node.velocity).sub(impulse),
      node.universalTime
    ),
    {prograde: p, normal: n, radial: r} = orbitalBasis(local.r, local.velocity);
  if (n.lengthSq() < 0.5) throw Error('軌道面を決められません');
  return {prograde: impulse.dot(p), normal: impulse.dot(n), radial: impulse.dot(r)};
}
export function maneuverDirection(node: ManeuverNodeRecord | null | undefined): T.Vector3 | null {
  return node ? new T.Vector3(...(node.complete ? node.impulse : node.remaining)).normalize() : null;
}
export function advanceManeuver(node: ManeuverNodeRecord | null | undefined, engineDeltaV: T.Vector3): void {
  if (!node) return;
  const before = new T.Vector3(...node.remaining),
    fraction = engineDeltaV.lengthSq()
      ? Math.max(0, Math.min(1, before.dot(engineDeltaV) / engineDeltaV.lengthSq()))
      : 0,
    closest = before.clone().addScaledVector(engineDeltaV, -fraction),
    remaining = before.sub(engineDeltaV);
  node.remaining = remaining.toArray();
  node.complete = node.complete || closest.length() < (node.tolerance ?? 0.5);
}
export function validateManeuverNode(
  value: ManeuverNodeRecord | null | undefined
): ManeuverNodeRecord | null {
  if (value == null) return null;
  if (value.rendezvous !== undefined) {
    if (!Number.isFinite(value.universalTime)) throw Error('会合噴射時刻が不正です');
    validateRendezvousBurn(value.rendezvous);
    if (
      value.plannedThrottle !== undefined ||
      value.capture !== undefined ||
      value.returnPlan !== undefined ||
      value.departure !== undefined ||
      value.tolerance !== 0.05
    )
      throw Error('会合噴射契約が不正です');
  }
  if (value.plannedThrottle !== undefined && ![0.01, 0.1, 1].includes(value.plannedThrottle))
    throw Error('指定推力の保存値が不正です');
  if (value.executionThrottle !== undefined && ![0.01, 0.1, 1].includes(value.executionThrottle))
    throw Error('指定推力の保存値が不正です');
  if (value.tolerance !== undefined && ![0.5, 0.05].includes(value.tolerance))
    throw Error('噴射精度の保存値が不正です');
  if (value.goal !== undefined && !validPlannerGoal(value.goal))
    throw Error('マニューバの目的の保存値が不正です');
  if (value.stopAtTarget !== undefined && typeof value.stopAtTarget !== 'boolean')
    throw Error('噴射停止支援の保存値が不正です');
  if (
    value.onAlignment !== undefined &&
    (value.onAlignment !== true ||
      value.rendezvous !== undefined ||
      value.plannedThrottle !== undefined ||
      value.capture !== undefined ||
      value.returnPlan !== undefined ||
      value.departure !== undefined)
  )
    throw Error('今すぐのマニューバの保存値が不正です');
  if (
    value.universalTime !== undefined &&
    (!Number.isFinite(value.universalTime) || value.universalTime < 0 || value.universalTime > 1e12)
  )
    throw Error('マニューバ時刻が不正です');
  const validArray = (a: unknown, limit: number) =>
    Array.isArray(a) && a.length === 3 && a.every(v => Number.isFinite(v) && Math.abs(v) <= limit);
  if (
    !Number.isFinite(value.time) ||
    value.time < 0 ||
    value.time > 1e12 ||
    typeof value.complete !== 'boolean' ||
    !validArray(value.position, 1e12) ||
    !validArray(value.velocity, 1e6) ||
    !validArray(value.impulse, 10000) ||
    !validArray(value.remaining, 1e6) ||
    new T.Vector3(...value.impulse).length() < 0.5 ||
    new T.Vector3(...value.impulse).length() > 10000.001 ||
    (!value.complete && new T.Vector3(...value.remaining).length() < (value.tolerance ?? 0.5))
  )
    throw Error('マニューバの保存値が不正です');
  if (value.capture !== undefined) {
    const c = value.capture;
    if (
      !c ||
      !Number.isFinite(value.universalTime) ||
      !(['midTime', 'duration', 'deltaV', 'periapsis'] as const).every(k => Number.isFinite(c[k])) ||
      c.duration <= 0 ||
      c.duration > 1200 ||
      c.deltaV < 0.5 ||
      c.deltaV > 10000 ||
      c.periapsis < 1000 ||
      c.periapsis > 2500000 ||
      (c.staged !== undefined && c.staged !== true) ||
      Math.abs(c.midTime - value.universalTime - c.duration / 2) > 0.001 ||
      Math.abs(c.deltaV - new T.Vector3(...value.impulse).length()) > 0.001
    )
      throw Error('衛星周回マニューバの保存値が不正です');
  }
  if (value.returnPlan !== undefined) {
    const r = value.returnPlan;
    if (
      r?.targetPeriapsis !== undefined &&
      (!Number.isFinite(r.targetPeriapsis) ||
        r.targetPeriapsis < 10000 ||
        r.targetPeriapsis >= PLANET.atmosphereTop)
    )
      throw Error('帰還目標近点の保存値が不正です');
    if (
      value.capture !== undefined ||
      !r ||
      !Number.isFinite(value.universalTime) ||
      !(['midTime', 'duration', 'deltaV', 'predictedPeriapsis', 'exitTime'] as const).every(k =>
        Number.isFinite(r[k])
      ) ||
      r.duration <= 0 ||
      r.duration > 1200 ||
      r.deltaV < 0.5 ||
      r.deltaV > 10000 ||
      r.predictedPeriapsis < 10000 ||
      r.predictedPeriapsis >= PLANET.atmosphereTop ||
      r.exitTime <= r.midTime ||
      r.exitTime - r.midTime > 604800 ||
      Math.abs(r.midTime - value.universalTime - r.duration / 2) > 0.001 ||
      Math.abs(r.deltaV - new T.Vector3(...value.impulse).length()) > 0.001
    )
      throw Error('母星帰還マニューバの保存値が不正です');
  }
  if (value.departure !== undefined) {
    const d = value.departure,
      moon = d?.body === undefined ? MOON : satelliteById(d.body),
      // From another planet the way home is a departure like the way there.
      between = d?.body === PRIMARY.id || moon?.parent === SUN.id,
      [lowest, highest] = d?.body === PRIMARY.id ? AZUKI.guide.pass : (moon?.guide.pass ?? [NaN, NaN]);
    if (
      value.capture !== undefined ||
      value.returnPlan !== undefined ||
      !d ||
      !Number.isFinite(value.universalTime) ||
      !(['midTime', 'duration', 'deltaV', 'periapsis'] as const).every(k => Number.isFinite(d[k])) ||
      d.duration <= 0 ||
      d.duration > 1200 ||
      d.deltaV < 0.5 ||
      d.deltaV > (between ? 10000 : 1500) ||
      (d.mend !== undefined && !(d.mend >= 0 && d.mend <= 1000)) ||
      !(d.periapsis >= lowest) ||
      !(d.periapsis <= highest) ||
      Math.abs(d.midTime - value.universalTime - d.duration / 2) > 0.001 ||
      Math.abs(d.deltaV - new T.Vector3(...value.impulse).length()) > 0.001
    )
      throw Error('衛星遷移マニューバの保存値が不正です');
  }
  return structuredClone(value);
}

/**
 * The burn of a plan as a change of it starts from: its components on the orbit the craft is on (position
 * and velocity now). Of a partly burnt plan what is left; the changed plan then goes on from there.
 */
export function maneuverEditValues(
  node: ManeuverNodeRecord,
  position: T.Vector3,
  velocity: T.Vector3,
  now: number
): ManeuverEditValues {
  const refusal = maneuverEditRefusal(node, now);
  if (refusal) throw Error(refusal);
  const {universalTime} = node;
  if (maneuverUntouched(node)) return {universalTime, ...maneuverComponents(node)};
  const nothing = {prograde: 0, normal: 0, radial: 0},
    {orbit, burnPos, burnVel} = maneuverPreview(position, velocity, {universalTime}, nothing, now, 2),
    left = new T.Vector3(...node.remaining),
    {prograde, normal, radial} = orbitalBasis(
      burnPos.clone().sub(orbit.center),
      burnVel.clone().sub(orbit.bodyVelocity)
    );
  return {universalTime, prograde: left.dot(prograde), normal: left.dot(normal), radial: left.dot(radial)};
}
