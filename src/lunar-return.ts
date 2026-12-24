import * as T from 'three';
import {terminalBurnThrottle} from './maneuver-thrust-profile.js';
import {PRIMARY, orbitingById, planetOfMoon, satelliteById, homeMoonById, type Satellite} from './bodies.js';
import {named} from './body-names.js';
import {
  bodyState,
  circlesMoon,
  referenceBody,
  bodyOrbitState,
  advanceCelestialOrbit,
  type OrbitState,
  type BodyState
} from './celestial.js';
import {PLANET} from './planet.js';
import {keplerDrift, coastDrift} from './coast-orbit.js';
import {captureBurnEstimate, type LunarCaptureVessel, type CaptureBurnEstimate} from './lunar-capture.js';
import {engineBurn, type FuelNetworks} from './resources.js';
import {centerOfMass} from './center-of-mass.js';
import {homeBurnNear, homeWindow, searchHome} from './home-pass.js';
import {followEncounter} from './moon-encounter.js';
import {apsisPlan} from './orbit-plan.js';

// The lunar conic is followed to its actual SOI radius, then translated using
// the ephemeris at that epoch. No parent-planet velocity is added twice.
export interface LunarEscape {
  time: number;
  position: T.Vector3;
  velocity: T.Vector3;
  orbit: OrbitState;
}
export interface ReturnCandidate {
  time: number;
  position: T.Vector3;
  velocity: T.Vector3;
  impulse: T.Vector3;
  afterVelocity: T.Vector3;
  deltaV: number;
  exit: LunarEscape;
}
export interface LunarReturnSearch extends ReturnCandidate {
  plannedAt: number;
  targetPeriapsis: number;
}
export interface LunarReturnOptions {
  targetPeriapsis?: number;
  phases?: number;
  preparation?: number;
}
export interface FiniteReturnBurn {
  exit: LunarEscape;
  duration: number;
  remainingFuel: number;
}
export interface LunarReturnPlan extends LunarReturnSearch {
  burn: CaptureBurnEstimate;
  startTime: number;
  warnings: string[];
  finite: FiniteReturnBurn | null;
  ready: boolean;
}
export interface LunarReturnVessel extends LunarCaptureVessel {
  networks: Pick<FuelNetworks, 'groups'>;
}
/** Where a path leaves the sphere of influence of the moon or the planet it is about; null when it stays. */
export function lunarEscape(position: T.Vector3, velocity: T.Vector3, time: number): LunarEscape | null {
  const body = orbitingById(referenceBody(position, time).id);
  if (!body) return null;
  const moon = bodyState(body, time),
    r = position.clone().sub(moon.position),
    v = velocity.clone().sub(moon.velocity);
  if (v.lengthSq() / 2 - body.mu / r.length() <= 0) return null;
  let high = 60,
    at: BodyState | undefined;
  for (let i = 0; i < 16; i++) {
    at = keplerDrift(r, v, body.mu, high);
    if (at.position.length() >= body.sphereOfInfluence) break;
    high *= 2;
  }
  if (!at || at.position.length() < body.sphereOfInfluence) return null;
  let low = 0;
  for (let i = 0; i < 40; i++) {
    const mid = (low + high) / 2,
      next = keplerDrift(r, v, body.mu, mid);
    if (next.position.length() < body.sphereOfInfluence) low = mid;
    else high = mid;
  }
  // A millisecond past the crossing avoids ambiguous floating-point membership at the SOI.
  at = keplerDrift(r, v, body.mu, high + 0.001);
  const epoch = time + high + 0.001,
    endMoon = bodyState(body, epoch);
  const pos = at.position.add(endMoon.position),
    vel = at.velocity.add(endMoon.velocity),
    orbit = bodyOrbitState(pos, vel, epoch);
  if (orbit.bodyId !== body.parent) return null;
  return {time: epoch, position: pos, velocity: vel, orbit};
}

/**
 * The height above the planet at which an orbit that leaves the Moon passes the planet, null when it does not
 * leave or does not come back to it.
 */
export function homePeriapsis(o: OrbitState): number | null {
  if (!homeMoonById(o.bodyId) || o.energy <= 0) return null;
  const exit = lunarEscape(
    o.r.clone().add(o.center),
    o.relativeVelocity.clone().add(o.bodyVelocity),
    o.universalTime
  );
  return exit && exit.orbit.energy < 0 ? exit.orbit.periapsis : null;
}
/** About a moon, but on no closed orbit: the craft leaves its sphere of influence again (or hits it first). */
export const passesMoon = (o: OrbitState): boolean => !!satelliteById(o.bodyId) && !circlesMoon(o);

