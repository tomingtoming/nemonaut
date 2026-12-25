// Several burns one after the other, as in KSP. The vessel's `maneuver` stays the one that burns next (the
// core spends its Δv, and whatever reads a plan reads that one); the later ones are kept here, beside the
// vessel. A later burn is not a moment of the clock but a place on the orbit the burn before it leads to: "at
// the next apoapsis", "a third of a turn on", "ten minutes after". So it is worked out again whenever an earlier
// burn is changed or has been flown, and says why when it has no place any more. A burn made for a goal is
// computed anew for it there; a hand-shaped one keeps its Δv along the path, across it and outwards.
// Pure: no DOM; the vessel is only the key.
import * as T from 'three';
import {satelliteById} from './bodies.js';
import {named} from './body-names.js';
import {bodyOrbitState, bodyState, circlesMoon, type OrbitState} from './celestial.js';
import {coastDrift} from './coast-orbit.js';
import {maneuverPreview, mapPointEpoch, type ManeuverComponents} from './maneuver.js';
import {
  createManeuverNode,
  maneuverComponents,
  validateManeuverNode,
  type ManeuverNodeRecord
} from './maneuver-node.js';
import {goalAt, goalPlan} from './maneuver-operations.js';
import {followEncounter} from './moon-encounter.js';
import {apsisPlan} from './orbit-plan.js';
import {planMidTime} from './plan-forecast.js';

/** The most burns that can be planned at once, the next one included. */
export const CHAIN_LIMIT = 8;
/**
 * Where a later burn stands on the orbit before it. 'goal': at the moment its goal names (an apsis, a node, an
 * altitude); 'angle': at a point the player chose, by its angle from the periapsis (on a nearly round orbit,
 * where there is none, by its direction from the body); 'after': so many seconds after the burn before it;
 * 'moon': at the lowest point of the pass of the Moon.
 */
export interface ChainPlace {
  at: 'goal' | 'angle' | 'after' | 'moon';
  /** Turns of the orbit between the burn before and this one: which of its passes is meant. */
  turns?: number;
  after?: number;
  /** From the periapsis along the flight (rad). */
  anomaly?: number;
  direction?: T.Vector3Tuple;
  /** Of a hand-shaped burn: what it does, on the orbit wherever it comes to stand. */
  burn?: ManeuverComponents;
  /** Its thrust follows its size, as the planner chose it. */
  auto?: boolean;
  /** Of 'moon': the world it goes into orbit about, whatever becomes of the path. */
  body?: string;
}
export interface LaterPlan {
  /** As it is expected now; made again when its turn comes. */
  node: ManeuverNodeRecord;
  place: ChainPlace;
  /** Why it cannot be flown as things stand; '' when it can. */
  refusal: string;
  /** The Moon's pass is in it: only an estimate until the craft is there. */
  estimate: boolean;
  /** The orbit it is on, and the one it leads to; null while unknown. */
  base: OrbitState | null;
  orbit: OrbitState | null;
}
/** What the last finished burn led to, shown until the next one ignites. */
export interface ChainResult {
  node: ManeuverNodeRecord;
  number: number;
  total: number;
  deltaV: number;
  planned: OrbitState;
  orbit: OrbitState;
}
export interface ManeuverChain {
  later: LaterPlan[];
  /** Burns of this chain already flown and gone from the list. */
  done: number;
  /** The automatic burn goes on to the next one by itself. */
  all: boolean;
  /** When the burn before the first later one was centred; null before any. */
  since: number | null;
  /** No burn is the next one just now, although later ones are waiting for their place. */
  open: boolean;
  /** Counts every change of the chain by the player. */
  edits: number;
  last: ChainResult | null;
  /** What happened to a plan on its own account: it was moved a turn on. */
  note: string;
}
interface ChainVessel {
  maneuver?: ManeuverNodeRecord | null;
}
const chains = new WeakMap<object, ManeuverChain>();
const emptied = (chain: ManeuverChain): void => {
  chain.later = [];
  chain.done = 0;
  chain.all = chain.open = false;
  chain.since = chain.last = null;
  chain.note = '';
};
/** The vessel's chain. A plan taken from the vessel (docking, break-up) takes the later ones with it. */
export function chainOf(f: ChainVessel): ManeuverChain {
  let chain = chains.get(f);
  if (!chain) {
    chain = {later: [], done: 0, all: false, since: null, open: false, edits: 0, last: null, note: ''};
    chains.set(f, chain);
  }
  if (!f.maneuver && !chain.open && (chain.later.length || chain.done || chain.last)) emptied(chain);
  return chain;
}
/** The burns still to be flown, the vessel's own first. */
export const planCount = (f: ChainVessel): number =>
  chainOf(f).later.length + (f.maneuver && !f.maneuver.complete ? 1 : 0);
