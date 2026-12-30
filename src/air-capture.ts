// Into an orbit about a planet with thin air by letting the air do the braking: how low the pass has to go, how much
// lower it would fall to the ground, what it does to the craft, and in how many passes the orbit comes down. Worked
// out on paper with the drag of this craft, tail first, as the landing is (lander-guidance.ts); flown by
// air-capture-pilot.ts. Pure: no DOM, nothing of the flight is touched.
import * as T from 'three';
import type {Satellite} from './bodies.js';
import {altitudeText, untilText} from './map-rows.js';
import {spec} from './catalog.js';
import type {FlightPart} from './core.js';
import {partRotation} from './part-frame.js';
import {bodyAir} from './planet.js';
import {fall, groundVelocity, pull, type Drag, type Motion, type WindHold} from './lander-guidance.js';
import {highestGround} from './terrain.js';
import {THERMAL, type ThermalState} from './thermal.js';
/** Lowest and highest distance from the centre of a path (Infinity: it leaves), and its energy. */
export interface Reach {
  low: number;
  high: number;
  energy: number;
}
export function reachOf(m: Motion, mu: number): Reach {
  const energy = m.v.lengthSq() / 2 - mu / m.r.length(),
    p = m.r.clone().cross(m.v).lengthSq() / mu,
    e = Math.sqrt(Math.max(0, 1 + (2 * energy * p) / mu));
  return {energy, low: p / (1 + e), high: energy < 0 ? p / Math.max(1e-9, 1 - e) : Infinity};
}
export interface AirPass {
  /** Out of the air again; null: it comes down. */
  out: Motion | null;
  /** The greatest push of the wind (Pa) and deceleration (g). */
  pressure: number;
  load: number;
  /** What the air took off (m/s, along the flight). */
  slowed: number;
  /** Each second in the air: its density and temperature, and the speed through it. */
  air: {density: number; temperature: number; speed: number}[];
}
/** The next pass flown ahead from where the craft is; `dense`: as if the air were that much thicker. */
export function passThrough(from: Motion, body: Satellite, drag: Drag, dense = 1): AirPass {
  const top = body.radius + body.atmosphereTop,
    floor = body.radius + highestGround(body) + 500,
    thick: Drag = typeof drag === 'number' ? drag * dense : mach => drag(mach) * dense,
    pass: AirPass = {out: null, pressure: 0, load: 0, slowed: 0, air: []};
  let m = from;
  for (let i = 0; i < 4000 && m.r.length() > top; i++) {
    if (m.r.dot(m.v) > 0) return {...pass, out: m};
    // Straight to the edge would pass over it: nearer and nearer.
    m = fall(m, Math.max(0.5, (m.r.length() - top) / m.v.length() / 1.2), body);
  }
  for (let i = 0; i < 6000; i++) {
    const radius = m.r.length();
    if (radius < floor) return pass;
    if (radius > top && m.r.dot(m.v) > 0) return {...pass, out: m};
    const wind = m.v.clone().sub(groundVelocity(body, m.r)),
      speed = wind.length(),
      {density, temperature} = bodyAir(body, radius - body.radius),
      half = m.r.clone().addScaledVector(m.v, 0.5),
      a = pull(half, m.v, body, thick),
      brake = a
        .clone()
        .addScaledVector(half, body.mu / half.length() ** 3)
        .length();
    pass.pressure = Math.max(pass.pressure, (density * speed * speed) / 2);
    pass.load = Math.max(pass.load, brake / 9.81);
    pass.slowed += brake;
    pass.air.push({density, temperature, speed});
    const v = m.v.clone().add(a);
    m = {r: half.addScaledVector(v, 0.5), v, t: m.t + 1};
  }
  return pass;
}
/**
 * How near the hottest part comes to its limit on such a pass, 1 being the limit, and which it is: the law of the
 * flight's own heating (engine/src/thermal.rs) with no part in the shelter of another.
 */
