// Planner operations in the manner of MechJeb's Maneuver Planner: "circularise", "change apoapsis",
// "change periapsis", "change both", each scheduled at the next apoapsis / periapsis, as soon as possible (a lead time
// from now) or at an altitude; and "change inclination" and "match the target's plane" at the ascending or
// descending node of the equator or of the target's plane, or the cheaper of the two. An operation turns into the same {location, components} a hand-made plan
// has (maneuver.ts previews it and maneuver-node.ts fixes it). Pure: no DOM, no flight state.
import {coastDrift} from './coast-orbit.js';
import {bodyOrbitState, type OrbitState} from './celestial.js';
import {AFTER_EXIT, apsisPlan, radiusPassTimes, sphereExitTime, surfaceImpactTime} from './orbit-plan.js';
import type {ManeuverComponents, ManeuverLocation} from './maneuver.js';
import {ascentPlane} from './ascent-plane.js';
import {orbitalBasis} from './orbital-basis.js';
import {planeCrossings} from './relative-orbit-plane.js';
import * as T from 'three';

/** What changes the orbit's plane and keeps its shape. */
export type PlaneOperation = 'inclination' | 'plane';
export type PlannerOperation = 'circularize' | 'apoapsis' | 'periapsis' | 'both' | PlaneOperation;
/** Where the orbit crosses the reference plane: the ascending node, the descending one, the cheaper. */
export type NodeSchedule = 'cheaper' | 'ascending' | 'descending';
export type PlannerSchedule = 'apoapsis' | 'periapsis' | 'soon' | 'altitude' | NodeSchedule;
export interface PlannerRequest {
  operation: PlannerOperation;
  schedule: PlannerSchedule;
  /** The new apoapsis altitude, m (operations 'apoapsis' and 'both'). */
  apoapsis?: number;
  /** The new periapsis altitude, m (operations 'periapsis' and 'both'). */
  periapsis?: number;
  /** The altitude of the burn, m (schedule 'altitude'). */
  altitude?: number;
  /** The new inclination, degrees (operation 'inclination'). */
  inclination?: number;
  /** The unit normal of the target's orbit (operation 'plane'). */
  targetNormal?: T.Vector3 | null;
  /** Seconds from now to the burn (schedule 'soon'), and the least wait before a burn at an altitude. */
  lead?: number;
}
export interface PlannerPlan {
  location: ManeuverLocation;
  components: ManeuverComponents;
  /** Seconds from now to the burn. */
  time: number;
}
/**
 * What an operation made a plan for. A plan that carries it is given another time by computing the burn for
 * the goal again; the same Δv elsewhere on the orbit would lead to another orbit.
 */
export interface PlannerGoal {
  operation: PlannerOperation;
  apoapsis?: number;
  periapsis?: number;
  inclination?: number;
  /** The plane that was matched: the unit normal of the target's orbit then. */
  normal?: T.Vector3Tuple;
  /** When it was to burn: the schedule asked for, and the altitude of 'altitude' (absent in older saves). */
  at?: PlannerSchedule;
  altitude?: number;
}
/** The goal of a request, with the numbers its operation uses. */
export function plannerGoal(request: PlannerRequest): PlannerGoal {
  const {operation, schedule, altitude, apoapsis, periapsis, inclination, targetNormal} = request;
  return {
    operation,
    at: schedule,
    ...(schedule === 'altitude' && altitude !== undefined ? {altitude} : {}),
    ...((operation === 'apoapsis' || operation === 'both') && apoapsis !== undefined ? {apoapsis} : {}),
    ...((operation === 'periapsis' || operation === 'both') && periapsis !== undefined ? {periapsis} : {}),
    ...(operation === 'inclination' && inclination !== undefined ? {inclination} : {}),
    ...(operation === 'plane' && targetNormal ? {normal: targetNormal.toArray()} : {})
  };
}
/** The burn that reaches `goal` from orbit `o` when it is made `wait` seconds from now. */
export const goalPlan = (o: OrbitState, goal: PlannerGoal, wait: number): PlannerPlan =>
  plannerPlan(o, goalRequest(goal, 'soon', wait));