export function returnCandidate(
  position: T.Vector3,
  velocity: T.Vector3,
  time: number,
  deltaV: number
): ReturnCandidate | null {
  if (!Number.isFinite(deltaV) || deltaV <= 0) throw Error('帰還噴射量が不正です');
  const orbit = bodyOrbitState(position, velocity, time);
  if (!homeMoonById(orbit.bodyId) && !planetOfMoon(orbit.bodyId)) return null;
  const impulse = orbit.relativeVelocity.clone().normalize().multiplyScalar(deltaV),
    afterVelocity = velocity.clone().add(impulse),
    exit = lunarEscape(position, afterVelocity, time);
  if (!exit || exit.orbit.energy >= 0 || exit.orbit.vertical >= 0) return null;
  return {time, position: position.clone(), velocity: velocity.clone(), impulse, afterVelocity, deltaV, exit};
}

/** Whether a lowest point (m) is one to come back at: in the air of home, or over that of another planet. */
const within = (periapsis: number, planet: Satellite | null): boolean =>
  planet
    ? periapsis > planet.guide.pass[0] && periapsis < planet.guide.pass[1]
    : periapsis >= 10000 && periapsis < PLANET.atmosphereTop;
// A bounded first search over one orbit. Refinement changes burn magnitude,
// preserving the sampled orbital phase and the actual lunar orbital plane.
export function searchLunarReturn(
  position: T.Vector3,
  velocity: T.Vector3,
  time: number,
  {targetPeriapsis = 35000, phases = 48, preparation = 120}: LunarReturnOptions = {}
): LunarReturnSearch {
  if (
    !Number.isFinite(targetPeriapsis) ||
    !within(targetPeriapsis, planetOfMoon(referenceBody(position, time).id)) ||
    !Number.isInteger(phases) ||
    phases < 8 ||
    phases > 192 ||
    !Number.isFinite(preparation) ||
    preparation < 60
  )
    throw Error('帰還探索条件が不正です');
  const orbit = bodyOrbitState(position, velocity, time);
  if (!circlesMoon(orbit) || orbit.periapsis < 1000)
    throw Error(named('モナカ重力圏内の安全な周回軌道から計画してください', orbit.body));
  let best: ReturnCandidate | null = null;
  for (let phase = 0; phase < phases; phase++) {
    const delay = preparation + (orbit.period * phase) / phases,
      epoch = time + delay,
      at = coastDrift(position, velocity, time, delay),
      o = bodyOrbitState(at.position, at.velocity, epoch);
    const minimum = Math.sqrt((2 * orbit.body.mu) / o.r.length()) - o.speed;
    let prior: ReturnCandidate | null = null;
    for (const excess of [5, 20, 50, 100, 175, 275, 400, 600, 900]) {
      const candidate = returnCandidate(at.position, at.velocity, epoch, minimum + excess);
      if (
        candidate &&
        prior &&
        (candidate.exit.orbit.periapsis - targetPeriapsis) * (prior.exit.orbit.periapsis - targetPeriapsis) <=
          0
      ) {
        let a = prior,
          b = candidate;
        for (let j = 0; j < 25; j++) {
          const mid = returnCandidate(at.position, at.velocity, epoch, (a.deltaV + b.deltaV) / 2);
          if (!mid) break;
          if ((a.exit.orbit.periapsis - targetPeriapsis) * (mid.exit.orbit.periapsis - targetPeriapsis) <= 0)
            b = mid;
          else a = mid;
        }
        const choice =
          Math.abs(a.exit.orbit.periapsis - targetPeriapsis) <
          Math.abs(b.exit.orbit.periapsis - targetPeriapsis)
            ? a
            : b;
        if (
          Math.abs(choice.exit.orbit.periapsis - targetPeriapsis) < 100 &&
          (!best || choice.deltaV < best.deltaV)
        )
          best = choice;
      }
      prior = candidate;
    }
  }
  if (!best)
    throw Error(
      planetOfMoon(orbit.bodyId)
        ? named('この軌道からモナカを回る軌道へ戻る噴射は見つかりません', planetOfMoon(orbit.bodyId))
        : 'この軌道では探索範囲内に母星帰還案が見つかりません'
    );
  return {...best, plannedAt: time, targetPeriapsis};
}

