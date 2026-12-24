import {PLANET, center, orbitState} from './planet.js';
import {terminalBurnThrottle} from './maneuver-thrust-profile.js';
import * as T from 'three';
import {MOON, planetOfMoon, type Satellite} from './bodies.js';
import {named} from './body-names.js';
import {bodyOrbitState, bodyState, advanceCelestialOrbit, satelliteOrbit} from './celestial.js';
import {searchCorrection} from './moon-correction.js';
import {coastDrift} from './coast-orbit.js';
import {lambertArc, type LambertArc} from './lambert.js';
import {predictTrajectory, type TrajectoryResult} from './trajectory.js';
import {captureBurnEstimate, type BurnEstimateVessel, type CaptureBurnEstimate} from './lunar-capture.js';
import {engineBurn, type FuelNetworks} from './resources.js';
import {centerOfMass} from './center-of-mass.js';
/** One instantaneous departure burn found on the parking conic. */
export interface LunarDepartureCandidate {
  plannedAt: number;
  time: number;
  position: import('three').Vector3;
  velocity: import('three').Vector3;
  impulse: import('three').Vector3;
  afterVelocity: import('three').Vector3;
  deltaV: number;
  duration: number;
  offset: number;
  /**
   * Of a departure that stays in the plane of its own orbit although the moon's is another one: the Δv (m/s) of
   * the second burn, on the way (moon-correction.ts), that turns it there.
   */
  mend?: number;
  /** Of the way to a tilted moon: what the burn into a low circle there takes (m/s), for the choice among them. */
  capture?: number;
}
/** A candidate whose coast prediction reaches the Moon safely. */
export interface LunarDepartureSearchPlan extends LunarDepartureCandidate {
  /** The moon it goes to. */
  moon: Satellite;
  prediction: TrajectoryResult;
}
/** A searched plan after the finite-burn check; finite is set unless an earlier warning stopped the check. */
export interface LunarDeparturePlan extends LunarDepartureSearchPlan {
  burn: CaptureBurnEstimate;
  startTime: number;
  warnings: string[];
  ready: boolean;
  finite?: TrajectoryResult;
}
export interface LunarDepartureSearchOptions {
  accept?: ((plan: LunarDepartureSearchPlan) => boolean) | null;
  moon?: Satellite;
}
/** The vessel fields the lunar departure planner reads (a Flight satisfies it). */
export interface LunarDepartureVessel extends BurnEstimateVessel {
  throttle: number;
  pos: import('three').Vector3;
  q: import('three').Quaternion;
  vel: import('three').Vector3;
  universalTime: number;
  time: number;
  stats: {mass: number; com: import('three').Vector3};
  networks: Pick<FuelNetworks, 'groups'>;
}