/** The burn for `goal` at the very moment it was asked for, `lead` seconds from now at the earliest; throws where this orbit does not have it. */
export const goalAt = (o: OrbitState, goal: PlannerGoal, lead: number): PlannerPlan =>
  plannerPlan(o, goalRequest(goal, goal.at ?? defaultSchedule(goal.operation, o), lead));
const goalRequest = (
  {normal, at: _, ...goal}: PlannerGoal,
  schedule: PlannerSchedule,
  lead: number
): PlannerRequest => ({
  ...goal,
  schedule,
  lead,
  targetNormal: normal ? new T.Vector3(...normal) : null
});
/**
 * The burn for `goal` made afresh on orbit `o`: at the moment it was asked for where this orbit has it, else at
 * the operation's usual one; an apsis or a node nearer than `lead` seconds is taken a turn later.
 */
export function replanGoal(o: OrbitState, goal: PlannerGoal, lead: number): PlannerPlan {
  let refusal: unknown = null;
  for (const at of new Set([
    goal.at ?? defaultSchedule(goal.operation, o),
    defaultSchedule(goal.operation, o),
    'soon' as const
  ]))
    try {
      const plan = plannerPlan(o, goalRequest(goal, at, lead));
      return plan.time < lead && Number.isFinite(o.period) ? goalPlan(o, goal, plan.time + o.period) : plan;
    } catch (error) {
      refusal ??= error;
    }
  throw refusal;
}
const SCHEDULE_NAMES: readonly PlannerSchedule[] = [
  'apoapsis',
  'periapsis',
  'soon',
  'altitude',
  'cheaper',
  'ascending',
  'descending'
];
/** A goal from a saved game. */
export function validPlannerGoal(goal: PlannerGoal): boolean {
  if (!goal || typeof goal !== 'object') return false;
  const height = (x: unknown) => typeof x === 'number' && x >= 0 && x < 1e10;
  if (goal.at !== undefined && !SCHEDULE_NAMES.includes(goal.at)) return false;
  if (goal.altitude !== undefined && !height(goal.altitude)) return false;
  switch (goal.operation) {
    case 'circularize':
      return true;
    case 'apoapsis':
      return height(goal.apoapsis);
    case 'periapsis':
      return height(goal.periapsis);
    case 'both':
      return height(goal.apoapsis) && height(goal.periapsis);
    case 'inclination':
      return typeof goal.inclination === 'number' && goal.inclination >= 0 && goal.inclination <= 180;
    case 'plane':
      return (
        Array.isArray(goal.normal) &&
        goal.normal.length === 3 &&
        goal.normal.every(Number.isFinite) &&
        Math.abs(Math.hypot(...goal.normal) - 1) < 1e-3
      );
    default:
      return false;
  }
}
/** A burn below this (m/s) is no plan: the orbit already is what was asked for. */
const NEGLIGIBLE = 0.5;
const already = () => Error('すでにその軌道です（必要なΔvは0.5 m/s未満）');
const EQUATORIAL = '赤道面の軌道には赤道との交点がありません';
/** The equator's normal (celestial north, ascent-plane.ts). */
const NORTH = new T.Vector3(1, 0, 0);
export const isPlaneOperation = (operation: string): operation is PlaneOperation =>
  operation === 'inclination' || operation === 'plane';