// Ideal aligned finite burn using the same active fuel network and gravity.
// This bounds the usefulness of the impulsive search before offering a plan.
export function predictReturnBurn(
  vessel: LunarReturnVessel,
  plan: Pick<LunarReturnPlan, 'impulse' | 'time' | 'burn' | 'deltaV'>
): FiniteReturnBurn | null {
  const fuel = new Map<string, number>(vessel.fuel),
    direction = plan.impulse.clone().normalize(),
    start = plan.time - plan.burn.duration / 2;
  const at = coastDrift(centerOfMass(vessel), vessel.vel, vessel.universalTime, start - vessel.universalTime);
  let pos = at.position,
    vel = at.velocity,
    time = start,
    mass = vessel.stats.mass,
    remaining = plan.deltaV;
  for (let i = 0; i < 144000 && remaining >= 0.5; i++) {
    const dt = 1 / 120,
      throttle = terminalBurnThrottle(remaining),
      before = [...fuel.values()].reduce((a, b) => a + b, 0);
    const thrust = [...engineBurn(vessel.networks, fuel, vessel.active, throttle, 0, dt).values()].reduce(
        (a, b) => a + b,
        0
      ),
      used = before - [...fuel.values()].reduce((a, b) => a + b, 0);
    if (thrust <= 0) return null;
    const next = advanceCelestialOrbit(pos, vel, direction.clone().multiplyScalar(thrust / mass), dt, time);
    pos = next.pos;
    vel = next.vel;
    time += dt;
    remaining -= (thrust / mass) * dt;
    mass -= used;
  }
  if (remaining >= 0.5) return null;
  const exit = lunarEscape(pos, vel, time);
  return exit
    ? {exit, duration: time - start, remainingFuel: [...fuel.values()].reduce((a, b) => a + b, 0)}
    : null;
}

/** The seconds a pass keeps free before its burn starts, by default: a turn of any size and its settling. */
const PASS_LEAD = 90;
/** The predicted lowest point may miss the aim by this much (m) after the burn's length is allowed for. */
const PASS_MISS = 500;
/** Why there is no burn left on this pass. */
export const passTooLate = (o: OrbitState): string =>
  named(
    o.periapsis < 0 && o.vertical < 0
      ? 'まもなくモナカに当たります。母星へ帰る噴射は間に合いません。すぐにモナカから離れる向き（天頂）へ噴射してください'
      : 'まもなくモナカの重力圏を出ます。出たあとで、同じ「母星へ帰る」から作れます',
    o.body
  );
/**
 * The return from a path that only passes the Moon: the cheapest burn on it (home-pass.ts), its middle at the
 * moment found, turned a little so that the burn as it is flown, which takes its time, comes home at the aim.
 */
function passReturnPlan(
  vessel: LunarReturnVessel,
  o: OrbitState,
  {targetPeriapsis: aim = 35000, preparation = PASS_LEAD}: LunarReturnOptions
): LunarReturnPlan {
  const now = o.universalTime,
    find = (lead: number) => {
      const found = searchHome(o, {aim, lead, spare: 60 + lead - preparation});
      if (!found)
        throw Error(
          homeWindow(o, {lead, spare: 60 + lead - preparation})
            ? 'この道すじから母星へ帰る噴射は見つかりません'
            : passTooLate(o)
        );
      return found;
    };
  let burnt = find(preparation),
    burn = captureBurnEstimate(vessel, burnt.deltaV);
  if (burnt.time - burn.duration / 2 < now + preparation) {
    burnt = find(preparation + Math.ceil(burn.duration / 2) + 1);
    burn = captureBurnEstimate(vessel, burnt.deltaV);
  }
  const plan = (): LunarReturnPlan => {
    const {time, position, velocity, impulse} = burnt,
      afterVelocity = velocity.clone().add(impulse),
      exit = lunarEscape(position, afterVelocity, time);
    if (!exit) throw Error('この道すじから母星へ帰る噴射は見つかりません');
    return {
      ...{time, position, velocity, impulse, afterVelocity, exit, burn},
      deltaV: impulse.length(),
      plannedAt: now,
      targetPeriapsis: aim,
      startTime: time - burn.duration / 2,
      warnings: [],
      finite: null,
      ready: false
    };
  };
  let made = plan();
  if (!burn.enough) {
    made.warnings.push('現在の点火段では推進剤が不足しています');
    return made;
  }
  let to = aim;
  for (let i = 0; ; i++) {
    made.finite = predictReturnBurn(vessel, made);
    const off = made.finite ? made.finite.exit.orbit.periapsis - aim : 0;
    if (!made.finite || Math.abs(off) <= PASS_MISS || i === 4) break;
    to = Math.max(aim - 500000, to - off);
    const impulse = homeBurnNear(burnt, to);
    if (!impulse || Math.abs(impulse.length() - burnt.deltaV) > 0.2 * burnt.deltaV + 5) break;
    burnt = {...burnt, impulse};
    burn = captureBurnEstimate(vessel, impulse.length());
    if (!burn.enough) break;
    made = plan();
  }
  const home = made.finite?.exit.orbit;
  if (!home || home.energy >= 0 || home.periapsis < 10000 || home.periapsis >= PLANET.atmosphereTop)
    made.warnings.push('有限時間の噴射では母星の大気へ安全に接近する範囲に入りません');
  else {
    const pass = followEncounter(home),
      again = pass?.enter,
      low = apsisPlan(home).periapsis?.time ?? 0;
    if (again != null && again < home.universalTime + low)
      made.warnings.push(
        pass?.body.id === o.bodyId
          ? named(
              '帰り道がもう一度モナカの重力圏を通ります。モナカの重力圏を出たあとで作ってください',
              o.body
            )
          : named('帰り道がモナカの重力圏を通ります。時間をおいて作り直してください', pass?.body)
      );
  }
  made.ready = made.warnings.length === 0;
  return made;
}

