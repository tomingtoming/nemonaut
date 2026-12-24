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
  sinks,
  groundVelocity,
  velocityOver,
  velocityThrough,
  type Drag,
  type Goal,
  type Motion
} from './lander-guidance.js';
import {
  afterBurn,
  burnGoal,
  fixedUnit,
  forecastLanding,
  goalOn,
  levelPlace,
  naturalPlace,
  passage,
  type LanderBurn,
  type LanderCraft,
  type LandingForecast
} from './lander-forecast.js';
import {hasAir} from './bodies.js';
import type {CelestialBody} from './celestial.js';
import {bodyAir} from './planet.js';
import {PLAIN} from './azuki-ground.js';
import {hasRelief, levelNear, reliefAt, tooSteep} from './terrain.js';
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
/** The free path of the craft meets the ground without any burn: in thin air also from a little over it. */
export function falling(m: Motion, body: CelestialBody): boolean {
  const c = conic(m, body.mu);
  return c.low < body.radius + (sinks(body) ? DIPS[0] + PLAIN + 1000 : 400) && (c.energy < 0 || !c.climbing);
}
/** Up to here (s) a way down is a matter of patience; what is waited beyond it, on rails, costs next to nothing. */
const SOON = 4000,
  WAITING = 0.006;
/**
 * Seconds to wait until the turning ground brings a place under the orbit, or as near to it as it comes within one
 * turn: the first such pass and the nearest. None where waiting gains nothing.
 */