/** The schedules an operation can be given, in the order they are offered. */
export function operationSchedules(operation: PlannerOperation): readonly PlannerSchedule[] {
  if (operation === 'plane') return ['cheaper', 'ascending', 'descending'];
  if (operation === 'inclination') return ['cheaper', 'ascending', 'descending', 'soon'];
  return ['apoapsis', 'periapsis', 'soon', 'altitude'];
}
/** The shortest lead a plan "as soon as possible" is given (s). */
export const MIN_LEAD = 60;
/**
 * Lead for a burn "as soon as possible": the turn through `angle` (rad) and its settling, and half of the
 * burn, so that a burn centred on the node can still start after the turn. Rounded up to 10 s.
 * `slowness` is the square root of the largest moment of inertia over the reaction wheels' torque (s). The
 * SAS turns a heavy craft in about 4.3 × slowness × √(angle / 180°) seconds: measured with the automatic
 * burn's own alignment for 13°, 45°, 90° and 180°, Pioneer Heavy's full stack (5.5) takes 6, 11, 16 and
 * 21 s, Luna Expedition's (10.3) 12, 21, 30 and 41 s, Trident's (33.5) 37, 67, 96 and 142 s. A quarter
 * more and 10 s are added for the battery, the settling and an unlucky axis.
 */
export function soonLead(angle: number, burnSeconds: number, slowness = 5): number {
  return Math.max(MIN_LEAD, Math.ceil(leastLead(angle, burnSeconds, slowness) / 10) * 10);
}
/** The same without the rounding and the least of a minute: the wait below which the burn would come late. */
export function leastLead(angle: number, burnSeconds: number, slowness = 5): number {
  const turn = 5.4 * slowness * Math.sqrt(Math.min(Math.PI, Math.max(0, angle)) / Math.PI) + 10,
    half = Number.isFinite(burnSeconds) && burnSeconds > 0 ? burnSeconds / 2 : 0;
  return Math.min(600, turn) + half;
}
/** The schedule an operation starts with on this orbit (MechJeb's defaults; never "now"). */
export function defaultSchedule(operation: PlannerOperation, o: OrbitState): PlannerSchedule {
  const plan = apsisPlan(o),
    impact = Math.min(surfaceImpactTime(o), sphereExitTime(o)),
    reachable = (time: number | null | undefined) =>
      typeof time === 'number' && Number.isFinite(time) && time < impact;
  if (operation === 'plane') return 'cheaper';
  if (operation === 'inclination')
    return planeCrossings(o, NORTH)?.nodes.some(n => n.epoch !== null) ? 'cheaper' : 'soon';
  if (operation === 'apoapsis')
    return o.periapsis >= 0 && reachable(plan.periapsis?.time) && plan.kind !== 'circular'
      ? 'periapsis'
      : 'soon';
  return plan.kind === 'ellipse' && reachable(plan.apoapsis?.time) ? 'apoapsis' : 'soon';
}
/**
 * Which schedules can be used on this orbit now, with the reason for those that cannot. `reference`: the
 * normal of the plane whose nodes are meant (the target's; the equator's by default).
 */
