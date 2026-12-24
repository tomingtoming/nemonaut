// Which way down the powered landing takes: from an orbit, a flyby or a fall, to a chosen target or to a
// place of its own choice. Candidates are compared by their Δv on the conics and the best is flown ahead
// (lander-forecast.ts); what cannot work is refused here, with its numbers, before an engine is lit. Pure.
import * as T from 'three';
import {
  GATE_HEIGHT,
  Thrust,
  fall,
  goalUnit,
  ignitionLoads,
  groundVelocity,
  velocityOver,
  velocityThrough,
  type Goal,
  type Motion
} from './lander-guidance.js';
import {
  burnGoal,
  fixedUnit,
  forecastLanding,
  naturalPlace,
  passage,
  type LanderBurn,
  type LanderCraft,
  type LandingForecast
} from './lander-forecast.js';
import {hasAir} from './bodies.js';
import type {CelestialBody} from './celestial.js';
import {atmosphere} from './planet.js';
export interface LanderRequest {
  body: CelestialBody;
  /** The target in the body's fixed frame; null: wherever it is convenient. */
  unit: T.Vector3 | null;
  stand: number;
  touchdown: number;
  /** Seconds the craft needs before its first burn, and for a turn of 60°. */
  lead: number;
  turn: number;
}
export interface LanderPlan {
  goal: Goal;
  burns: LanderBurn[];
  forecast: LandingForecast;
}
export interface LanderRefusal {
  refusal: string;
  /** The place could not be reached, but the craft can land elsewhere. */
  elsewhere?: boolean;
  /** The ground nearest to the target that needs no turn of the orbit (fixed frame). */
  near?: T.Vector3;
}
/** What a second of waiting is worth (m/s) in the comparison of two ways down. */
const PATIENCE = 0.004,
  HASTE = 0.02;
/** Δv left over that a landing must be planned with, as a share of what it needs. */
export const RESERVE = 0.04;
const conic = (m: Motion, mu: number) => {
  const radius = m.r.length(),
    energy = m.v.lengthSq() / 2 - mu / radius,
    h = m.r.clone().cross(m.v),
    e = Math.sqrt(Math.max(0, 1 + (2 * energy * h.lengthSq()) / (mu * mu)));
  return {
    energy,
    low: h.lengthSq() / mu / (1 + e),
    high: energy < 0 ? (-mu / (2 * energy)) * (1 + e) : Infinity,
    period: energy < 0 ? 2 * Math.PI * Math.sqrt((-mu / (2 * energy)) ** 3 / mu) : Infinity,
    climbing: m.r.dot(m.v) > 0
  };
};
/** The free path of the craft meets the ground without any burn. */
export function falling(m: Motion, body: CelestialBody): boolean {
  const c = conic(m, body.mu);
  return c.low < body.radius + 400 && (c.energy < 0 || !c.climbing);
}
/** How high over the target the lowest point of the way down lies: what the braking burn will sink. */
function passHeight(body: CelestialBody, thrust: Thrust): number {
  const burn = Math.sqrt(body.mu / body.radius) / Math.max(0.1, thrust.now()),
    weight = body.mu / body.radius ** 2;
  return Math.min(0.15 * body.radius, 600 + GATE_HEIGHT + 0.12 * weight * burn * burn);
}
/** The braking burn leaves the nose far from upright: a slow craft gets the height to turn in. */
const gateFor = (height: number, turn: number): number =>
  Math.min(Math.max(GATE_HEIGHT, 13 * turn), Math.max(4, height / 2));