/** The place of plan `index` (0: the vessel's own; the later ones follow) in the numbering, and the last number. */
export function planNumber(f: ChainVessel, index = 0): {number: number; total: number} {
  const {done, later} = chainOf(f),
    first = f.maneuver ? 1 : 0;
  return {number: done + index + first, total: done + first + later.length};
}
/** 'マニューバ 2/3', or '' for a plan that stands alone. */
export function planLabel(f: ChainVessel, index = 0): string {
  const {number, total} = planNumber(f, index);
  return total > 1 ? 'マニューバ ' + number + '/' + total : '';
}
/** An orbit of a chain as a position and a velocity in space. */
export const orbitPoint = (o: OrbitState): {position: T.Vector3; velocity: T.Vector3} => ({
  position: o.r.clone().add(o.center),
  velocity: o.relativeVelocity.clone().add(o.bodyVelocity)
});
/** Below this eccentricity the periapsis wanders with every push: a point is kept by its direction. */
const ROUND = 0.005;
const TAU = 2 * Math.PI;
/** The orbit `o` at another time, without a burn. */
export function orbitAt(o: OrbitState, epoch: number): OrbitState {
  const {position, velocity} = orbitPoint(o),
    at = coastDrift(position, velocity, o.universalTime, epoch - o.universalTime);
  return bodyOrbitState(at.position, at.velocity, epoch, o.body);
}
/** Where a burn at `node`'s time stands on `base`; `since`: when the burn before it was centred. */
export function placeOf(
  base: OrbitState,
  node: ManeuverNodeRecord,
  since: number,
  {soon = false, auto = false}: {soon?: boolean; auto?: boolean} = {}
): ChainPlace {
  const epoch = node.universalTime,
    kept = auto ? {auto: true} : {},
    burn = node.goal ? {} : {burn: maneuverComponents(node)};
  if (soon || node.goal?.at === 'soon') return {at: 'after', after: epoch - since, ...burn, ...kept};
  const turns = Number.isFinite(base.period) ? {turns: (epoch - since) / base.period} : {};
  if (node.goal) return {at: 'goal', ...turns, ...kept};
  const r = new T.Vector3(...node.position).sub(bodyState(base.body, epoch).position),
    round = base.eccentricity < ROUND,
    axis = base.evec.clone().normalize(),
    side = base.normal.clone().cross(axis);
  return {
    at: 'angle',
    ...turns,
    ...(round ? {} : {anomaly: Math.atan2(r.dot(side), r.dot(axis))}),
    direction: r.normalize().toArray(),
    ...burn,
    ...kept
  };
}
/** The pass of the Moon that `o` leads to: the entry of its sphere of influence and the lowest point. */
export function moonArrival(o: OrbitState): {
  enter: number;
  epoch: number;
  position: T.Vector3;
  velocity: T.Vector3;
  inside: OrbitState;
} | null {
  const met = followEncounter(o);
  if (met?.enter == null) {
    // There already, on its way down to the lowest point: the pass is this one.
    const wait =
      satelliteById(o.bodyId) && !circlesMoon(o) && o.vertical < 0 ? apsisPlan(o).periapsis?.time : null;
    if (wait == null || !(wait > 0)) return null;
    const {position, velocity} = orbitPoint(o);
    return {
      enter: o.universalTime,
      epoch: o.universalTime + wait,
      ...coastDrift(position, velocity, o.universalTime, wait),
      inside: o
    };
  }
  const {enter} = met;
  const {position, velocity} = orbitPoint(o),
    at = coastDrift(position, velocity, o.universalTime, enter - o.universalTime),
    inside = bodyOrbitState(at.position, at.velocity, enter, met.body),
    wait = apsisPlan(inside).periapsis?.time ?? 0,
    low = coastDrift(at.position, at.velocity, enter, wait);
  return {enter, epoch: enter + wait, ...low, inside};
}
export interface PlacedBurn {
  universalTime: number;
  /** Seconds from the time of the orbit it stands on. */
  time: number;
  deltaV: number;
  burnPos: T.Vector3;
  burnVel: T.Vector3;
  afterVel: T.Vector3;
  impulse: T.Vector3;
  orbit: OrbitState;
  /** Its pass came too soon: it is a turn later than it was planned. */
  moved: boolean;
}
/** The burn into a round orbit at the lowest point of the pass of the Moon that `base` leads to. */
export function captureEstimate(base: OrbitState): PlacedBurn {
  const pass = moonArrival(base);
  if (!pass) throw Error('この軌道は衛星の重力圏に入りません');
  const {position, velocity, epoch, inside} = pass;
  if (inside.periapsis < 1000)
    throw Error(
      inside.periapsis < 0
        ? named('モナカに衝突する軌道です。先に近点を上げてください', inside.body)
        : named('モナカの近点が低すぎます（1 km未満）', inside.body)
    );
  const {body} = inside,
    local = velocity.clone().sub(bodyState(body, epoch).velocity),
    speed = local.length(),
    impulse = local.multiplyScalar(Math.sqrt(body.mu / (body.radius + inside.periapsis)) / speed - 1),
    afterVel = velocity.clone().add(impulse);
  return {
    universalTime: epoch,
    time: epoch - base.universalTime,
    deltaV: impulse.length(),
    burnPos: position,
    burnVel: velocity,
    afterVel,
    impulse,
    orbit: bodyOrbitState(position, afterVel, epoch, body),
    moved: false
  };
}
/** Seconds after the burn before in which no other can stand (its centre: the burns themselves have a length). */
const CLOSEST = 1;
/**
 * The burn `plan` on orbit `base`, the first at or after `lead` seconds from its time. `elapsed`: seconds since
 * the burn before it (0 on the orbit that burn leads to). Throws with the reason where it has no place.
 */