// Search departure time on the actual parking conic. No seed position, clock,
// circularisation or propellant reset is applied to the vessel.
export function searchLunarDeparture(
  position: import('three').Vector3,
  velocity: import('three').Vector3,
  time: number,
  {accept = null, moon: goal = MOON}: LunarDepartureSearchOptions = {}
): LunarDepartureSearchPlan {
  // Seconds before the first candidate, departure phases per parking orbit, and orbits searched.
  const preparation = 120,
    phases = 48,
    periods = 2;
  // (The home planet stands still in the frame; another one moves with its moons.)
  const parent = planetOfMoon(goal.id),
    about = parent ?? PLANET,
    placeOf = (t: number) => (parent ? bodyState(parent, t) : HOME_AT),
    stateOf = (r: T.Vector3, v: T.Vector3, t: number) =>
      parent ? bodyOrbitState(r, v, t, parent) : orbitState(r, v);
  const orbit = stateOf(position, velocity, time);
  if (!orbit.stable || orbit.apoapsis + about.radius >= goal.orbitRadius - goal.sphereOfInfluence)
    throw Error(
      parent
        ? named('モナカの安全な周回軌道から計画してください', parent)
        : '母星の安全な待機軌道から計画してください'
    );
  if (!Number.isFinite(time) || time < 0) throw Error(named('モナカ遷移探索の条件が不正です', goal));
  const candidates: LunarDepartureCandidate[] = [],
    [lowest, highest] = goal.guide.pass,
    // A moon whose orbit lies in another plane is met directly only when it will stand near the craft's own.
    tilted =
      goal.orbit.inclination > 0 &&
      Math.abs(satelliteOrbit(goal, time).normal.dot(orbit.normal)) < Math.cos((1 * Math.PI) / 180);
  for (let i = 0; i < phases * periods; i++) {
    const delay = preparation + (orbit.period * i) / phases,
      departureTime = time + delay,
      at = coastDrift(position, velocity, time, delay),
      start = placeOf(departureTime),
      from = at.position.clone().sub(start.position);
    for (const duration of goal.guide.durations)
      for (const offset of tilted ? [...goal.guide.aims, FLAT] : goal.guide.aims) {
        const moon = bodyState(goal, departureTime + duration),
          end = placeOf(departureTime + duration),
          radial = moon.position.clone().sub(end.position).normalize(),
          target =
            offset === FLAT
              ? moon.position.clone().sub(end.position).projectOnPlane(orbit.normal)
              : moon.position.clone().addScaledVector(radial, offset).sub(end.position);
        let arc: LambertArc;
        try {
          arc = lambertArc(from, target, duration, about.mu, orbit.normal);
        } catch {
          continue;
        }
        if (parent) {
          arc.departure.add(start.velocity);
          arc.arrival.add(end.velocity);
        }
        const impulse = arc.departure.clone().sub(at.velocity),
          deltaV = impulse.length(),
          after = stateOf(at.position, arc.departure, departureTime);
        if (deltaV > 1500 || deltaV < 0.5 || after.periapsis < about.atmosphereTop + 1000) continue;
        candidates.push({
          plannedAt: time,
          time: departureTime,
          position: at.position,
          velocity: at.velocity,
          impulse,
          afterVelocity: arc.departure,
          deltaV,
          duration,
          offset,
          ...(tilted ? {capture: captureCost(goal, arc.arrival.clone().sub(moon.velocity).length())} : {})
        });
      }
  }
  candidates.sort((a, b) => a.deltaV - b.deltaV);
  if (tilted) withSecondBurn(candidates, goal);
  let firstSafe: LunarDepartureSearchPlan | null = null;
  for (const candidate of candidates.slice(0, 32)) {
    const prediction = predictTrajectory(candidate.position, candidate.afterVelocity, candidate.time, {
      duration: Math.min(604800, candidate.duration * 1.6),
      samples: 160,
      moon: goal
    });
    if (
      (candidate.mend !== undefined && !prediction.events.some(e => e.type === 'enter-moon')) ||
      (reaches(prediction, goal) &&
        prediction.closest.altitude > lowest &&
        prediction.closest.altitude < highest &&
        !prediction.closest.atBoundary &&
        prediction.reason === 'duration')
    ) {
      const plan = {...candidate, prediction, moon: goal};
      firstSafe ??= plan;
      if (!accept || accept(plan)) return plan;
    }
  }
  if (firstSafe) return firstSafe;
  throw Error(named('探索範囲内に安全なモナカ接近案が見つかりません', goal));
}

/** The home planet as a place to start from. */
const HOME_AT = {position: center, velocity: new T.Vector3()};
/** The aim of a departure in the plane of the craft's own orbit: the place under or over the moon in that plane. */
const FLAT = -1;
/** Seconds from the departure to the soonest second burn. */
const SECOND_AFTER = 3600;
/** What a second burn has to save (m/s) to be worth its trouble. */
const SECOND_WORTH = 40;
/**
 * Of the departures in the plane of the orbit keeps the cheapest for each flight time, with what the second burn
 * takes that turns them into the moon's; the list is in the order of the whole cost then.
 */
function withSecondBurn(candidates: LunarDepartureCandidate[], goal: Satellite): void {
  const flat = candidates.filter(c => c.offset === FLAT),
    kept: LunarDepartureCandidate[] = [];
  for (const duration of goal.guide.durations) {
    const cheapest = flat.find(c => c.duration === duration);
    if (!cheapest) continue;
    const after = bodyOrbitState(cheapest.position, cheapest.afterVelocity, cheapest.time),
      second = searchCorrection(after, goal, {lead: SECOND_AFTER});
    if (second) kept.push({...cheapest, mend: second.deltaV});
  }
  const cost = (c: LunarDepartureCandidate) =>
      c.deltaV + (c.capture ?? 0) + (c.mend === undefined ? 0 : c.mend + SECOND_WORTH),
    all = [...candidates.filter(c => c.offset !== FLAT), ...kept].sort((a, b) => cost(a) - cost(b));
  candidates.splice(0, candidates.length, ...all);
}
/** The burn (m/s) from a pass that comes in with this speed into a circle at the height it is aimed at. */
function captureCost({mu, radius, guide}: Satellite, speed: number): number {
  const r = radius + guide.mend.aim;
  return Math.sqrt(speed * speed + (2 * mu) / r) - Math.sqrt(mu / r);
}
/** Whether the predicted path comes to this moon, and to no other one before. */
const reaches = (prediction: TrajectoryResult, moon: Satellite): boolean => {
  const first = prediction.events.find(e => e.type === 'enter-moon');
  return first?.type === 'enter-moon' && first.bodyId === moon.id;
};
export function lunarDeparturePlan(vessel: LunarDepartureVessel, moon: Satellite = MOON): LunarDeparturePlan {
  if (vessel.throttle !== 0) throw Error(named('噴射を停止してからモナカ遷移を計画してください', moon));
  captureBurnEstimate(vessel, 1);
  // Every plan the search returns has passed through accept, which completes it in place.
  const evaluated = new Map<LunarDepartureSearchPlan, LunarDeparturePlan>();
  const found = searchLunarDeparture(centerOfMass(vessel), vessel.vel, vessel.universalTime, {
      moon,
      accept: plan => {
        const result = evaluateFiniteDeparture(vessel, plan);
        evaluated.set(plan, result);
        return result.ready;
      }
    }),
    result = evaluated.get(found);
  if (!result) throw Error(named('モナカ遷移案の有限噴射を確認できません', moon));
  return result;
}

