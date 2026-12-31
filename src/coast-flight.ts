import type {Shaped} from './shape.js';
import {stepVaults, vaultState} from './vault.js';
import {vesselHeatStep, type VesselHeatReading} from './vessel-heat.js';
import {sharedPhysics} from './physics.js';
import {updateNavigationFrame, type NavigationFrameFlight} from './navigation-frame.js';
import {
  observationDemand,
  advanceObservations,
  type ObservationVessel,
  type ObservationMap,
  type ObservationState
} from './observation.js';
import {
  frozenSurfaceState,
  overWater,
  surfaceRelativeVelocity,
  surfaceAngularVelocity,
  surfaceOrientation,
  surfaceVelocity,
  type FrozenSurfaceSubject,
  type FrozenSurfaceState
} from './surface-frame.js';
import {pendingBurns, type BurnScheduleVessel} from './burn-schedule.js';
import * as T from 'three';
import {spec} from './catalog.js';
import {isParked, type ParkedVessel} from './ground-rest.js';
import {LEFT_FAR, atRestAlone, endOf, fallAt, fallOf, setDown, type Fall} from './left-alone.js';
import {settleChutes, type ParachuteState} from './recovery.js';
import {partCenter} from './aero.js';
export {isParked} from './ground-rest.js';
import {canControl, fleet, type FleetNode} from './fleet.js';
import {PRIMARY, hasAir} from './bodies.js';
import {named} from './body-names.js';
import {nearEdges} from './coast-orbit.js';
import {bodyOrbitState, bodyState, referenceBody, type BodyState, type OrbitState} from './celestial.js';
import {
  coastDrift,
  coastStepLimit,
  type CoastLimitReason,
  type CoastStepLimitOptions
} from './coast-orbit.js';
import {powerStep, type PowerPart, type PowerReading, type ChargeMap} from './power.js';
import {generate, tellGenerator, type GeneratorReading} from './grain-power.js';
import {THERMAL, type ThermalState, type ThermalMap} from './thermal.js';
import {VACUUM, bodyAir} from './planet.js';
import {pushesWithLight} from './light-drive.js';
import {engineBurn} from './resources.js';
import {centerOfMass} from './center-of-mass.js';

export type CoastPart = import('./aero.js').AeroPart & PowerPart;
export interface CoastTelemetry {
  power: PowerReading;
  force: T.Vector3;
  torque: T.Vector3;
  engineForce: T.Vector3;
  commands: {pitch: number; yaw: number; roll: number};
  stallCount: number;
  contacts: number;
  /** Written by each coast step; absent on a vessel that has not stepped yet. */ atmosphere?: {
    density: number;
    pressure: number;
    temperature: number;
  };
  engine: string;
}
export interface CoastVessel
  extends ParkedVessel, BurnScheduleVessel, NavigationFrameFlight, ObservationVessel, FleetNode<CoastVessel> {
  parts: readonly CoastPart[];
  stats: {com: T.Vector3; mass: number};
  vesselId: string;
  vesselName?: string | null;
  throttle: number;
  failureDynamics?: boolean;
  thermal: ThermalMap;
  loopTemperature: number;
  heat: VesselHeatReading | null;
  charge: ChargeMap;
  observations: ObservationMap;
  chutes?: ReadonlyMap<string, ParachuteState>;
  orbit?: OrbitState | null;
  lastThrust: number;
  engineThrust: Map<string, number>;
  rcsJets: readonly import('./rcs.js').RcsJet[];
  maxAltitude: number;
  /** Partial until the vessel's first step (contacts starts at 0); each coast step writes a full CoastTelemetry. */ telemetry: Partial<CoastTelemetry> &
    Pick<CoastTelemetry, 'contacts'>;
}
export type CoastMarginVessel = Pick<
  import('./descent.js').DescentVessel,
  'pos' | 'q' | 'stats' | 'vel' | 'universalTime' | 'networks' | 'fuel' | 'started' | 'active'