export function placeLater(
  base: OrbitState,
  {node, place}: Pick<LaterPlan, 'node' | 'place'>,
  {elapsed = 0, lead = CLOSEST}: {elapsed?: number; lead?: number} = {}
): PlacedBurn {
  if (place.at === 'moon') return captureEstimate(base);
  const now = base.universalTime,
    {period} = base,
    closed = base.energy < 0 && Number.isFinite(period),
    {goal} = node;
  if (!closed) throw Error('前の噴射のあとの軌道が天体を離れるため、置けません');
  let wait: number,
    moved = false,
    components: ManeuverComponents | null = place.burn ?? null;
  if (place.at === 'after') {
    wait = (place.after ?? 0) - elapsed;
    if (wait < lead) wait = lead;
  } else {
    let first: number;
    if (goal) {
      const plan = goalAt(base, goal, CLOSEST);
      first = plan.time;
      ({components} = plan);
    } else {
      const axis =
        place.anomaly === undefined || base.eccentricity < ROUND
          ? new T.Vector3(...(place.direction ?? [0, 1, 0]))
          : base.evec.clone().applyAxisAngle(base.normal, place.anomaly);
      first = mapPointEpoch(base, axis.projectOnPlane(base.normal).normalize().add(base.center)) - now;
    }
    // Of its passes the one that lies as many turns after the burn before as it was planned.
    const passes = Math.max(0, Math.round((place.turns ?? 0) - (elapsed + first) / period));
    wait = first + passes * period;
    while (wait < lead) {
      wait += period;
      moved = true;
    }
    if (goal && wait !== first) components = null;
  }
  if (goal && !components) ({components} = goalPlan(base, goal, wait));
  if (!components) throw Error('噴射の内容がありません');
  const pass = followEncounter(base);
  if (pass?.enter != null && now + wait >= pass.enter)
    throw Error(
      named('その前にモナカの重力圏に入ります。モナカの重力圏に入る前の時刻にしてください', pass.body)
    );
  const {position, velocity} = orbitPoint(base),
    preview = maneuverPreview(
      position,
      velocity,
      {universalTime: now + wait},
      components,
      now,
      Math.ceil(wait / period) + 1
    );
  return {...preview, moved};
}
/** The node of a placed burn, with what `from` was given beside its time and its Δv. */
export function placedNode(
  placed: PlacedBurn,
  from: ManeuverNodeRecord | null,
  missionTime: number
): ManeuverNodeRecord {
  const node = createManeuverNode(placed, missionTime);
  if (from)
    for (const key of ['goal', 'tolerance', 'executionThrottle', 'stopAtTarget'] as const)
      if (from[key] !== undefined) Object.assign(node, {[key]: from[key]});
  return node;
}
/**
 * Works all later burns out again: the first on `base`, each next one on the orbit the one before leads to.
 * `elapsed`: seconds at `base`'s time since the burn before the first. `offset`: mission time less universal time.
 */