interface Way {
  ignite?: number;
  burns: LanderBurn[];
  unit: T.Vector3;
  cost: number;
}
/** The burn at `m` that passes over `unit` (fixed frame); the body turns on meanwhile. */
function burnOver(m: Motion, body: CelestialBody, unit: T.Vector3, low: number): LanderBurn | null {
  const normal = m.r.clone().cross(m.v);
  let arrival = m.t,
    found: ReturnType<typeof velocityOver> = null;
  for (let i = 0; i < (body.rotationPeriod ? 4 : 1); i++) {
    found = velocityOver(m.r, goalUnit({body, unit}, arrival), low, body.mu, normal);
    if (!found) return null;
    arrival = m.t + found.time;
  }
  // Nearly straight below or half way round, the plane of the new orbit is a matter of centimetres.
  if (!found || found.angle < 0.25 || Math.abs(found.angle - Math.PI) < 0.12 || found.angle > 6) return null;
  return {kind: 'over', time: m.t, arrival, low, deltaV: found.velocity.sub(m.v).length()};
}
/** The speed left to brake at the end of a burn's path. */
function arrivalSpeed(b: LanderBurn, m: Motion, g: Goal): number {
  const v = burnGoal(b, m, g);
  if (!v) return Infinity;
  return Math.sqrt(Math.max(0, v.lengthSq() + 2 * g.body.mu * (1 / b.low - 1 / m.r.length())));
}
/** The best single burn over a target within the coming orbit. */
function overTarget(
  m: Motion,
  request: LanderRequest,
  low: number,
  unit: T.Vector3,
  from: number
): Way | null {
  const {body} = request,
    c = conic(m, body.mu),
    reach = body.sphereOfInfluence ?? Infinity,
    goal = {body, unit, stand: request.stand, touchdown: request.touchdown},
    cost = (t: number) => {
      const at = fall(m, t, body),
        radius = at.r.length();
      if (radius < low + 100 || radius > reach) return null;
      const burn = burnOver(at, body, unit, low);
      if (!burn) return null;
      return {
        burn,
        cost: burn.deltaV + arrivalSpeed(burn, at, goal) + PATIENCE * (burn.arrival - m.t)
      };
    },
    most = Number.isFinite(c.period)
      ? c.period
      : c.climbing
        ? 0
        : Math.max(60, passage(m, {...goal, unit: m.r.clone().normalize()}, 0, 200000)),
    n = 180;
  let best: {burn: LanderBurn; cost: number} | null = null,
    when = 0;
  for (let i = 0; i <= n; i++) {
    const t = from + (most * i) / n,
      way = cost(t);
    if (way && (!best || way.cost < best.cost)) [best, when] = [way, t];
  }
  if (!best) return null;
  for (let step = most / n / 2; step > 0.5; step /= 2)
    for (const t of [when - step, when + step]) {
      const way = t >= from ? cost(t) : null;
      if (way && way.cost < best.cost) [best, when] = [way, t];
    }
  return {burns: [best.burn], unit, cost: best.cost};
}
/** Turns the orbit over the target first, then comes down on the next pass. */
function overTargetInTwo(m: Motion, request: LanderRequest, low: number, unit: T.Vector3): Way | null {
  const {body, lead} = request,
    c = conic(m, body.mu);
  if (!Number.isFinite(c.period) || c.low < body.radius + 1000 || hasAir(body)) return null;
  const goal = {body, unit, stand: request.stand, touchdown: request.touchdown},
    n = 90;
  let best: Way | null = null,
    before = NaN;
  // Over the target already, but for what the way down itself corrects.
  if (Math.abs(Math.asin(m.r.clone().cross(m.v).normalize().dot(unit))) < 0.01) return null;
  for (let i = 0; i <= n; i++) {
    const t = lead + (c.period * i) / n,
      side = fall(m, t, body).r.normalize().dot(unit);
    if (side * before < 0) {
      // A quarter of the way round from the target the turn is no more than the angle between the planes.
      let low1 = t - c.period / n,
        high = t;
      for (let k = 0; k < 20; k++) {
        const mid = (low1 + high) / 2;
        if (fall(m, mid, body).r.dot(unit) * before > 0) low1 = mid;
        else high = mid;
      }
      const at = fall(m, high, body),
        burn: LanderBurn = {kind: 'plane', time: at.t, arrival: at.t, low, deltaV: 0},
        v = burnGoal(burn, at, goal);
      if (v) {
        burn.deltaV = v.clone().sub(at.v).length();
        const then = overTarget({...at, v}, request, low, unit, Math.max(lead, 30 + burn.deltaV / 2));
        if (then) {
          const cost = burn.deltaV + then.cost + PATIENCE * high;
          if (!best || cost < best.cost) best = {burns: [burn, ...then.burns], unit, cost};
        }
      }
    }
    before = side;
  }
  return best;
}
/** A place that is reached soon and cheaply from here. */
function anywhere(m: Motion, request: LanderRequest, low: number): Way | null {
  const {body, lead} = request,
    c = conic(m, body.mu),
    reach = body.sphereOfInfluence ?? Infinity;
  let best: Way | null = null;
  const bound = Number.isFinite(c.period),
    n = bound ? 36 : 1;
  for (let i = 0; i < n; i++) {
    const at = fall(m, lead + (bound ? (c.period * i) / n : 0), body),
      radius = at.r.length();
    if (radius < low + 100 || radius > reach) continue;
    const up = at.r.clone().normalize(),
      round = at.r.clone().cross(at.v).normalize();
    for (let angle = 40; angle <= 178; angle += bound ? 6 : 2) {
      if (Math.abs(angle - 180) < 7) continue;
      const over = up.clone().applyAxisAngle(round, (angle * Math.PI) / 180);
      let unit = fixedUnit(over, {body}, at.t),
        burn = burnOver(at, body, unit, low);
      // The ground turns on until the craft is there: the place that is below it then.
      for (let k = 0; body.rotationPeriod && burn && k < 3; k++) {
        unit = fixedUnit(over, {body}, burn.arrival);
        burn = burnOver(at, body, unit, low);
      }
      if (!burn) continue;
      const goal = {body, unit, stand: request.stand, touchdown: request.touchdown},
        cost = burn.deltaV + arrivalSpeed(burn, at, goal) + (bound ? HASTE : 0) * (burn.arrival - m.t);
      if (!best || cost < best.cost) best = {burns: [burn], unit, cost};
    }
  }
  return best;
}
/** Above this dynamic pressure (Pa) no burn across the wind is planned: the craft could not hold it. */
const CALM = 700;
/** Bends a fall over to the target. In the air the aim is moved by what the drag takes off the way. */
function throughTarget(
  m: Motion,
  request: LanderRequest,
  low: number,
  unit: T.Vector3,
  natural: number,
  drag: number
): Way[] {
  const {body, lead} = request,
    ways: Way[] = [],
    airy = drag > 0,
    height = airy ? body.radius + request.stand + 3 * GATE_HEIGHT : low;
  for (const share of airy ? [0, 0.15, 0.3, 0.45, 0.6] : [0]) {
    const at = fall(m, airy ? lead * 0.6 + natural * share : Math.min(lead, natural * 0.4), body, drag),
      wind = at.v.clone().sub(groundVelocity(body, at.r)).length();
    if (at.r.length() < height + (airy ? 400 : 1500 - low + body.radius)) continue;
    if (airy && (atmosphere(at.r.length() - body.radius).density * wind * wind) / 2 > CALM) continue;
    const rest = airy ? passage(at, {body, unit, stand: request.stand, touchdown: 0}, drag, 4000) : natural;
    for (let i = 0; i < (airy ? 12 : 40); i++) {
      const time = airy ? rest * (0.8 + 0.05 * i) : rest * 0.35 * 1.045 ** i,
        arrival = at.t + time,
        aim = unit.clone();
      let v: T.Vector3 | null = null,
        end: Motion | null = null;
      for (let k = 0; k < (airy ? 4 : 1); k++) {
        const to = goalUnit({body, unit: aim}, arrival).multiplyScalar(height);
        v = velocityThrough(at.r, to, time, body.mu, at.r.clone().cross(at.v));
        if (!v) break;
        end = fall({...at, v}, time, body, drag);
        if (airy)
          aim
            .add(unit)
            .sub(fixedUnit(end.r, {body}, end.t))
            .normalize();
      }
      if (!v || !end) continue;
      const deltaV = v.clone().sub(at.v).length(),
        sink = Math.max(0, -end.v.dot(end.r.clone().normalize()));
      ways.push({
        burns: [{kind: 'through', time: at.t, arrival, low: height, deltaV, ...(airy ? {aim} : {})}],
        unit,
        // A steep arrival has its weight to carry as well.
        cost: deltaV + end.v.sub(groundVelocity(body, end.r)).length() + 0.15 * sink
      });
    }
  }
  return ways.sort((a, b) => a.cost - b.cost).slice(0, 3);
}
const ms = (v: number) => Math.round(v).toLocaleString('en-US') + ' m/s';
/** Whether a flown-ahead landing can be started; '' or why not. */
export function forecastRefusal(f: LandingForecast): string {
  if (f.dry || f.left < RESERVE * f.deltaV)
    return (
      'Δvが足りません（必要 約' +
      ms(f.deltaV) +
      // Enough on paper, but nothing left for what goes otherwise than planned.
      (f.left > 0 ? '＋予備 ' + ms(RESERVE * f.deltaV) : '') +
      '・残り ' +
      ms(f.deltaV + f.left) +
      '）'
    );
  return '';
}
const lands = (f: LandingForecast, touchdown: number): boolean =>
  f.speed < touchdown + 3 && f.lowest > 5 && f.load < 1.3 && f.miss < 150;