export function scheduleAvailability(
  o: OrbitState,
  reference: T.Vector3 = NORTH
): Record<PlannerSchedule, string> {
  const plan = apsisPlan(o),
    impact = surfaceImpactTime(o),
    exit = sphereExitTime(o),
    apsis = (key: 'apoapsis' | 'periapsis') =>
      plan.kind === 'circular'
        ? 'ほぼ円軌道のため遠点・近点が定まりません'
        : plan.kind !== 'ellipse' && !(key === 'periapsis' && plan.kind === 'escape' && plan.periapsis?.time)
          ? 'この軌道には次の遠点・近点がありません'
          : key === 'periapsis' && o.periapsis < 0
            ? '近点は地表の下にあります'
            : !(typeof plan[key]?.time === 'number' && (plan[key]?.time ?? Infinity) < impact) ||
                (o.periapsis < 0 && plan[key]?.time === 0)
              ? '地表に落ちた後になります'
              : (plan[key]?.time ?? Infinity) >= exit
                ? AFTER_EXIT
                : '',
    nodes = nodeTimes(o, reference),
    crossing = (found: readonly unknown[]) =>
      found.length
        ? ''
        : planeCrossings(o, reference)?.nodes.length
          ? '地表に落ちた後になります'
          : reference === NORTH
            ? EQUATORIAL
            : '軌道面がすでに目標と同じです';
  return {
    cheaper: crossing(nodes),
    ascending: crossing(nodes.filter(n => n.label === 'AN')),
    descending: crossing(nodes.filter(n => n.label === 'DN')),
    apoapsis: apsis('apoapsis'),
    periapsis: apsis('periapsis'),
    soon: '',
    altitude: plan.kind === 'ellipse' ? '' : '高度が変わらない軌道では指定できません'
  };
}
/** The next passes of the orbit through the plane with this normal, those behind the ground left out. */
function nodeTimes(o: OrbitState, reference: T.Vector3): {label: 'AN' | 'DN'; time: number}[] {
  const now = o.universalTime ?? 0,
    impact = surfaceImpactTime(o);
  return (planeCrossings(o, reference)?.nodes ?? []).flatMap(({label, epoch}) =>
    epoch !== null && epoch - now < impact ? [{label, time: Math.max(0, epoch - now)}] : []
  );
}
/** The craft after coasting `time` s along `o`. */
function coasted(o: OrbitState, time: number): OrbitState {
  const now = o.universalTime ?? 0,
    at = coastDrift(o.r.clone().add(o.center), o.relativeVelocity.clone().add(o.bodyVelocity), now, time);
  return bodyOrbitState(at.position, at.velocity, now + time, o.body);
}
/**
 * The burn that turns the orbit's plane at a point of it and keeps its shape: the level part of the
 * velocity turns about the vertical, the climb stays.
 */
function planePlan(o: OrbitState, request: PlannerRequest, lead: number): PlannerPlan {
  const now = o.universalTime ?? 0,
    matching = request.operation === 'plane',
    reference = matching ? request.targetNormal : NORTH,
    inclination = request.inclination;
  if (!reference) throw Error('同じ天体を回る目標を選んでください（左の「目標 / 接近」）');
  if (!matching && (inclination === undefined || !Number.isFinite(inclination)))
    throw Error('新しい傾斜角を入力してください');
  if (inclination !== undefined && !(inclination >= 0 && inclination <= 180))
    throw Error('傾斜角は0〜180°で入力してください');
  /** The new plane through the point above which the craft is, nearer to the present one. */
  const planeAt = (up: T.Vector3, normal: T.Vector3): T.Vector3 => {
    if (matching) return reference.clone().addScaledVector(up, -reference.dot(up)).normalize();
    const angle = inclination ?? 0,
      latitude = (Math.asin(Math.min(1, Math.abs(up.x))) * 180) / Math.PI;
    if (latitude > Math.min(angle, 180 - angle) + 1e-4)
      throw Error(
        'この地点の緯度（' +
          latitude.toFixed(1) +
          '°）より小さい傾斜角にはできません。噴射時刻を赤道の交点にしてください'
      );
    const [a, b] = [ascentPlane(up, angle), ascentPlane(up, angle, true)];
    return a.dot(normal) >= b.dot(normal) ? a : b;
  };
  const burnAt = (time: number): PlannerPlan => {
    const there = coasted(o, time),
      up = there.r.clone().normalize(),
      level = Math.sqrt(Math.max(0, there.speed ** 2 - there.vertical ** 2)),
      change = planeAt(up, there.normal)
        .cross(up)
        .normalize()
        .multiplyScalar(level)
        .addScaledVector(up, there.vertical)
        .sub(there.relativeVelocity),
      {prograde, normal, radial} = orbitalBasis(there.r, there.relativeVelocity);
    return {
      location: {universalTime: now + time},
      components: {
        prograde: change.dot(prograde),
        normal: change.dot(normal),
        radial: change.dot(radial)
      },
      time
    };
  };
  const cost = ({components: c}: PlannerPlan) => Math.hypot(c.prograde, c.normal, c.radial);
  let plan: PlannerPlan | undefined;
  if (request.schedule === 'soon') {
    if (lead >= surfaceImpactTime(o)) throw Error('噴射の前に地表へ落ちます。すぐに手動で噴射してください');
    plan = burnAt(lead);
  } else {
    const wanted = request.schedule === 'ascending' ? 'AN' : request.schedule === 'descending' ? 'DN' : null,
      nodes = nodeTimes(o, reference).filter(n => !wanted || n.label === wanted),
      // Of the two, one that can still be turned to; what differs by less than a burn can hit is the same.
      ahead = nodes.filter(n => n.time >= lead);
    plan = (ahead.length ? ahead : nodes)
      .sort((a, b) => a.time - b.time)
      .map(n => burnAt(n.time))
      .reduce<PlannerPlan | undefined>(
        (best, next) => (best && cost(best) <= cost(next) + NEGLIGIBLE ? best : next),
        undefined
      );
  }
  if (!plan) throw Error('軌道面の交点がありません');
  if (cost(plan) < NEGLIGIBLE) throw already();
  return plan;
}
const km = (m: number) => (m / 1000).toFixed(1) + ' km';
/**
 * The burn an operation needs on orbit `o` (its universalTime is "now").
 * Throws with a reason that says what to choose instead when the operation cannot be done as asked.
 */