export function followChain(
  chain: ManeuverChain,
  base: OrbitState | null,
  offset: number,
  elapsed = 0
): void {
  let from = base,
    estimate = false;
  for (const plan of chain.later) {
    plan.base = from;
    plan.orbit = null;
    if (!from) {
      plan.refusal = '前のマニューバが成り立たないため計算できません';
      continue;
    }
    // Its numbers count on the pass of the Moon, whose burn cannot be worked out exactly from here.
    estimate ||= plan.place.at === 'moon' || (!!satelliteById(from.bodyId) && from.bodyId !== base?.bodyId);
    plan.estimate = estimate;
    try {
      const placed = placeLater(from, plan, from === base ? {elapsed} : {});
      // The record keeps its identity: the list, the map and the forms refer to it.
      Object.assign(plan.node, placedNode(placed, plan.node, from.universalTime + offset));
      plan.orbit = placed.orbit;
      plan.refusal = '';
    } catch (error) {
      plan.refusal = error instanceof Error ? error.message : String(error);
    }
    from = plan.orbit;
  }
}
/** Seconds of `o`'s time since the burn before the first later one; negative while that would still be ahead. */
export const chainElapsed = (chain: ManeuverChain, o: OrbitState): number =>
  chain.since === null ? 0 : o.universalTime - chain.since;
