import * as T from 'three';
import {spec, type Part} from './catalog.js';
import {SUN, clearHeight, hasAir, satelliteById} from './bodies.js';
import {named} from './body-names.js';
import {advanceCelestialOrbit, bodyOrbitState, circlesMoon, type OrbitState} from './celestial.js';
import {apsisPlan} from './orbit-plan.js';
import {coastDrift} from './coast-orbit.js';
import {fuelNetworks, engineBurn, type EngineSet} from './resources.js';
import {centerOfMass} from './center-of-mass.js';

/** The vessel fields captureBurnEstimate reads. */
export interface BurnEstimateVessel {
  parts: readonly Part[];
  started: boolean;
  active: EngineSet;
  fuel: ReadonlyMap<string, number>;
  stats: {mass: number};
}
/** The vessel fields lunarCapturePlan / captureNode read. */
export interface LunarCaptureVessel extends BurnEstimateVessel {
  universalTime: number;
  time: number;
  pos: T.Vector3;
  vel: T.Vector3;
  q: T.Quaternion;
  throttle: number;
  stats: {mass: number; com: T.Vector3};
}
/** Full-throttle finite burn estimate from the lit engines (SI units). */
export interface CaptureBurnEstimate {
  duration: number;
  fuelRequired: number;
  fuelRemaining: number;
  thrust: number;
  acceleration: number;
  enough: boolean;
  achievableDeltaV: number;
  /** Of a burn that runs through several stages (staged-burn.ts): how many, and its acceleration `t` seconds on. */
  stages?: number;
  push?: (t: number) => number;
}
export interface LunarCapturePlan {
  time: number;
  midTime: number;
  startTime: number;
  deltaV: number;
  burn: CaptureBurnEstimate;
  position: T.Vector3;
  velocity: T.Vector3;
  impulse: T.Vector3;
  afterVelocity: T.Vector3;
  afterOrbit: import('./celestial.js').OrbitState;
  periapsis: number;
  warnings: string[];
  ready: boolean;
}

// Reference finite burn with the actual active fuel networks. This is a
// thrust-duration estimate, not an attitude/gravity simulation or autopilot.
export function captureBurnEstimate(vessel: BurnEstimateVessel, deltaV: number): CaptureBurnEstimate {
  if (!Number.isFinite(deltaV) || deltaV <= 0) throw Error('減速量が不正です');
  const engines = vessel.parts.filter(
    p => vessel.started && vessel.active.has(p.id) && spec(p).thrust && spec(p).thrustMedium === 'independent'
  );
  if (!engines.length) throw Error('点火済みのロケットエンジンが必要です（スロットルは0）');
  for (const p of engines) {
    const axis = new T.Vector3(0, 1, 0).applyEuler(new T.Euler(...p.r));
    if (axis.angleTo(new T.Vector3(0, 1, 0)) > 0.01)
      throw Error('主エンジンの推力軸を機体の上方向へ揃えてください');
  }
  const active = new Set(engines.map(p => p.id)),
    fuel = new Map(vessel.fuel),
    networks = fuelNetworks(vessel.parts),
    initialMass = vessel.stats.mass;
  let delivered = 0,
    time = 0,
    consumed = 0,
    thrust = 0;
  const sum = (map: ReadonlyMap<string, number>) => [...map.values()].reduce((a, b) => a + b, 0),
    initialFuel = sum(fuel);
  for (let i = 0; i < 12000 && delivered < deltaV; i++) {
    const dt = 0.1,
      before = sum(fuel),
      forces = engineBurn(networks, fuel, active, 1, 0, dt),
      force = [...forces.values()].reduce((a, b) => a + b, 0),
      used = before - sum(fuel);
    if (i === 0) thrust = force;
    if (force <= 0) break;
    const mass = initialMass - consumed,
      increment = used > 0 ? ((force * dt) / used) * Math.log(mass / (mass - used)) : (force * dt) / mass;
    const fraction = Math.min(1, (deltaV - delivered) / increment);
    delivered += increment * fraction;
    time += dt * fraction;
    consumed += used * fraction;
  }
  return {
    duration: time,
    fuelRequired: consumed,
    fuelRemaining: initialFuel - consumed,
    thrust,
    acceleration: thrust / initialMass,
    enough: delivered >= deltaV - 1e-6,
    achievableDeltaV: delivered
  };
}