export function planLanding(
  m: Motion,
  request: LanderRequest,
  craft: LanderCraft
): LanderPlan | LanderRefusal {
  const {body, unit} = request,
    thrust = craft.thrust(),
    weight = body.mu / body.radius ** 2,
    height = m.r.length() - body.radius - request.stand,
    goalAt = (u: T.Vector3): Goal => ({
      body,
      unit: u,
      stand: request.stand,
      touchdown: request.touchdown,
      turn: request.turn,
      gate: gateFor(height, request.turn)
    });
  if (!thrust.now()) return {refusal: '噴射できるエンジンと推進剤がありません'};
  const strongest = Math.max(...thrust.stages.map(s => s.acceleration)) * thrust.share;
  if (strongest < weight * 1.15)
    return {
      refusal:
        '推力が足りません（' +
        body.name +
        'の地表での推力重量比 ' +
        (strongest / weight).toFixed(2) +
        '。1.15以上が必要）'
    };
  const c = conic(m, body.mu),
    low = body.radius + passHeight(body, thrust),
    ways: Way[] = [];
  if (falling(m, body)) {
    const own = naturalPlace(m, goalAt(m.r.clone().normalize()), craft);
    if (!own) {
      if (!unit)
        return {
          refusal:
            '地表までに止まれません（高度 ' +
            Math.round(m.r.length() - body.radius).toLocaleString('en-US') +
            ' m・' +
            ms(m.v.clone().sub(groundVelocity(body, m.r)).length()) +
            '）。推力を進行方向と逆へ向けて全開にしてください'
        };
    } else if (!unit) ways.push({burns: [], unit: own, cost: 0});
    if (unit) {
      for (const ignite of ignitionLoads(craft.drag)) ways.push({burns: [], unit, cost: 0, ignite});
      const natural = passage(m, goalAt(unit), craft.drag, 40000);
      if (natural > 30) ways.push(...throughTarget(m, request, low, unit, natural, craft.drag));
    }
  } else if (c.energy >= 0 && c.climbing)
    return {
      refusal: body.name + 'から離れています。周回軌道か、' + body.name + 'へ近づく軌道から開始してください'
    };
  else if (c.high > (body.sphereOfInfluence ?? Infinity) && c.climbing)
    return {refusal: 'このままでは' + body.name + 'の重力圏を出ます。先に周回軌道に入ってください'};
  else if (unit) {
    const one = overTarget(m, request, low, unit, request.lead),
      two = overTargetInTwo(m, request, low, unit);
    for (const way of [one, two]) if (way) ways.push(way);
    ways.sort((a, b) => a.cost - b.cost);
  } else {
    const way = anywhere(m, request, low);
    if (way) ways.push(way);
  }
  let best: LanderPlan | null = null,
    short: LandingForecast | null = null;
  for (const way of ways) {
    const goal = {...goalAt(way.unit), ...(way.ignite ? {ignite: way.ignite} : {})},
      forecast = forecastLanding(m, goal, craft, way.burns);
    if (forecastRefusal(forecast) || !lands(forecast, request.touchdown)) {
      const need = forecastLanding(m, goal, {...craft, thrust: () => craft.thrust(true)}, way.burns);
      if (lands(need, request.touchdown) && (!short || need.deltaV < short.deltaV))
        short = {...need, left: thrust.left() - need.deltaV};
      continue;
    }
    if (!best || forecast.deltaV < best.forecast.deltaV) best = {goal, burns: way.burns, forecast};
  }
  if (best) return best;
  if (!unit)
    return {refusal: short ? forecastRefusal(short) || 'Δvが足りません' : 'ここからは安全に降りられません'};
  // On its way down it comes to where it falls, in an orbit to what lies under it.
  const {near, off} = falling(m, body)
      ? {near: naturalPlace(m, goalAt(unit), craft) ?? undefined, off: 0}
      : underOrbit(m, body, unit),
    why =
      off > 0.5
        ? '軌道面が目標から ' + off.toFixed(1) + '° ずれています：'
        : near && falling(m, body)
          ? 'このまま落ちる所から ' +
            Math.round((near.angleTo(unit) * body.radius) / 1000).toLocaleString('en-US') +
            (short ? ' km 離れています：' : ' km 離れていて、ここからは届きません')
          : '';
  return {
    refusal:
      why +
      ((short && forecastRefusal(short)) ||
        (falling(m, body)
          ? near
            ? ''
            : 'ここからは目標地点に届きません'
          : '目標へ向けた降下を計算できません（円に近い低い軌道からは計算できます）')),
    elsewhere: true,
    near
  };
}
/** The ground under the orbit nearest to `unit`, and the angle between the two (degrees). */
function underOrbit(m: Motion, body: CelestialBody, unit: T.Vector3): {near: T.Vector3; off: number} {
  const normal = m.r.clone().cross(m.v).normalize(),
    to = goalUnit({body, unit}, m.t),
    side = to.dot(normal);
  return {
    near: fixedUnit(to.addScaledVector(normal, -side), {body}, m.t),
    off: (Math.abs(Math.asin(T.MathUtils.clamp(side, -1, 1))) * 180) / Math.PI
  };
}