>;
export interface CoastBlocker {
  reason: string;
  code: string | null;
  vesselId: string | null;
  vesselName: string;
  otherVesselId: string | null;
  otherVesselName: string | null;
  overdue: boolean;
  scheduledTime: number | null;
  /** Of a proximity: how far apart the two are (m), how fast they close in (m/s, negative: they part) and from what distance the rails carry them. */
  near?: {distance: number; closing: number; clear: number};
  /** Seconds until it is over, where that can be told: a fall that ends, two that part. */
  wait?: number;
}
/** A wreck without failure dynamics: carried along the surface/orbit with its attitude frozen. */
interface FrozenCoastUpdate extends FrozenSurfaceState {
  kind: 'frozen';
  v: CoastVessel;
}
interface LiveCoastUpdate {
  kind: 'live';
  heat: VesselHeatReading;
  /** What its generators made, where it has any. */
  made: GeneratorReading | null;
  v: CoastVessel;
  parked: boolean | undefined;
  air: {density: number; pressure: number; temperature: number};
  turn: T.Quaternion;
  pos: T.Vector3;
  vel: T.Vector3;
  q: T.Quaternion;
  charge: ChargeMap;
  thermal: ThermalMap;
  power: PowerReading;
  observations: ObservationMap;
  orbit: OrbitState;
}
/** A vessel nobody flies on its way down (left-alone.ts). */
interface FallingCoastUpdate {
  kind: 'falls';
  v: CoastVessel;
  fall: Fall;
}
export interface CoastOptions {
  input?: boolean;
  /**
   * Vessels nobody flies hold the time no longer than they must (left-alone.ts): what rests rests, and what falls far
   * from the flown craft follows a way down that is worked out once. `kept`: those that are looked at or aimed at.
   * Left out, every vessel keeps its full claim to the physics.
   */
  alone?: {kept: ReadonlySet<object>};
  maxSteps?: number;
  /**
   * Whether this burn plan (a vessel's `maneuver` or `transferGuide`) no longer stops the coast. Given, a plan
   * whose time has passed does not stop it either; without it every pending plan does.
   */
  passed?: (plan: object) => boolean;
  /**
   * The longest step (s), 5 when left out. With a longer one craft on orbits that meet nothing are carried in
   * steps of that length, their light and charge are looked at four times a step, and only the flown craft is
   * watched for meetings: the others pass each other on their rails untouched.
   */
  stride?: number;
}
export interface CoastResult {
  universalTime: number;
  advanced: number;
  steps: number;
  reason: string | null;
  blocker: CoastBlocker | null;
  remaining: number;
  /** With `alone`: vessels whose way down ended; those that are broken no longer belong to the world. */
  ended?: LeftEnd[];
}
export interface LeftEnd {
  vesselId: string;
  fall: Fall;
}

const zero = new T.Vector3(),
  commands = {pitch: 0, yaw: 0, roll: 0};
const center: (v: FrozenSurfaceSubject) => T.Vector3 = centerOfMass;

// Vacuum radiation only. Limit the fractional temperature change rather than
// taking a fixed number of steps per elapsed second; no ablator is consumed.
export function coolVacuum(
  parts: readonly (Shaped & {id: string})[],
  states: ReadonlyMap<string, Pick<ThermalState, 'temperature'>>,
  dt: number
): void {
  return coolStationary(parts, states, dt, {density: 0, temperature: 3});
}
export function coolStationary(
  parts: readonly (Shaped & {id: string})[],
  states: ReadonlyMap<string, Pick<ThermalState, 'temperature'>>,
  dt: number,
  air: {density: number; temperature: number}
): void {
  if (!Number.isFinite(dt) || dt <= 0) throw Error('冷却時間が不正です');
  const wasm = sharedPhysics();
  if (!wasm) throw Error('Rust物理エンジンを読み込めません');
  const ptr = wasm.coast_cooling_prepare(parts.length);
  const buf = new Float64Array(wasm.memory.buffer, ptr, parts.length * 3);
  for (const [i, p] of parts.entries()) {
    const d = spec(p),
      [x, y, z] = d.size,
      temp = states.get(p.id)?.temperature;

    const area = 2 * (x * y + y * z + z * x),
      capacity = Math.max(1, d.mass) * (d.heatCapacity || THERMAL.heatCapacity);
    buf[3 * i] = temp ?? NaN;
    buf[3 * i + 1] = ((d.emissivity || THERMAL.emissivity) * THERMAL.sigma * area) / capacity;
    buf[3 * i + 2] = (air.density * 10 * area) / capacity;
  }
  const status = wasm.coast_cooling_step(dt, air.density > 1e-9 ? air.temperature : 3);
  const done = status < 0 ? -status - 1 : status;
  for (let i = 0; i < done; i++) {
    const state = states.get(parts[i].id);
    if (!state) throw Error('真空冷却の温度が不正です');
    state.temperature = buf[3 * i];
  }
  if (status < 0) throw Error('真空冷却の温度が不正です');
  if (done !== parts.length) throw Error('真空冷却の計算上限です');
}

function deadline(v: BurnScheduleVessel, passed?: CoastOptions['passed']): number {
  const burn = pendingBurns(v).find(b => {
    const plan = b.kind === 'transfer' ? v.transferGuide : v.maneuver;
    return !passed || !(b.overdue || (plan && passed(plan)));
  });
  return burn ? burn.cutoff + 15 : Infinity;
}