/** Whether the burn as it is flown, in one direction and with its time, leaves a closed orbit clear of ground and air. */
function staysAfter(
  middle: {position: T.Vector3; velocity: T.Vector3},
  impulse: T.Vector3,
  burn: CaptureBurnEstimate,
  mass: number,
  midTime: number
): boolean {
  const start = coastDrift(middle.position, middle.velocity, midTime, -burn.duration / 2),
    n = Math.max(40, Math.ceil(burn.duration / 2)),
    dt = burn.duration / n,
    direction = impulse.clone().normalize();
  let pos = start.position,
    vel = start.velocity;
  for (let i = 0; i < n; i++) {
    const now = midTime - burn.duration / 2 + i * dt,
      push = burn.push?.((i + 0.5) * dt) ?? burn.thrust / (mass - (burn.fuelRequired * (i + 0.5)) / n),
      next = advanceCelestialOrbit(pos, vel, direction.clone().multiplyScalar(push), dt, now);
    pos = next.pos;
    vel = next.vel;
  }
  const o = bodyOrbitState(pos, vel, midTime + burn.duration / 2);
  return circlesMoon(o) && o.periapsis > clearHeight(o.body);
}
/** The braking (m/s) at the lowest point of a path that lets it reach no farther than `high` (m from the centre). */
export function ellipseDeltaV(o: OrbitState, high: number): number {
  const {mu, radius} = o.body,
    low = radius + o.periapsis;
  return Math.sqrt(2 * (o.energy + mu / low)) - Math.sqrt(2 * mu * (1 / low - 1 / (low + high)));
}
/** Of its sphere of influence: how far out the wide ellipse reaches. Far enough to cost little, near enough to stay. */
export const WIDE = 0.5;
/** `across`: the same burn through the stages after the lit one, where that does not hold it (staged-burn.ts). */
export function lunarCapturePlan(
  vessel: LunarCaptureVessel,
  across?: (deltaV: number) => {burn: CaptureBurnEstimate; why: string},
  /** Into an ellipse that reaches so far (m from the centre) instead of the circle at the lowest point. */
  high?: number
): LunarCapturePlan {
  const time = vessel.universalTime,
    pos = centerOfMass(vessel),
    orbit = bodyOrbitState(pos, vessel.vel, time);
  const moon = satelliteById(orbit.bodyId),
    about = (text: string) => named(text, moon);
  if (!moon) throw Error('衛星の重力圏へ入ってから計画してください');
  if (vessel.throttle !== 0) throw Error('スロットルを0にしてから計画してください');
  if (orbit.energy < 0 && orbit.apoapsis + moon.radius < moon.sphereOfInfluence)
    throw Error(about('既にモナカ重力圏内の周回軌道です'));
  if (orbit.vertical >= 0) throw Error(about('モナカの近点を通過済みです。次回の接近を計画してください'));
  if (orbit.periapsis < clearHeight(moon))
    throw Error(
      about(
        hasAir(moon) && orbit.periapsis > 0
          ? '近点がモナカの大気の中です。先に大気より上へ上げてください'
          : '近点がモナカに近すぎます。先に衝突を避ける軌道へ修正してください'
      )
    );
  const peri = apsisPlan(orbit).periapsis;
  if (!peri || peri.time === null || !Number.isFinite(peri.time) || peri.time <= 0)
    throw Error(about('モナカの近点を通過済み、または到達時刻を求められません'));
  if (peri.deltaV === null) throw Error('近点での減速量を求められません');
  const deltaV = high === undefined ? -peri.deltaV : ellipseDeltaV(orbit, high);
  if (!(deltaV > 0.5)) throw Error('近点での減速量を求められません');
  const {burn, why} = across?.(deltaV) ?? {burn: captureBurnEstimate(vessel, deltaV), why: ''},
    midTime = time + peri.time,
    startTime = midTime - burn.duration / 2;
  const at = coastDrift(pos, vessel.vel, time, peri.time),
    atOrbit = bodyOrbitState(at.position, at.velocity, midTime);
  if (atOrbit.bodyId !== moon.id) throw Error(about('近点の前にモナカ重力圏を離れる軌道です'));
  const impulse = atOrbit.relativeVelocity.clone().normalize().multiplyScalar(-deltaV),
    afterVelocity = at.velocity.clone().add(impulse),
    afterOrbit = bodyOrbitState(at.position, afterVelocity, midTime);
  const warnings: string[] = [];
  if (!burn.enough)
    warnings.push(
      '現在の点火段では推進剤または噴射時間が不足' + (why && '。自動では次段へ進めません：' + why)
    );
  if (startTime - time < 60) warnings.push('噴射開始までの姿勢調整時間が不足（60秒必要）');
  const localScale = Math.sqrt((moon.radius + orbit.periapsis) ** 3 / moon.mu);
  // At a planet hundreds of metres a second have to go: a long burn is flown ahead rather than refused.
  if (
    burn.duration > localScale * 0.1 &&
    !(moon.parent === SUN.id && burn.enough && staysAfter(at, impulse, burn, vessel.stats.mass, midTime))
  )
    warnings.push('長時間噴射のため瞬間噴射の予測との差が大きい');
  return {
    time,
    midTime,
    startTime,
    deltaV,
    burn,
    position: at.position,
    velocity: at.velocity,
    impulse,
    afterVelocity,
    afterOrbit,
    periapsis: orbit.periapsis,
    warnings,
    ready: warnings.length === 0
  };
}

export function captureNode(
  plan: LunarCapturePlan,
  vessel: Pick<LunarCaptureVessel, 'universalTime' | 'time'>
): import('./maneuver-node.js').ManeuverNodeRecord {
  if (!plan.ready) throw Error(plan.warnings.join(' / '));
  if (plan.time !== vessel.universalTime) throw Error('時刻が進んだため周回案を再計算してください');
  return {
    universalTime: plan.startTime,
    time: vessel.time + plan.startTime - vessel.universalTime,
    position: plan.position.toArray(),
    velocity: plan.afterVelocity.toArray(),
    impulse: plan.impulse.toArray(),
    remaining: plan.impulse.toArray(),
    complete: false,
    capture: {
      midTime: plan.midTime,
      duration: plan.burn.duration,
      deltaV: plan.deltaV,
      periapsis: plan.periapsis,
      ...(plan.burn.stages && {staged: true as const})
    }
  };
}