export function plannerPlan(o: OrbitState, request: PlannerRequest): PlannerPlan {
  const body = o.body,
    now = o.universalTime ?? 0,
    lead = Math.max(0, request.lead ?? MIN_LEAD),
    turning = isPlaneOperation(request.operation),
    refusal = scheduleAvailability(o, (request.operation === 'plane' && request.targetNormal) || NORTH)[
      request.schedule
    ];
  if (turning) {
    // Without a target there is nothing to have nodes with: planePlan asks for one.
    if (refusal && !(request.operation === 'plane' && !request.targetNormal))
      throw Error(refusal + (refusal === EQUATORIAL ? '。噴射時刻を「できるだけ早く」にしてください' : ''));
    return planePlan(o, request, lead);
  }
  if (refusal === AFTER_EXIT) throw Error(refusal);
  if (refusal)
    throw Error(
      refusal +
        '。噴射時刻を' +
        (request.schedule === 'apoapsis' || o.periapsis >= 0 || o.energy >= 0
          ? '「できるだけ早く」'
          : '「次の遠点」') +
        'にしてください'
    );
  // Where and how fast the craft is at the burn: radius, speed, and the flight path angle's sine and cosine.
  let location: ManeuverLocation,
    time: number,
    radius: number,
    speed: number,
    sin = 0,
    cos = 1;
  if (request.schedule === 'apoapsis' || request.schedule === 'periapsis') {
    const point = apsisPlan(o)[request.schedule];
    if (!point || point.time === null) throw Error('この軌道には指定できる次の遠近点がありません');
    location = request.schedule;
    time = point.time;
    radius = body.radius + point.altitude;
    speed = Math.sqrt(Math.max(0, 2 * (o.energy + body.mu / radius)));
  } else {
    if (request.schedule === 'altitude') {
      const altitude = request.altitude;
      if (altitude === undefined || !Number.isFinite(altitude)) throw Error('噴射する高度を入力してください');
      const passes = radiusPassTimes(o, body.radius + altitude);
      if (!passes)
        throw Error(
          'この軌道は高度 ' +
            km(altitude) +
            ' を通りません（遠点 ' +
            km(o.apoapsis) +
            ' · 近点 ' +
            km(Math.max(o.periapsis, 0)) +
            '）'
        );
      const impact = surfaceImpactTime(o),
        next = [passes.ascending, passes.descending]
          .flatMap(t => [t, t + o.period])
          .filter(t => t >= lead && t < impact)
          .sort((a, b) => a - b)[0];
      if (next === undefined) throw Error('その高度を次に通るのは地表に落ちた後です');
      time = next;
    } else time = lead;
    if (time >= surfaceImpactTime(o)) throw Error('噴射の前に地表へ落ちます。すぐに手動で噴射してください');
    if (time >= sphereExitTime(o)) throw Error(AFTER_EXIT);
    const there = coasted(o, time);
    location = {universalTime: now + time};
    radius = there.radius;
    speed = there.speed;
    sin = speed > 0 ? there.vertical / speed : 0;
    cos = Math.sqrt(Math.max(0, 1 - sin * sin));
  }
  const circular = Math.sqrt(body.mu / radius);
  if (request.operation === 'circularize') {
    const components = {prograde: circular * cos - speed, normal: 0, radial: -circular * sin};
    if (Math.hypot(components.prograde, components.radial) < NEGLIGIBLE) throw already();
    return {location, components, time};
  }
  const wants = (value: number | undefined, name: string): number => {
    if (value === undefined || !Number.isFinite(value))
      throw Error('新しい' + name + 'の高度を入力してください');
    return value;
  };
  if (request.operation === 'both') {
    const high = body.radius + wants(request.apoapsis, '遠点'),
      low = body.radius + wants(request.periapsis, '近点');
    if (low > high) throw Error('新しい近点は新しい遠点以下にしてください');
    if (low < body.radius) throw Error('新しい近点は地表（0 km）以上にしてください');
    if (body.sphereOfInfluence && high >= body.sphereOfInfluence) throw Error('新しい遠点が重力圏の外です');
    if (radius > high + 1 || radius < low - 1)
      throw Error(
        '噴射地点の高度（' + km(radius - body.radius) + '）が新しい近点と遠点の間に入るようにしてください'
      );
    // Speed from the energy of the new orbit, its level part from the angular momentum; the rest goes on
    // climbing or falling as the craft does now.
    const total = 2 * body.mu * (1 / radius - 1 / (high + low)),
      level = Math.sqrt((2 * body.mu * high * low) / (high + low)) / radius,
      climb = Math.sqrt(Math.max(0, total - level * level)) * (sin < 0 ? -1 : 1),
      components = {
        prograde: climb * sin + level * cos - speed,
        normal: 0,
        radial: climb * cos - level * sin
      };
    if (Math.hypot(components.prograde, components.radial) < NEGLIGIBLE) throw already();
    return {location, components, time};
  }
  const target =
    request.operation === 'apoapsis' ? wants(request.apoapsis, '遠点') : wants(request.periapsis, '近点');
  const apsis = body.radius + target,
    here = radius - body.radius;
  if (request.operation === 'apoapsis') {
    if (apsis < radius - 1) throw Error('新しい遠点は噴射地点の高度（' + km(here) + '）以上にしてください');
    if (body.sphereOfInfluence && apsis >= body.sphereOfInfluence) throw Error('新しい遠点が重力圏の外です');
  } else {
    if (target < 0) throw Error('新しい近点は地表（0 km）以上にしてください');
    if (apsis > radius + 1) throw Error('新しい近点は噴射地点の高度（' + km(here) + '）以下にしてください');
  }
  // A burn along the velocity keeps the flight path angle; the speed that puts an apsis at `apsis`.
  const reach = (radius * cos) / apsis,
    numerator = 2 * body.mu * (1 / radius - 1 / apsis),
    denominator = 1 - reach * reach;
  let wanted: number;
  if (Math.abs(apsis - radius) <= 1) {
    if (sin * sin > 1e-6)
      throw Error(
        '上昇・降下中の地点はそのまま遠点・近点にできません。噴射時刻を' +
          (request.operation === 'apoapsis' ? '「次の近点」' : '「次の遠点」') +
          'にしてください'
      );
    wanted = circular;
  } else {
    if (!(numerator / denominator > 0))
      throw Error(
        'この地点の順行・逆行の噴射ではその高度にできません。噴射時刻を' +
          (request.operation === 'apoapsis' ? '「次の近点」' : '「次の遠点」') +
          'にしてください'
      );
    wanted = Math.sqrt(numerator / denominator);
  }
  const components = {prograde: wanted - speed, normal: 0, radial: 0};
  if (Math.abs(components.prograde) < NEGLIGIBLE) throw already();
  return {location, components, time};
}