/** `powered`: for a craft that lands by its engine although there is air. */
export function coastSurfaceMargin(v: CoastMarginVessel, powered = false): number {
  const o = bodyOrbitState(center(v), v.vel, v.universalTime),
    fall = Math.max(0, -o.vertical);
  if ((hasAir(o.body) && !powered) || fall < 5) return 1000;
  // Under light a craft goes past worlds at hundreds of km/s and brakes over millions of km: the margin is time, not way.
  if (v.networks.groups.some(g => g.engines.some(pushesWithLight))) return 1000 + fall * 20;
  const thrust = [
      ...engineBurn(
        v.networks,
        new Map<string, number>(v.fuel),
        v.started ? v.active : new Set(),
        1,
        0,
        0.001
      ).values()
    ].reduce((a, b) => a + b, 0),
    net = thrust / v.stats.mass - o.gravity;
  // Leave braking distance plus ten seconds for attitude/input, even though
  // actual steering and manual throttle can need more. Never promise a landing.
  const brakingSpeed = o.periapsis < 1000 ? o.speed : fall;
  return net > 0
    ? 1000 + brakingSpeed * 10 + (1.5 * brakingSpeed * brakingSpeed) / (2 * net)
    : 1000 + brakingSpeed * 20;
}

/** The edge of a sphere of influence a vessel is close to, by the name of its moon. */
function edgeName(v: CoastVessel): string {
  const at = center(v),
    time = v.universalTime,
    off = (moon: ReturnType<typeof nearEdges>[number]) =>
      Math.abs(at.distanceTo(bodyState(moon, time).position) - moon.sphereOfInfluence),
    [nearest] = [...nearEdges(referenceBody(at, time))].sort((a, b) => off(a) - off(b));
  return nearest.id === PRIMARY.id ? '母星の重力圏の境界' : named('モナカ重力圏の境界', nearest);
}
function blocker(
  reason: string,
  v: CoastVessel,
  code: string | null = null,
  other: CoastVessel | null = null
): CoastBlocker {
  const scheduled = pendingBurns(v)[0]?.time ?? null;
  return {
    reason,
    code,
    vesselId: coastAnchor(v),
    vesselName: v.vesselName || '名称未設定の機体',
    otherVesselId: other ? coastAnchor(other) : null,
    otherVesselName: other?.vesselName || null,
    overdue: code === 'maneuver' && scheduled !== null && scheduled < v.universalTime,
    scheduledTime: code === 'maneuver' ? scheduled : null
  };
}
export function coastBlocker(root: CoastVessel, options: CoastOptions = {}): CoastBlocker | null {
  return worldCoastBlocker(fleet(root), root.universalTime, root, options);
}
/** How long a fall that holds the time still lasts, worked out anew every few seconds of it. */
const lasting = new WeakMap<CoastVessel, {made: number; end: number}>();
function fallLasts(v: CoastVessel): number {
  let known = lasting.get(v);
  if (!known || Math.abs(v.universalTime - known.made) > 5) {
    known = {made: v.universalTime, end: endOf(fallOf(v, canControl(v)))};
    lasting.set(v, known);
  }
  return Math.max(0, known.end - v.universalTime);
}
/** Metres kept free around two vessels on rails, and the least step (s) worth taking there. */
const CLEARANCE = 100,
  LEAST_STEP = 0.05;
function separation(a: CoastVessel, b: CoastVessel): NonNullable<CoastBlocker['near']> & {step: number} {
  const between = center(b).clone().sub(center(a)),
    distance = between.length(),
    velocity = b.vel.clone().sub(a.vel),
    fastest = velocity.length() + 100;
  return {
    distance,
    closing: distance > 0 ? -velocity.dot(between) / distance : 0,
    clear: CLEARANCE + LEAST_STEP * 2 * fastest,
    step: (Math.max(0, distance - CLEARANCE) / fastest) * 0.5
  };
}
/**
 * Whether two vessels are watched for an encounter: not two wrecks, not two that stand still, and not two
 * pieces that nobody can fly. Dropped stages near each other are no reason to hold up the craft that left
 * them; on rails they pass each other untouched.
 */
function watched(
  a: CoastVessel,
  b: CoastVessel,
  active: CoastVessel,
  parked: (v: CoastVessel) => boolean | undefined
): boolean {
  const steered = (v: CoastVessel) => v === active || v.parts.some(p => spec(p).control);
  return (
    !((a.crashed && !a.failureDynamics) || (b.crashed && !b.failureDynamics)) &&
    !(parked(a) && parked(b)) &&
    (steered(a) || steered(b))
  );
}
/** Seconds of a step in which a vessel nobody flies may cross the edge of a sphere of influence. */
const EDGE_STEP = 1;
const girth = (v: CoastVessel): number =>
  v.parts.reduce(
    (r, p) => Math.max(r, partCenter(p).distanceTo(v.stats.com) + Math.hypot(...spec(p).size) / 2),
    0
  );