export function lunarReturnPlan(
  vessel: LunarReturnVessel,
  options: LunarReturnOptions = {}
): LunarReturnPlan {
  if (vessel.throttle !== 0) throw Error('噴射を停止してから帰還マニューバを作成してください');
  // Check the propulsion configuration before spending work on a search.
  captureBurnEstimate(vessel, 1);
  const present = bodyOrbitState(centerOfMass(vessel), vessel.vel, vessel.universalTime);
  if (passesMoon(present)) return passReturnPlan(vessel, present, options);
  const search = searchLunarReturn(centerOfMass(vessel), vessel.vel, vessel.universalTime, options),
    burn = captureBurnEstimate(vessel, search.deltaV);
  const plan: LunarReturnPlan = {
    ...search,
    burn,
    startTime: search.time - burn.duration / 2,
    warnings: [],
    finite: null,
    ready: false
  };
  if (!plan.burn.enough) plan.warnings.push('現在の点火段では推進剤が不足しています');
  if (plan.startTime - vessel.universalTime < 60) plan.warnings.push('姿勢調整の60秒を確保できません');
  const orbit = bodyOrbitState(plan.position, plan.velocity, plan.time);
  const planet = planetOfMoon(orbit.bodyId);
  if (plan.burn.duration > Math.sqrt(orbit.r.length() ** 3 / orbit.body.mu) * 0.1)
    plan.warnings.push('噴射が長すぎてこの帰還案の適用範囲を越えます');
  plan.finite = plan.warnings.length ? null : predictReturnBurn(vessel, plan);
  if (
    !plan.finite ||
    plan.finite.exit.orbit.energy >= 0 ||
    plan.finite.exit.orbit.vertical >= 0 ||
    !within(plan.finite.exit.orbit.periapsis, planet)
  )
    plan.warnings.push(
      planet
        ? named('有限時間の噴射では、モナカを回る安全な軌道に入りません', planet)
        : '有限時間の噴射では母星の大気へ安全に接近する範囲に入りません'
    );
  plan.ready = plan.warnings.length === 0;
  return plan;
}

export function lunarReturnNode(
  plan: LunarReturnPlan,
  vessel: Pick<LunarCaptureVessel, 'universalTime' | 'time'>
): import('./maneuver-node.js').ManeuverNodeRecord {
  if (!plan.ready) throw Error(plan.warnings.join(' / '));
  if (plan.plannedAt !== vessel.universalTime) throw Error('時刻が進んだため帰還案を再計算してください');
  const finite = plan.finite;
  if (!finite) throw Error('有限噴射の帰還予測がありません');
  const back = finite.exit.orbit.bodyId;
  return {
    universalTime: plan.startTime,
    time: vessel.time + plan.startTime - vessel.universalTime,
    position: plan.position.toArray(),
    velocity: plan.afterVelocity.toArray(),
    impulse: plan.impulse.toArray(),
    remaining: plan.impulse.toArray(),
    complete: false,
    // Back to another planet it is a departure to there.
    ...(back !== PRIMARY.id
      ? {
          departure: {
            midTime: plan.time,
            duration: plan.burn.duration,
            deltaV: plan.deltaV,
            periapsis: finite.exit.orbit.periapsis,
            body: back
          }
        }
      : {
          returnPlan: {
            targetPeriapsis: plan.targetPeriapsis,
            midTime: plan.time,
            duration: plan.burn.duration,
            deltaV: plan.deltaV,
            predictedPeriapsis: finite.exit.orbit.periapsis,
            exitTime: finite.exit.time
          }
        })
  };
}