/** A new later burn at `index` (1: right after the vessel's own). */
export function addLater(f: ChainVessel, index: number, node: ManeuverNodeRecord, place: ChainPlace): void {
  const chain = chainOf(f);
  if (planCount(f) >= CHAIN_LIMIT) throw Error('マニューバは' + CHAIN_LIMIT + '件までです');
  chain.later.splice(index - 1, 0, {node, place, refusal: '', estimate: false, base: null, orbit: null});
  chain.edits++;
}
/** Takes plan `index` out. The burns after it move up when their turn is worked out again. */
export function removePlan(f: ChainVessel, index: number): void {
  const chain = chainOf(f);
  if (index > 0) chain.later.splice(index - 1, 1);
  else if (f.maneuver) {
    chain.since = f.maneuver.complete ? chain.since : planMidTime(f.maneuver);
    chain.open = chain.later.length > 0;
    f.maneuver = null;
  }
  if (!chain.later.length) chain.open = false;
  chain.edits++;
}
export function clearPlans(f: ChainVessel): void {
  const chain = chainOf(f);
  emptied(chain);
  f.maneuver = null;
  chain.edits++;
}
/** The whole chain, to be put back. */
export interface ChainSnapshot {
  maneuver: ManeuverNodeRecord | null;
  state: ManeuverChain;
}
export function chainSnapshot(f: ChainVessel): ChainSnapshot {
  const chain = chainOf(f);
  return {
    maneuver: f.maneuver ?? null,
    state: {
      ...chain,
      later: chain.later.map(p => ({...p, node: structuredClone(p.node), place: structuredClone(p.place)}))
    }
  };
}
export function restoreSnapshot(f: ChainVessel, {maneuver, state}: ChainSnapshot): void {
  const chain = chainOf(f),
    {edits} = chain;
  f.maneuver = maneuver;
  Object.assign(chain, state, {edits: edits + 1});
}
/** The chain in a saved flight; absent for a plan that stands alone. */
export interface SavedChain {
  done: number;
  all: boolean;
  since: number | null;
  plans: {node: ManeuverNodeRecord; place: ChainPlace}[];
}
export function savedChain(f: ChainVessel): SavedChain | undefined {
  const {later, done, all, since} = chainOf(f);
  return later.length || done
    ? {done, all, since, plans: later.map(({node, place}) => ({node, place}))}
    : undefined;
}
const amount = (x: unknown, limit: number) => typeof x === 'number' && Math.abs(x) <= limit;
function validPlace(place: ChainPlace, node: ManeuverNodeRecord): boolean {
  if (!place || typeof place !== 'object') return false;
  const {at, turns, after, anomaly, direction, burn, auto, body} = place;
  return (
    ['goal', 'angle', 'after', 'moon'].includes(at) &&
    (turns === undefined || (amount(turns, 1000) && turns >= 0)) &&
    (after === undefined || (amount(after, 1e9) && after >= 0)) &&
    (anomaly === undefined || amount(anomaly, TAU)) &&
    (direction === undefined ||
      (Array.isArray(direction) &&
        direction.length === 3 &&
        direction.every(x => amount(x, 1.01)) &&
        Math.abs(Math.hypot(...direction) - 1) < 0.01)) &&
    (burn === undefined ||
      (!!burn &&
        typeof burn === 'object' &&
        [burn.prograde, burn.normal, burn.radial].every(x => amount(x, 10000)))) &&
    (auto === undefined || auto === true) &&
    (body === undefined || (at === 'moon' && typeof body === 'string' && !!satelliteById(body))) &&
    (at !== 'goal' || !!node.goal) &&
    (at !== 'angle' || (!!burn && !!direction)) &&
    (at !== 'after' || (after !== undefined && (!!burn || !!node.goal)))
  );
}
/** Reads the chain of a saved flight into the loaded vessel. Throws on anything that is not one. */
export function restoreChain(f: ChainVessel, value: SavedChain | null | undefined): void {
  if (value == null) return;
  const bad = () => Error('続きのマニューバの保存値が不正です'),
    {done, all, since, plans} = value;
  if (
    !Number.isInteger(done) ||
    done < 0 ||
    done > 1e6 ||
    typeof all !== 'boolean' ||
    (since !== null && !(amount(since, 1e12) && since >= 0)) ||
    !Array.isArray(plans) ||
    plans.length > CHAIN_LIMIT
  )
    throw bad();
  const later = plans.map(entry => {
    const node = validateManeuverNode(entry?.node);
    if (
      !node ||
      node.complete ||
      node.capture ||
      node.returnPlan ||
      node.departure ||
      node.rendezvous ||
      node.onAlignment ||
      node.plannedThrottle !== undefined ||
      !Number.isFinite(node.universalTime) ||
      !validPlace(entry.place, node)
    )
      throw bad();
    const place = structuredClone(entry.place);
    return {node, place, refusal: '', estimate: false, base: null, orbit: null};
  });
  Object.assign(chainOf(f), {later, done, all, since, open: !f.maneuver && later.length > 0});
}
/** Makes `node` the only plan: a new chain begins with it. */
export function startChain(f: ChainVessel, node: ManeuverNodeRecord): void {
  const chain = chainOf(f);
  emptied(chain);
  f.maneuver = node;
  chain.edits++;
}
/** What is said when the craft becomes another one: its plans go with the old one. '' without any. */
export function lostPlans(f: ChainVessel): string {
  const count = planCount(f);
  return count ? '機体が変わったため、マニューバ' + count + '件は消えました。' : '';
}