/** Two that need no watch where vessels go their way alone: neither is flown, or a dropped piece drifts away from the flown one. */
function passes(
  a: CoastVessel,
  b: CoastVessel,
  active: CoastVessel,
  alone: NonNullable<CoastOptions['alone']>
): boolean {
  const other = a === active ? b : b === active ? a : null;
  if (!other || goesAlone(other, active, alone)) return true;
  if (alone.kept.has(other) || other.parts.some(p => spec(p).control)) return false;
  const {distance, closing} = separation(a, b);
  return closing <= 0 && distance > girth(a) + girth(b);
}
/** With a long stride only the flown craft is watched, and for others that can be flown: a dropped stage goes by untouched. */
const meetsPilot = (a: CoastVessel, b: CoastVessel, active: CoastVessel): boolean =>
  (a === active || b === active) && [a, b].every(v => v === active || v.parts.some(p => spec(p).control));
/** The vessel too near for the rails right now, which only the first coast step would find out; else null. */
export function coastProximity(root: CoastVessel, alone?: CoastOptions['alone']): CoastBlocker | null {
  const vessels = fleet(root);
  for (let i = 0; i < vessels.length; i++)
    for (let j = i + 1; j < vessels.length; j++) {
      const [a, b] = [vessels[i], vessels[j]];
      if ((alone && passes(a, b, root, alone)) || !watched(a, b, root, stillFor(root, alone))) continue;
      const {step, ...near} = separation(a, b);
      if (step < LEAST_STEP)
        return {
          ...blocker('他機体への接近', a, 'proximity', b),
          near,
          ...(near.closing < -0.01 && {wait: (near.clear - near.distance) / -near.closing})
        };
    }
  return null;
}
/** Seconds of approach below which a neighbour is one to fly past at 1×. */
const MEETING = 600;
/**
 * The warp to fall back to when the rails end: 50×, which steps the physics of every vessel, when only
 * another vessel is in the way (a dropped stage beside the craft, or falling into the air); 1× when the
 * flown craft itself has to be flown, or is about to meet somebody.
 */
export function coastFallback(b: CoastBlocker, own: string | null): 1 | 50 {
  if (b.near) return b.near.closing > 0 && b.near.distance / b.near.closing < MEETING ? 1 : 50;
  return b.vesselId !== own && b.code === 'surface' ? 50 : 1;
}
/** The id a blocker names this vessel by. */
export const coastAnchor = (x: CoastVessel): string | null =>
  (x.parts.find(p => spec(p).control) || x.parts[0])?.id ?? null;
/** What tells whether a vessel's engines push (a Flight satisfies it). */
export type DrivenVessel = Pick<
  CoastVessel,
  'parts' | 'started' | 'active' | 'fuel' | 'networks' | 'throttle'
>;
/** Whether a lit engine with propellant pushes at the present throttle: an open throttle alone does not. */
export function enginesPush(v: DrivenVessel): boolean {
  // A lit solid motor thrusts whatever the throttle says, until it is spent.
  if (v.started && v.parts.some(p => spec(p).solidMotor && v.active.has(p.id) && (v.fuel.get(p.id) || 0) > 0))
    return true;
  if (v.throttle === 0) return false;
  // Sample on a copy, with sea-level air as a conservative jet bound. A jet
  // currently in vacuum must not become powered unnoticed on atmospheric entry.
  return [
    ...engineBurn(
      v.networks,
      new Map<string, number>(v.fuel),
      v.started ? v.active : new Set(),
      v.throttle,
      1.225,
      1 / 120
    ).values()
  ].some(force => force > 0);
}
/** The way down each vessel nobody flies is on, for as long as nothing else moves it. */
const falls = new WeakMap<CoastVessel, {fall: Fall; at: T.Vector3}>();
/** Whether a vessel nobody flies is far enough from the flown one, and nobody's business, to go its way alone. */
const goesAlone = (v: CoastVessel, active: CoastVessel, alone: CoastOptions['alone']): boolean =>
  !!alone && v !== active && !alone.kept.has(v) && v.pos.distanceTo(active.pos) > LEFT_FAR;
const followed = (v: CoastVessel): Fall | null => {
  const known = falls.get(v);
  return known && known.at.distanceToSquared(v.pos) < 1 && endOf(known.fall) > v.universalTime
    ? known.fall
    : null;
};
/** The way down a vessel is on that nobody flies, begun where its orbit ends; null while its orbit carries it. */
function fallsNow(v: CoastVessel): Fall | null {
  const known = followed(v);
  if (known) return known;
  const limit = coastStepLimit(center(v), v.vel, v.universalTime, {margin: 1, surfaceMargin: 1});
  if (limit.reason !== 'surface' || limit.dt >= LEAST_STEP) return null;
  const fall = fallOf(v, canControl(v));
  falls.set(v, {fall, at: v.pos.clone()});
  return fall;
}
/** An engine that is left running far away is shut; a solid motor burns out first. */
const shuts = (v: CoastVessel): boolean =>
  !v.parts.some(p => spec(p).solidMotor && v.started && v.active.has(p.id) && (v.fuel.get(p.id) || 0) > 0);