function passesOver(m: Motion, body: CelestialBody, unit: T.Vector3): number[] {
  const {period} = conic(m, body.mu),
    day = Math.abs(body.rotationPeriod);
  if (!day || !(period < day / 2)) return [];
  const normal = m.r.clone().cross(m.v).normalize(),
    off = (t: number) =>
      Math.abs(Math.asin(T.MathUtils.clamp(goalUnit({body, unit}, m.t + t).dot(normal), -1, 1))),
    n = 96,
    row = Array.from({length: n + 2}, (_, i) => off((day * i) / n)),
    least = Math.min(...row),
    // (Two degrees are thirty metres a second.)
    good = Math.max(least + 0.01, 0.035);
  if (row[0] < least + 0.035) return [];
  const low = row.flatMap((v, i) => (i > 0 && i <= n && v <= row[i - 1] && v <= row[i + 1] ? [i] : [])),
    first = low.find(i => row[i] <= good),
    nearest = low.find(i => row[i] <= least + 1e-6);
  // The burn comes some half a turn before the landing.
  return [...new Set([first, nearest])].flatMap(i =>
    i === undefined ? [] : [Math.max(0, (day * i) / n - 0.75 * period - 400)]
  );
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
  for (let i = 0; i < (body.rotationPeriod ? 12 : 1); i++) {
    found = velocityOver(m.r, goalUnit({body, unit}, arrival), low, body.mu, normal);
    if (!found) return null;
    const before = arrival;
    arrival = m.t + found.time;
    if (i > 2 && Math.abs(arrival - before) < 1) break;
    // (Now the short way round, now the long one: the ground is not where it was reckoned to be.)
    if (i === 11) return null;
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
/** Heights (m) the way down from an orbit is aimed at where there is air: it is the air that brings it lower. */
const DIPS = [18000, 14000, 9000, 5000, 1500];
/**
 * From an orbit down through the air: the same burns as without it, but for a path that ends short of where it
 * would lead, by what the air takes off. Without a target the place is where that is; with one the burn is aimed
 * beyond it, by as much as the last try fell short.
 */
function downThroughAir(m: Motion, goal: Goal, request: LanderRequest, craft: LanderCraft): Way[] {
  const {body, lead, unit} = request,
    ways: Way[] = [];
  for (const dip of DIPS) {
    const low = body.radius + (hasRelief(body) ? PLAIN : 0) + dip;
    if (m.r.length() < low + 100) continue;
    if (unit) {
      const [first] = overTarget(m, request, low, unit, lead)?.burns ?? [];
      if (!first) continue;
      const goalThere = goalOn(goal, unit, request.stand),
        aim = unit.clone(),
        at = fall(m, first.time - m.t, body);
      let burn: LanderBurn | null = first;
      for (let k = 0; burn && k < 6; k++) {
        const down: Motion | null = afterBurn(m, burn, goal, craft.thrust(), craft.drag),
          place = down && falling(down, body) && naturalPlace(down, goalThere, craft);
        if (!place) burn = null;
        else if (place.angleTo(unit) * body.radius < 300) break;
        else {
          aim.add(unit).sub(place).normalize();
          const next = burnOver(at, body, aim, low);
          burn = next && {...next, aim: aim.clone()};
        }
      }
      if (burn) ways.push({burns: [burn], unit, cost: burn.deltaV});
      continue;
    }
    const at = fall(m, lead, body),
      round = at.r.clone().cross(at.v).normalize();
    for (const angle of [80, 125, 150, 170]) {
      const over = at.r
        .clone()
        .normalize()
        .applyAxisAngle(round, (angle * Math.PI) / 180);
      const way = velocityOver(at.r, over, low, body.mu, round);
      if (!way) continue;
      const arrival = at.t + way.time,
        // (As the ground will have turned by then.)
        aimed: LanderBurn = {
          kind: 'over',
          time: at.t,
          arrival,
          low,
          deltaV: way.velocity.sub(at.v).length(),
          aim: fixedUnit(over, {body}, arrival)
        },
        down = afterBurn(m, aimed, goal, craft.thrust(), craft.drag),
        place = down && falling(down, body) && levelPlace(down, goal, craft, request.stand);
      if (place) ways.push({burns: [aimed], unit: place.unit, cost: aimed.deltaV});
    }
  }
  return ways;
}
/** The dearest such burn (m/s): after a turn of the orbit's plane the way down can come out a hundred kilometres off. */
const MOST_TRIM = 120;
/**
 * On the way down already, but still over the air: the small burn at `time` that brings the end of the fall over the
 * target. A tenth of a metre a second is kilometres there. Null where the path leads to it well enough.
 */
export function trimDescent(
  m: Motion,
  goal: Goal,
  craft: LanderCraft,
  time: number
): {burn: LanderBurn | null; off: number} {
  const {body, unit} = goal,
    place = naturalPlace(m, goal, craft),
    off = place ? place.angleTo(unit) * body.radius : Infinity;
  if (!place || off < 400) return {burn: null, off};
  const at = fall(m, time - m.t, body),
    // The lowest point of the path: where, how low and when.
    ahead = at.v
      .clone()
      .cross(at.r.clone().cross(at.v))
      .divideScalar(body.mu)
      .sub(at.r.clone().normalize())
      .normalize(),
    low = conic(at, body.mu).low,
    way = velocityOver(at.r, ahead, low, body.mu, at.r.clone().cross(at.v));
  if (!way) return {burn: null, off};
  const arrival = at.t + way.time,
    start = fixedUnit(ahead, {body}, arrival),
    // Two ways the end can be off: along the path, and to its side (radians).
    side = fixedUnit(at.r.clone().cross(at.v), {body}, arrival),
    front = start.clone().addScaledVector(side, -start.dot(side)).normalize(),
    left = side.clone().cross(front),
    offBy = (p: T.Vector3): [number, number] => {
      const turn = (u: T.Vector3) => Math.atan2(u.dot(left), u.dot(front)),
        round = turn(p) - turn(unit);
      return [
        Math.atan2(Math.sin(round), Math.cos(round)),
        Math.asin(T.MathUtils.clamp(p.dot(side), -1, 1)) - Math.asin(T.MathUtils.clamp(unit.dot(side), -1, 1))
      ];
    },
    // A path bent to the side at the burn is off by the sine of the way from there, nothing half a turn on: the end
    // moves more than the lowest point that is aimed at, where that lies nearer to half a turn.
    from = at.r.clone().normalize(),
    share = Math.sin(from.angleTo(ahead)) / Math.max(0.05, Math.sin(from.angleTo(goalUnit(goal, arrival))));
  let best: {burn: LanderBurn; off: number} | null = null,
    [along, across] = [0, 0],
    [far, wide] = offBy(place),
    pace = 1,
    bend = T.MathUtils.clamp(share, 0.05, 3);
  for (let k = 0; k < 8; k++) {
    const by = [-far * pace, -wide * bend] as const;
    along += by[0];
    across += by[1];
    const aim = front
        .clone()
        .applyAxisAngle(side, along)
        .multiplyScalar(Math.cos(across + Math.asin(start.dot(side))))
        .addScaledVector(side, Math.sin(across + Math.asin(start.dot(side))))
        .normalize(),
      burn: LanderBurn = {kind: 'over', time, arrival, low, deltaV: 0, aim, fine: true},
      wanted = burnGoal(burn, at, goal);
    if (!wanted) break;
    burn.deltaV = wanted.sub(at.v).length();
    const down = afterBurn(m, burn, goal, craft.thrust(), craft.drag),
      next = down && naturalPlace(down, goal, craft);
    if (!next) break;
    const miss = next.angleTo(unit) * body.radius;
    if (!best || miss < best.off) best = {burn, off: miss};
    if (miss < 150) break;
    // What the last step has moved tells how far the next one has to go.
    const [f, w] = offBy(next);
    if (Math.abs(by[0]) > 1e-7 && (f - far) / by[0] > 0.2)
      pace = T.MathUtils.clamp(by[0] / (f - far), 0.2, 3);
    if (Math.abs(by[1]) > 1e-7 && (w - wide) / by[1] > 0.2)
      bend = T.MathUtils.clamp(by[1] / (w - wide), 0.05, 3);
    [far, wide] = [f, w];
  }
  return best && best.off < off / 2 && best.burn.deltaV < MOST_TRIM ? best : {burn: null, off};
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
  drag: Drag
): Way[] {
  const {body, lead} = request,
    ways: Way[] = [],
    airy = !!drag,
    height = airy ? body.radius + request.stand + 3 * GATE_HEIGHT : low;
  for (const share of airy ? [0, 0.15, 0.3, 0.45, 0.6] : [0]) {
    const at = fall(m, airy ? lead * 0.6 + natural * share : Math.min(lead, natural * 0.4), body, drag),
      wind = at.v.clone().sub(groundVelocity(body, at.r)).length();
    if (at.r.length() < height + (airy ? 400 : 1500 - low + body.radius)) continue;
    if (airy && (bodyAir(body, at.r.length() - body.radius).density * wind * wind) / 2 > CALM) continue;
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
  const {body} = request;
  let {unit} = request;
  if (unit && tooSteep(unit, body)) {
    // Beside a slope there may be room: that is where it lands.
    unit = levelNear(unit, body, 2500);
    if (tooSteep(unit, body))
      return {refusal: '目標地点は急な斜面で、近くに降りられる平らな所がありません', elsewhere: true};
  }
  const base = request.stand,
    thrust = craft.thrust(),
    weight = body.mu / body.radius ** 2,
    height = m.r.length() - body.radius - base - reliefAt(unit ?? fixedUnit(m.r, {body}, m.t), body),
    goalAt = (u: T.Vector3): Goal => ({
      body,
      unit: u,
      stand: base + reliefAt(u, body),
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
    const own = levelPlace(m, goalAt(m.r.clone().normalize()), craft, base)?.unit;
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
      if (natural > 30)
        ways.push(
          ...throughTarget(
            m,
            {...request, unit, stand: base + reliefAt(unit, body)},
            low,
            unit,
            natural,
            craft.drag
          )
        );
    }
  } else if (c.energy >= 0 && c.climbing)
    return {
      refusal: body.name + 'から離れています。周回軌道か、' + body.name + 'へ近づく軌道から開始してください'
    };
  else if (c.high > (body.sphereOfInfluence ?? Infinity) && c.climbing)
    return {refusal: 'このままでは' + body.name + 'の重力圏を出ます。先に周回軌道に入ってください'};
  else if (sinks(body)) {
    const goal = goalAt(unit ?? m.r.clone().normalize());
    ways.push(...downThroughAir(m, goal, {...request, unit}, craft));
    // The day may bring the target nearer to the orbit's plane than any burn does cheaply.
    if (unit)
      for (const wait of passesOver(m, body, unit))
        ways.push(...downThroughAir(fall(m, wait, body), goal, {...request, unit}, craft));
  } else if (unit) {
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
    // (Hours on the way down cost electricity: a long way has to save something.)
    const cost = (l: LandingForecast) => {
      const time = l.touchdown - m.t;
      return l.deltaV + (sinks(body) ? HASTE * Math.min(time, SOON) + WAITING * Math.max(0, time - SOON) : 0);
    };
    if (!best || cost(forecast) < cost(best.forecast)) best = {goal, burns: way.burns, forecast};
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
          : c.high - c.low < 0.2 * body.radius
            ? 'この機体では、そこへ降りる道すじが見つかりません'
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