export function heatOf(
  parts: readonly FlightPart[],
  states: ReadonlyMap<string, ThermalState>,
  air: AirPass['air']
): {share: number; part: FlightPart | null} {
  let share = 0,
    part: FlightPart | null = null;
  for (const p of parts) {
    const d = spec(p),
      [x, y, z] = d.size,
      way = new T.Vector3(0, 1, 0).applyQuaternion(partRotation(p).invert()),
      area = y * z * Math.abs(way.x) + x * z * Math.abs(way.y) + x * y * Math.abs(way.z),
      surface = 2 * (x * y + y * z + z * x),
      capacity = Math.max(1, d.mass) * (d.heatCapacity || THERMAL.heatCapacity),
      nose = Math.max(0.05, d.noseRadius || Math.min(x, y, z) / 2),
      limit = d.maxTemperature || THERMAL.maxTemperature,
      glow = (d.emissivity || THERMAL.emissivity) * THERMAL.sigma * surface;
    let t = states.get(p.id)?.temperature ?? 288;
    for (const {density, temperature, speed} of air)
      for (let k = 0; k < 2; k++) {
        const warm = Math.max(0, 1 - (t - temperature) / Math.max(1, (speed * speed) / 2010)),
          heat = 1.74e-4 * Math.sqrt(density / nose) * speed ** 3 * area * warm,
          loss = glow * (t ** 4 - temperature ** 4) + density * 10 * surface * (t - temperature);
        t += ((heat - loss) * 0.5) / capacity;
        if (t / limit > share) [share, part] = [t / limit, p];
      }
  }
  return {share, part};
}
/** The parts' temperatures after so many seconds without air: each glows its heat away. */
export function cooled(
  parts: readonly FlightPart[],
  states: ReadonlyMap<string, ThermalState>,
  seconds: number
): Map<string, ThermalState> {
  const after = new Map(states);
  for (const p of parts) {
    const s = states.get(p.id),
      d = spec(p),
      [x, y, z] = d.size;
    if (!s || s.temperature <= COLD) continue;
    const glow = (d.emissivity || THERMAL.emissivity) * THERMAL.sigma * 2 * (x * y + y * z + z * x),
      capacity = Math.max(1, d.mass) * (d.heatCapacity || THERMAL.heatCapacity),
      temperature = Math.cbrt(1 / (1 / s.temperature ** 3 + (3 * glow * seconds) / capacity));
    after.set(p.id, {...s, temperature: Math.max(COLD, temperature)});
  }
  return after;
}
/** K: colder is of no account. */
const COLD = 288;
/** Where a path of this energy and plane comes into the air, when its lowest point lies at `low`. */
function entryAt(like: Motion, ahead: T.Vector3, low: number, body: Satellite): Motion {
  const {energy} = reachOf(like, body.mu),
    normal = like.r.clone().cross(like.v).normalize(),
    side = normal.cross(ahead),
    speed = Math.sqrt(2 * (energy + body.mu / low)),
    p = (low * speed) ** 2 / body.mu,
    e = p / low - 1,
    r = body.radius + body.atmosphereTop - 1,
    cos = Math.min(1, Math.max(-1, (p / r - 1) / e)),
    sin = -Math.sqrt(1 - cos * cos),
    k = Math.sqrt(body.mu / p);
  return {
    r: ahead
      .clone()
      .multiplyScalar(r * cos)
      .addScaledVector(side, r * sin),
    v: ahead
      .clone()
      .multiplyScalar(-k * sin)
      .addScaledVector(side, k * (e + cos)),
    t: like.t
  };
}
/** The direction of a path's lowest point. */
export const lowestAhead = (m: Motion, mu: number): T.Vector3 =>
  m.v.clone().cross(m.r.clone().cross(m.v)).divideScalar(mu).sub(m.r.clone().normalize()).normalize();
/** What the craft can bear and what it has. */
export interface AirCraft {
  parts: readonly FlightPart[];
  thermal: ReadonlyMap<string, ThermalState>;
  drag: Drag;
  hold: WindHold | null;
  /** Δv (m/s) the lit stage has. */
  lit: number;
  /** EC: what a quarter turn takes on the wheels (0: something else turns it), what is in store, and made a second. */
  turn?: number;
  charge?: number;
  made?: number;
}
export interface AirCapturePlan {
  /** Distances from the centre: the lowest point aimed at, and the highest the orbit is to have in the end. */
  low: number;
  goal: number;
  /** The first pass brings the highest point down to here at the least. */
  stay: number;
  passes: number;
  /** Metres the pass may come out lower and still leave the air again. */
  margin: number;
  pressure: number;
  load: number;
  /** The hottest part's temperature over its limit. */
  heat: number;
  hottest: FlightPart | null;
  /** Δv (m/s): of the engine beside the air, and of lifting the lowest point out of the air afterwards. */
  engine: number;
  lift: number;
  /** Δv (m/s) of putting the lowest point where the first pass wants it, and right again between the passes. */
  aims: number;
  /** Seconds from the first pass until that. */
  time: number;
  /** EC for all the turning, and the share of what the craft has until then. */
  charge: number;
  drain: number;
  /** EC the craft has now. */
  stored: number;
}
/** As thick as the air may turn out against the forecast, and how high the craft has to come out again then. */
const THICKER = 1.35,
  CLEAR = 20000,
  /** The hottest part stays under this share of its limit. */
  HOTTEST = 0.85,
  /** The push of the wind (Pa) that any craft may take, and that none should. */
  GENTLE = 700,
  HARD = 2600,
  /** The angle (rad) at which the craft can still be held in the wind of the pass. */
  STEADY = (5 * Math.PI) / 180,
  MOST_PASSES = 20,
  /** What a turn takes over the bare one: the nose settles and is held. */
  HELD = 1.15,
  /** Refused from this share of the electricity on: the count is of the most it takes (flown: two thirds of it). */
  TOO_DEAR = 1.2;