function throttleBlocksCoast(v: CoastVessel, active: CoastVessel, still: boolean): boolean {
  // Keep the pilot's cutoff requirement. Any other vessel may keep the throttle it was left with (a capsule
  // that came home behind its last engine): only an engine that pushes needs physics, and, on a vessel that
  // is not at rest, a drive that the throttle turns (wheels, water screws).
  if (enginesPush(v)) return true;
  if (v.throttle === 0) return false;
  return (
    v === active ||
    (!still && v.parts.some(p => spec(p).poweredWheel === true || spec(p).thrustMedium === 'water'))
  );
}
/** Height (m) above or below the waves within which the middle of a floating vessel lies, beside its size. */
const AFLOAT = 1;
/**
 * Whether a vessel nobody flies has come to rest, on the ground or on the water, as the tracking station
 * judges a recovery: the last of its rocking and sliding is no reason to hold up everybody's time.
 */
function atRest(v: CoastVessel): boolean {
  if (isParked(v)) return true;
  const body = referenceBody(v.pos, v.universalTime),
    c = center(v),
    span = v.parts.reduce((r, p) => Math.max(r, partCenter(p).distanceTo(v.stats.com)), 0),
    height = c.distanceTo(bodyState(body, v.universalTime).position) - body.radius,
    afloat = overWater(c, v.universalTime, body) && Math.abs(height) < span + AFLOAT;
  return (
    v.time > 0.5 &&
    ((!!v.landed && v.landedTime > 0.5) || afloat) &&
    surfaceRelativeVelocity(c, v.vel, v.universalTime, body).length() < 0.8 &&
    v.omega.clone().sub(surfaceAngularVelocity(body)).length() < 0.15
  );
}
/** Whether a vessel stands still for the coast: the flown one strictly, any other as `atRest` says. */
const stillFor = (active: CoastVessel, alone?: CoastOptions['alone']) => (v: CoastVessel) =>
  v === active
    ? isParked(v)
    : atRest(v) || (!!alone && !followed(v) && atRestAlone(v, goesAlone(v, active, alone)));
/** isParked, evaluated at most once per vessel until `clear` (a coast step reads it up to five times). */
function parkedMemo(
  active: CoastVessel,
  alone: CoastOptions['alone']
): {(v: CoastVessel): boolean | undefined; clear(): void} {
  const known = new Map<CoastVessel, boolean | undefined>(),
    still = stillFor(active, alone);
  const parked = (v: CoastVessel): boolean | undefined => {
    if (!known.has(v)) known.set(v, still(v));
    return known.get(v);
  };
  return Object.assign(parked, {clear: () => known.clear()});
}
/** How far from the ground a vessel's rails end, and with a long stride how they are laid (coast-orbit.ts). */
function marginsFor(
  v: CoastVessel,
  active: CoastVessel,
  stride: number,
  alone?: CoastOptions['alone']
): CoastStepLimitOptions {
  // Nobody has to be given room to brake in what goes its way alone.
  if (goesAlone(v, active, alone)) return {margin: 1, surfaceMargin: 1, longest: stride, settled: true};
  if (stride <= 5) return {surfaceMargin: coastSurfaceMargin(v)};
  return {
    ...{longest: stride, settled: true},
    // What nobody can steer needs no room to brake in: a stage left on a low orbit does not hold up the years.
    ...(v !== active && !v.parts.some(p => spec(p).control)
      ? {margin: 1, surfaceMargin: 1}
      : {surfaceMargin: coastSurfaceMargin(v)})
  };
}
function worldCoastBlocker(
  vessels: readonly CoastVessel[],
  universalTime: number,
  active: CoastVessel,
  {input = false, passed, stride = 5, alone}: CoastOptions = {},
  parked: (v: CoastVessel) => boolean | undefined = stillFor(active, alone)
): CoastBlocker | null {
  if (input) return blocker('操作中', active, 'input');
  for (const v of vessels) {
    if (v.universalTime !== universalTime) return blocker('機体の共通時刻が不一致', v, 'clock');
    if (v.crashed && !v.failureDynamics) continue;
    const lone = goesAlone(v, active, alone);
    if (!(lone && shuts(v)) && throttleBlocksCoast(v, active, !!parked(v)))
      return blocker('スロットルが入ったまま', v, 'thrust');
    if (
      [...v.thermal.values()].some(
        s => (s.failed && !v.failureDynamics && !lone) || !Number.isFinite(s.temperature) || s.temperature < 3
      )
    )
      return blocker('熱状態を確認してください', v, 'thermal');
    if (parked(v) || (lone && fallsNow(v))) continue;
    const limit = coastStepLimit(center(v), v.vel, v.universalTime, {
      deadline: deadline(v, passed),
      ...marginsFor(v, active, stride, alone)
    });
    if (limit.dt < 0.05 && !(lone && limit.reason === 'soi'))
      return {
        ...blocker(
          (limit.reason &&
            {surface: '大気・地表への接近', soi: edgeName(v), maneuver: '予定噴射の直前'}[limit.reason]) ||
            '通常物理が必要',
          v,
          limit.reason
        ),
        ...(alone && v !== active && limit.reason === 'surface' && {wait: fallLasts(v)})
      };
  }
  return null;
}