// The cheapest instantaneous burn may collide once its real duration is used.
// Test other candidates before reporting that the vessel has no usable plan.
function evaluateFiniteDeparture(
  vessel: LunarDepartureVessel,
  search: LunarDepartureSearchPlan
): LunarDeparturePlan {
  const burn = captureBurnEstimate(vessel, search.deltaV),
    warnings: string[] = [],
    plan = Object.assign(search, {burn, startTime: search.time - burn.duration / 2, warnings});
  if (!plan.burn.enough) plan.warnings.push('現在の点火段では推進剤が不足しています');
  if (plan.startTime - vessel.universalTime < 60) plan.warnings.push('姿勢調整の60秒を確保できません');
  if (plan.warnings.length) return Object.assign(plan, {ready: false});
  const at = coastDrift(
      centerOfMass(vessel),
      vessel.vel,
      vessel.universalTime,
      plan.startTime - vessel.universalTime
    ),
    fuel = new Map<string, number>(vessel.fuel),
    direction = plan.impulse.clone().normalize();
  let pos = at.position,
    vel = at.velocity,
    time = plan.startTime,
    mass = vessel.stats.mass,
    left = plan.deltaV;
  for (let i = 0; i < 144000 && left >= 0.5; i++) {
    const dt = 1 / 120,
      before = [...fuel.values()].reduce((a, b) => a + b, 0),
      throttle = terminalBurnThrottle(left);
    const thrust = [...engineBurn(vessel.networks, fuel, vessel.active, throttle, 0, dt).values()].reduce(
        (a, b) => a + b,
        0
      ),
      used = before - [...fuel.values()].reduce((a, b) => a + b, 0);
    if (thrust <= 0) break;
    const next = advanceCelestialOrbit(pos, vel, direction.clone().multiplyScalar(thrust / mass), dt, time);
    pos = next.pos;
    vel = next.vel;
    time += dt;
    left -= (thrust / mass) * dt;
    mass -= used;
  }
  const [lowest, highest] = plan.moon.guide.pass,
    finite = predictTrajectory(pos, vel, time, {
      duration: plan.duration * 1.6,
      samples: 160,
      moon: plan.moon
    });
  if (plan.mend !== undefined) {
    // As flown it needs its second burn a little otherwise: that is what counts.
    const second =
      left < 0.5 && searchCorrection(bodyOrbitState(pos, vel, time), plan.moon, {lead: SECOND_AFTER});
    if (second) plan.mend = second.deltaV;
    else plan.warnings.push(named('有限噴射では安全なモナカ接近を確認できません', plan.moon));
  } else if (
    left >= 0.5 ||
    !reaches(finite, plan.moon) ||
    finite.closest.altitude < lowest ||
    finite.closest.altitude > highest ||
    finite.closest.atBoundary ||
    finite.reason !== 'duration'
  )
    plan.warnings.push(named('有限噴射では安全なモナカ接近を確認できません', plan.moon));
  return Object.assign(plan, {finite, ready: plan.warnings.length === 0});
}

export function lunarDepartureNode(
  plan: LunarDeparturePlan,
  vessel: Pick<LunarDepartureVessel, 'universalTime' | 'time'>
): import('./maneuver-node.js').ManeuverNodeRecord {
  if (!plan.ready) throw Error(plan.warnings.join(' / '));
  if (plan.plannedAt !== vessel.universalTime)
    throw Error(named('時刻が進んだためモナカ遷移案を再計算してください', plan.moon));
  const finite = plan.finite;
  if (!finite) throw Error(named('有限噴射のモナカ接近予測がありません', plan.moon));
  return {
    universalTime: plan.startTime,
    time: vessel.time + plan.startTime - vessel.universalTime,
    position: plan.position.toArray(),
    velocity: plan.afterVelocity.toArray(),
    impulse: plan.impulse.toArray(),
    remaining: plan.impulse.toArray(),
    complete: false,
    departure: {
      midTime: plan.time,
      duration: plan.burn.duration,
      deltaV: plan.deltaV,
      periapsis: plan.mend === undefined ? finite.closest.altitude : plan.moon.guide.mend.aim,
      ...(plan.mend === undefined ? {} : {mend: plan.mend}),
      // (Absent for the Moon, as in the files that were written before there was another.)
      ...(plan.moon.id === MOON.id ? {} : {body: plan.moon.id})
    }
  };
}