/** The height (m) of the highest point in the end. */
export const CAPTURE_HIGH = 300000;
/** An orbit whose highest point (m) is no higher than this needs no further pass. */
export const LOW_ENOUGH = 700000;
const speedAt = (mu: number, r: number, other: number): number =>
  Math.sqrt(2 * mu * (1 / r - (other === Infinity ? 0 : 1 / (r + other))));
/** The wind the craft can be held in. */
function windLimit(hold: WindHold | null): number {
  if (!hold) return GENTLE;
  let q = GENTLE;
  while (q < HARD && hold(q) >= STEADY) q += 50;
  return q;
}
export interface AirCaptureRefusal {
  refusal: string;
}
/**
 * The way into orbit through the air for the path the craft is on. `gently`: in several passes, of which the first
 * only keeps the craft at the planet; else in one, where the engine does what the air leaves.
 */
export function planAirCapture(
  m: Motion,
  body: Satellite,
  craft: AirCraft,
  gently: boolean
): AirCapturePlan | AirCaptureRefusal {
  const {mu, radius} = body,
    top = radius + body.atmosphereTop,
    ahead = lowestAhead(m, mu),
    limit = windLimit(craft.hold) * (gently ? 0.75 : 1),
    goal = radius + CAPTURE_HIGH,
    now = reachOf(m, mu),
    // (Bound already, however widely, it stays without the engine: one pass more costs nothing.)
    stay = !gently ? goal : now.high < Infinity ? now.high : radius + 0.2 * body.sphereOfInfluence;
  if (now.high <= radius + LOW_ENOUGH)
    return {refusal: 'すでに低い軌道にいます。大気で減速する必要はありません'};
  let found: {low: number; pass: AirPass} | null = null,
    falls = 0,
    hot: FlightPart | null = null;
  // From the ground's highest tops upwards: the first height that the craft can bear takes most.
  for (let low = radius + highestGround(body) + 1000; low < top - 2000; low += 250) {
    const start = entryAt(m, ahead, low, body),
      pass = passThrough(start, body, craft.drag);
    if (!pass.out || reachOf(pass.out, mu).high < top + 5000) {
      falls = low;
      continue;
    }
    const worst = passThrough(start, body, craft.drag, THICKER);
    if (!worst.out || reachOf(worst.out, mu).high < top + CLEAR) continue;
    if (pass.pressure > limit) continue;
    const {share, part} = heatOf(craft.parts, craft.thermal, pass.air);
    if (share > HOTTEST) {
      hot = part;
      continue;
    }
    // Lower than asked for in one pass is of no use.
    if (!gently && reachOf(pass.out, mu).high < goal) continue;
    found = {low, pass};
    break;
  }
  if (!found || found.pass.slowed < 15)
    return {
      refusal: hot
        ? 'この速さで大気に入ると熱くなりすぎます。エンジンで減速してください'
        : 'この機体では、大気だけでは十分に減速できません。エンジンで減速してください'
    };
  const {low, pass} = found,
    heat = heatOf(craft.parts, craft.thermal, pass.air);
  let at = pass.out,
    engine = 0,
    time = 0,
    passes = 1,
    pressure = pass.pressure,
    load = pass.load;
  if (!at) throw Error('大気を通る道すじを計算できません');
  let after = reachOf(at, mu);
  if (after.high > stay) {
    // (A path that still leaves has speed to spare beyond that of escape.)
    engine = Math.sqrt(2 * (after.energy + mu / after.low)) - speedAt(mu, after.low, stay);
    after = {...after, high: stay, energy: -mu / (after.low + stay)};
  }
  while (after.high > radius + LOW_ENOUGH && passes < MOST_PASSES) {
    const a = (after.low + after.high) / 2;
    time += 2 * Math.PI * Math.sqrt(a ** 3 / mu);
    const like: Motion = {
        r: ahead.clone().multiplyScalar(after.low),
        v: m.r
          .clone()
          .cross(m.v)
          .normalize()
          .cross(ahead)
          .multiplyScalar(speedAt(mu, after.low, after.high)),
        t: at.t + time
      },
      next = passThrough(entryAt(like, ahead, Math.max(after.low, low), body), body, craft.drag);
    if (!next.out) break;
    passes++;
    pressure = Math.max(pressure, next.pressure);
    load = Math.max(load, next.load);
    at = next.out;
    after = reachOf(at, mu);
  }
  if (after.high > radius + LOW_ENOUGH) {
    engine += speedAt(mu, after.low, after.high) - speedAt(mu, after.low, goal);
    after = {...after, high: goal};
  }
  time += Math.PI * Math.sqrt(((after.low + after.high) / 2) ** 3 / mu);
  const over = Math.min(after.high, radius + body.guide.mend.aim),
    lift = speedAt(mu, after.high, over) - speedAt(mu, after.high, after.low),
    // Lowered at the highest point, or from where the craft is on its way in; then a little for each pass.
    side = (r: number) =>
      (r * Math.sqrt(2 * (now.energy + mu / r))) / (now.high === Infinity ? m.r.length() : now.high),
    aims = Math.abs(side(Math.max(1, now.low)) - side(low)) + 0.3 * passes,
    need = engine + lift + aims;
  if (craft.lit < need * 1.05 + 40)
    return {
      refusal:
        '点火した段のΔvが足りません（エンジンで補う分と、大気の外へ上げる分で約 ' +
        Math.ceil(need) +
        ' m/s、残り ' +
        Math.round(craft.lit) +
        ' m/s）。次の段に点火するか、エンジンだけで減速してください'
    };
  // A burn on the way in and one between two passes, each with the turn back, the last one without; and the hold.
  const {turn = 0, charge: stored = Infinity, made = 0} = craft,
    // (Between passes that need no burn the tail turns half as far as for one: flown, eleven took twelve quarters.)
    charge = turn * HELD * (1.7 * Math.min(2, passes) + 0.95 * Math.max(0, passes - 2) + 1),
    drain = charge / Math.max(1, stored + made * time);
  if (drain > TOO_DEAR)
    return {
      refusal:
        '電力が足りません（向きを変えるのに約 ' +
        Math.ceil(charge) +
        ' EC、残り ' +
        Math.round(stored) +
        (gently && turn * HELD * 3 < stored
          ? ' EC）。回数を減らすか、エンジンで減速してください'
          : ' EC）。エンジンで減速してください')
    };
  return {
    ...{low, goal, stay, passes, pressure, load, engine, lift, aims, time, charge, drain, stored},
    margin: falls ? low - falls : low - radius - highestGround(body),
    heat: heat.share,
    hottest: heat.part
  };
}
/** The plan in one line. */
export const captureWords = (p: AirCapturePlan, body: Pick<Satellite, 'radius'>): string =>
  '大気を通る回数 ' +
  p.passes +
  '・通る高さ ' +
  altitudeText(p.low - body.radius) +
  '（それより ' +
  altitudeText(Math.floor(p.margin / 500) * 500) +
  ' 低いと落ちます）。Δv 約 ' +
  Math.ceil(p.engine + p.lift + p.aims) +
  ' m/s・風の力 最大 ' +
  (p.pressure / 1000).toFixed(1) +
  ' kPa・熱は限界の約 ' +
  Math.round(p.heat * 100) +
  // (The electricity only where it counts.)
  (p.drain > 0.3
    ? '%・電力 多くて約 ' +
      Math.ceil(p.charge / 10) * 10 +
      ' EC（残り ' +
      Math.round(p.stored) +
      (p.drain > 0.8 ? '。足りなくなるかもしれません' : '') +
      '）・大気に入ってから約 '
    : '%・大気に入ってから約 ') +
  untilText(Math.max(60, Math.round(p.time / 600) * 600));