/** Carries a vessel along its way down to `time`; at its end it stands or floats there, or it is told to be broken. */
function follow(v: CoastVessel, fall: Fall, time: number, dt: number, ended: LeftEnd[]): void {
  const {body, end} = fall,
    over = endOf(fall) <= time + 1e-6,
    at = over && end === 'leaves' ? coastFrom(fall, time) : fallAt(fall, time);
  v.universalTime = time;
  v.time += dt;
  v.lastThrust = 0;
  v.engineThrust.clear();
  v.rcsJets = [];
  // Its parachutes are where they are on that way: the flight's own steps may have to go on from there.
  const {status, fraction} = fallAt(fall, time).chute;
  if (status !== 'cut')
    for (const s of v.chutes?.values() ?? [])
      if (s.status !== 'cut' && s.status !== 'landed') Object.assign(s, {status, fraction});
  if (over && (end === 'stands' || end === 'floats')) {
    const down = setDown(v, at.position, time, body, end === 'floats');
    v.pos.copy(down.pos);
    v.q.copy(down.q);
    v.omega.copy(down.omega);
    v.holdQ?.copy(down.q);
    v.vel.copy(surfaceVelocity(center(v), time, body));
    v.landed = end === 'stands';
    v.landedTime = end === 'stands' ? 1 : 0;
    if (v.chutes) settleChutes(v.chutes);
  } else {
    v.pos.copy(at.position).sub(v.stats.com.clone().applyQuaternion(v.q));
    v.vel.copy(at.velocity);
    v.landed = false;
    v.landedTime = 0;
  }
  v.orbit = bodyOrbitState(center(v), v.vel, time);
  if (over) {
    falls.delete(v);
    if (end !== 'leaves') ended.push({vesselId: v.vesselId, fall});
  } else falls.set(v, {fall, at: v.pos.clone()});
}
/** Out of the air again: from there its new orbit carries it. */
function coastFrom(fall: Fall, time: number): BodyState {
  const out = endOf(fall),
    at = fallAt(fall, out);
  return time > out ? coastDrift(at.position, at.velocity, out, time - out) : at;
}
export function coastEligibility(root: CoastVessel, options?: CoastOptions): string | null {
  return coastBlocker(root, options)?.reason ?? null;
}
/**
 * Lane D, for the tracking station: every craft besides the flown one that would hold up fast time, by its id, and why.
 * Each is asked alone; two that are only too near each other are not among them.
 */
export function coastHolds(root: CoastVessel & {vesselId: string}): Map<string, CoastBlocker> {
  const holds = new Map<string, CoastBlocker>();
  for (const v of fleet(root)) {
    // (Of a plan of another craft whose time has passed nothing is expected any more.)
    const held =
      v === root
        ? null
        : worldCoastBlocker([v], root.universalTime, root, {passed: () => false, alone: {kept: new Set()}});
    if (held) holds.set(v.vesselId, held);
  }
  return holds;
}

// All vessels advance together or none do. SAS/RCS torques are suspended in
// this coast mode. Attitude is frozen; stored angular velocity is retained for
// resuming normal physics. UI must explicitly describe this on-rails contract.
// Max 5 seconds per resource sample bounds eclipse/solar sampling error (`stride`: only its average is kept).
export function advanceCoastFleet(
  root: CoastVessel,
  requested: number,
  options: CoastOptions = {}
): CoastResult {
  return advanceWorldCoast(fleet(root), root.universalTime, root.vesselId, requested, options);
}
export function advanceWorldCoast(
  all: readonly CoastVessel[],
  universalTime: number,
  activeVesselId: string,
  requested: number,
  {input = false, maxSteps = 64, passed, stride = 5, alone}: CoastOptions = {}
): CoastResult {
  let vessels = all;
  const ended: LeftEnd[] = [];
  const active = vessels.find(v => v.vesselId === activeVesselId);
  if (
    !active ||
    new Set(vessels.map(v => v.vesselId)).size !== vessels.length ||
    !Number.isFinite(universalTime)
  )
    throw Error('高速航行の世界が不正です');
  if (
    !Number.isFinite(requested) ||
    requested <= 0 ||
    !Number.isInteger(maxSteps) ||
    maxSteps < 1 ||
    maxSteps > 10000
  )
    throw Error('時間加速の要求が不正です');
  if (!(stride >= 5) || !Number.isFinite(stride)) throw Error('時間加速の要求が不正です');
  const far = stride > 5;
  // Vessel state changes only where the updates are applied below; the memo is cleared there.
  const parkedOf = parkedMemo(active, alone);
  if (alone)
    for (const v of vessels) if (v.throttle > 0 && goesAlone(v, active, alone) && shuts(v)) v.throttle = 0;
  let advanced = 0,
    steps = 0,
    blocked = worldCoastBlocker(vessels, universalTime, active, {input, passed, stride, alone}, parkedOf),
    reason = blocked?.reason ?? null;

  while (!reason && advanced < requested && steps < maxSteps) {
    let dt = Math.min(stride, requested - advanced),
      limiting: CoastLimitReason | 'proximity' | null = null,
      limitingVessel: CoastVessel | null = null,
      nearby: CoastVessel | null = null,
      near: CoastBlocker['near'];
    for (const v of vessels) {
      if ((v.crashed && !v.failureDynamics) || parkedOf(v)) continue;
      const lone = goesAlone(v, active, alone),
        fall = lone ? fallsNow(v) : null;
      if (fall) {
        // Its end falls on the end of a step.
        dt = Math.min(dt, Math.max(LEAST_STEP, endOf(fall) - v.universalTime));
        continue;
      }
      const limit = coastStepLimit(center(v), v.vel, v.universalTime, {
        requested: dt,
        deadline: deadline(v, passed),
        ...marginsFor(v, active, stride, alone)
      });
      // Over the edge of a sphere of influence it goes in a stride: a second about the wrong body bends no path.
      if (lone && limit.reason === 'soi') limit.dt = Math.max(limit.dt, Math.min(dt, EDGE_STEP));
      if (limit.dt < dt) {
        dt = limit.dt;
        limiting = limit.reason;
        limitingVessel = v;
        nearby = null;
      }
    }
    // Guard encounters between retained vehicles, including a fast fly-through.
    for (let i = 0; i < vessels.length; i++)
      for (let j = i + 1; j < vessels.length; j++) {
        const a = vessels[i],
          b = vessels[j];
        if (alone && passes(a, b, active, alone)) continue;
        if (!watched(a, b, active, parkedOf) || (far && !meetsPilot(a, b, active))) continue;
        const apart = separation(a, b);
        if (apart.step < dt) {
          dt = apart.step;
          near = {distance: apart.distance, closing: apart.closing, clear: apart.clear};
          limiting = 'proximity';
          limitingVessel = a;
          nearby = b;
        }
      }
    if (dt < LEAST_STEP && dt < requested - advanced) {
      reason =
        (limiting &&
          {
            surface: '大気・地表への接近',
            soi: edgeName(limitingVessel || active),
            maneuver: '予定噴射の直前',
            proximity: '他機体への接近'
          }[limiting]) ||
        '通常物理が必要';
      blocked = blocker(reason, limitingVessel || active, limiting, nearby);
      if (nearby && near) blocked.near = near;
      break;
    }
    const time = universalTime,
      end = time + dt;
    if (end === time) {
      // A completed multi-step request can leave a sub-ULP subtraction residue.
      // Keep the actual clock/advanced amount, without turning this into a hazard.
      if (steps > 0 && dt === requested - advanced && dt <= Number.EPSILON * Math.max(1, Math.abs(time)))
        break;
      reason = '時刻の計算精度の上限';
      blocked = blocker(reason, active, 'precision');
      break;
    }
    // Compute on copies first: a failed propagation cannot split fleet clocks.
    const updates = vessels.map((v): FrozenCoastUpdate | LiveCoastUpdate | FallingCoastUpdate => {
      if (v.crashed && !v.failureDynamics) return {kind: 'frozen', v, ...frozenSurfaceState(v, time, dt)};
      const fall = goesAlone(v, active, alone) && !parkedOf(v) ? fallsNow(v) : null;
      if (fall) return {kind: 'falls', v, fall};
      const c = center(v),
        parked = parkedOf(v),
        body = referenceBody(c, time),
        start = bodyState(body, time);
      const drift: (duration: number) => BodyState = duration => {
        if (!parked) return coastDrift(c, v.vel, time, duration);
        const end = bodyState(body, time + duration),
          turn = surfaceOrientation(duration, body),
          position = c.clone().sub(start.position).applyQuaternion(turn).add(end.position),
          velocity = surfaceVelocity(position, time + duration, body);
        return {position, velocity};
      };
      const next = drift(dt),
        turn = parked ? surfaceOrientation(dt, body) : new T.Quaternion(),
        q = v.q.clone().premultiply(turn),
        air = parked ? bodyAir(body, c.distanceTo(start.position) - body.radius) : VACUUM;
      const charge = new Map<string, number>(v.charge),
        thermal = new Map<string, ThermalState>([...v.thermal].map(([id, s]) => [id, {...s}])),
        observations = new Map<string, ObservationState>(
          [...v.observations].map(([id, s]) => [id, structuredClone(s)])
        );
      coolStationary(v.parts, thermal, dt, air);
      // Light, charge and warmth at the middle of the step, or of each quarter of a long one.
      const looks = dt > 5 ? 4 : 1,
        span = dt / looks;
      let power: PowerReading | undefined,
        heat: VesselHeatReading | undefined,
        made: GeneratorReading | null = null;
      const failed = (id: string) => !!thermal.get(id)?.failed,
        generates = v.parts.some(p => spec(p).generator);
      for (let k = 0; k < looks; k++) {
        const after = (k + 0.5) * span,
          mid = drift(after),
          midQ = parked ? v.q.clone().premultiply(surfaceOrientation(after, body)) : q;
        power = powerStep(
          v.parts,
          charge,
          mid.position,
          midQ,
          commands,
          false,
          span,
          time + after,
          observationDemand(v)
        );
        advanceObservations(
          {
            ...v,
            landed: parked,
            pos: mid.position.clone().sub(v.stats.com.clone().applyQuaternion(midQ)),
            q: midQ,
            vel: mid.velocity,
            universalTime: time + after
          },
          observations,
          power,
          span
        );
        // The heat loop over the same span: no engines in a coast; sunlight and the power drawn as sampled.
        // Equipment does not fail inside a coast step; the flight's own steps decide that.
        const inside = heat?.temperature ?? v.loopTemperature,
          around = {
            thrust: new Map<string, number>(),
            consumption: power.consumption,
            eclipse: power.eclipse,
            density: air.density,
            airTemperature: air.temperature,
            failed
          };
        heat = vesselHeatStep(v.parts, inside, span, around);
        if (!generates) continue;
        const beside = heat.engines + heat.sunlight + heat.electrical;
        made = generate({parts: v.parts, charge}, span, inside, beside, air, failed);
        if (made) heat = vesselHeatStep(v.parts, inside, span, {...around, waste: made.waste});
      }
      if (!power || !heat) throw Error('時間加速の要求が不正です');
      stepVaults(v.parts, thermal, dt);
      heat.state = vaultState(v.parts, thermal) ?? heat.state;
      return {
        heat,
        made,
        kind: 'live',
        v,
        parked,
        air,
        turn,
        pos: next.position.clone().sub(v.stats.com.clone().applyQuaternion(q)),
        vel: next.velocity,
        q,
        charge,
        thermal,
        power,
        observations,
        orbit: bodyOrbitState(next.position, next.velocity, end)
      };
    });
    for (const u of updates) {
      const v = u.v;
      if (u.kind === 'falls') {
        follow(v, u.fall, end, dt, ended);
        continue;
      }
      v.pos.copy(u.pos);
      v.vel.copy(u.vel);
      v.universalTime = end;
      if (u.kind === 'frozen') {
        v.q.copy(u.q);
        v.omega.copy(u.omega);
        if (v.holdQ) v.holdQ.premultiply(u.turn).normalize();
        v.orbit = bodyOrbitState(center(v), v.vel, end);
        continue;
      }
      v.time += dt;
      v.q.copy(u.q);
      if (u.parked) {
        v.omega.copy(surfaceAngularVelocity(referenceBody(center(v), end)));
        if (v.holdQ) v.holdQ.premultiply(u.turn);
      }
      v.charge = u.charge;
      v.observations = u.observations;
      v.thermal = u.thermal;
      v.loopTemperature = u.heat.temperature;
      v.heat = u.heat;
      v.orbit = u.orbit;
      v.landed = u.parked;
      // (On the water too, where the flight's own steps would need a second for it.)
      if (u.parked && v.chutes) settleChutes(v.chutes);
      v.landedTime = u.parked ? Math.max(0.500001, v.landedTime) + dt : 0;
      v.lastThrust = 0;
      v.engineThrust.clear();
      v.rcsJets = [];
      if (u.orbit.bodyId !== 'sun') v.maxAltitude = Math.max(v.maxAltitude, u.orbit.altitude);
      updateNavigationFrame(v);
      v.telemetry = {
        power: u.power,
        force: zero.clone(),
        torque: zero.clone(),
        engineForce: zero.clone(),
        commands: {...commands},
        stallCount: 0,
        contacts: 0,
        atmosphere: u.air,
        engine: 'Kepler coast'
      };
      tellGenerator(v, u.made, u.charge);
    }
    if (ended.length)
      vessels = all.filter(v => !ended.some(e => e.vesselId === v.vesselId && e.fall.end === 'broken'));
    parkedOf.clear();
    universalTime = end;
    advanced += dt;
    steps++;
    blocked = worldCoastBlocker(vessels, universalTime, active, {passed, stride, alone}, parkedOf);
    reason = blocked?.reason ?? null;
  }
  return {
    universalTime,
    advanced,
    steps,
    reason,
    blocker: blocked,
    remaining: Math.max(0, requested - advanced),
    ...(alone && {ended})
  };
}
