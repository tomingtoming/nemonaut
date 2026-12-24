// The laws of the powered landing (rocket-landing.ts flies them, lander-forecast.ts flies them ahead on
// paper): the same functions in both, so what is announced is what is flown. Everything here is relative to
// the body's centre in axes that do not turn. Pure.
//
//  - The way down: a burn puts the craft on an orbit whose lowest point lies some kilometres over the
//    target (`velocityOver`), or, for a craft that is falling already, on the arc that passes over it at a
//    given time (`velocityThrough`).
//  - The braking burn: at every moment the thrust that brings position and velocity to a gate above the
//    target together, in the time that keeps its greatest demand lowest (zero-effort miss and velocity). It is
//    lit when that demand reaches IGNITION_LOAD of the thrust there is: late, as a burn against gravity
//    should be, with the rest as its reserve.
//  - The last metres: straight down on a speed that a part of the thrust can always stop, upright.
import * as T from 'three';
import {PRIMARY, hasAir} from './bodies.js';
import {bodyAir} from './planet.js';
import {keplerDrift} from './coast-orbit.js';
import {lambertArc} from './lambert.js';
import type {CelestialBody} from './celestial.js';
import {surfaceAngularVelocity, surfaceOrientation} from './surface-frame.js';
import type {BurnStage} from './burn-estimate.js';
/** Position and velocity relative to the body's centre, and the universal time. */
export interface Motion {
  r: T.Vector3;
  v: T.Vector3;
  t: number;
}
/** Where the landing ends. */
export interface Goal {
  body: CelestialBody;
  /** The target's direction in the body's fixed frame. */
  unit: T.Vector3;
  /** How high the centre of mass stands over the ground when the craft stands on it. */
  stand: number;
  /** Touchdown speed (m/s). */
  touchdown: number;
  /** The share of the thrust at which the braking burn is lit (ignitionLoads); the first of them when absent. */
  ignite?: number;
  /** Where the braking burn ends (m over the ground), when it begins too low for GATE_HEIGHT. */
  gate?: number;
  /** Seconds the craft takes for a turn of 60°; a slow one is asked for slower corrections. */
  turn?: number;
}
export const ignitionLoad = (g: Goal, drag: Drag): number => g.ignite ?? ignitionLoads(drag)[0];
/** The braking burn ends this high over the ground (the lowest part), sinking this fast. */
export const GATE_HEIGHT = 70,
  GATE_SPEED = 9;
export const gateHeight = (g: Pick<Goal, 'gate'>): number => g.gate ?? GATE_HEIGHT;
/** The speed down at the gate: what a lower one leaves room to stop from. */
export const gateSpeed = (g: Pick<Goal, 'gate'>): number =>
  Math.max(3, GATE_SPEED * Math.sqrt(gateHeight(g) / GATE_HEIGHT));
/** Seconds before its end from which the braking burn takes out speed only, and at which it is over. */
const SPEED_ONLY = 0.8;
export const BRAKED = 0.1;
/**
 * Shares of the thrust at which the braking burn may be lit; the rest corrects what it was not lit for. More of it
 * is kept in the air, where the wind limits which way the craft may push; the earlier ones cost more and
 * reach further.
 */
export const ignitionLoads = (drag: Drag): readonly number[] => (drag ? [0.7, 0.5, 0.35] : [0.85]);
/** The body's direction of the goal at a time. */
export const goalUnit = (g: Pick<Goal, 'body' | 'unit'>, t: number): T.Vector3 =>
  g.unit.clone().applyQuaternion(surfaceOrientation(t, g.body));
export const spinOf = (body: CelestialBody): T.Vector3 => surfaceAngularVelocity(body);
export const groundVelocity = (body: CelestialBody, r: T.Vector3): T.Vector3 => spinOf(body).cross(r);
/**
 * Drag area over mass (m²/kg) of the craft falling tail first; 0 on the Moon. Down from the speed of an orbit it
 * goes by the Mach number, which decides by kilometres where the craft comes down.
 */
export type Drag = number | ((mach: number) => number);
/** A curve through these points (Mach number, drag area over mass), level beyond them. */
export function dragCurve(points: readonly (readonly [number, number])[]): Drag {
  return mach => {
    let [at, value] = points[0];
    if (mach <= at) return value;
    for (const [next, area] of points) {
      if (mach <= next) return next > at ? value + ((area - value) * (mach - at)) / (next - at) : area;
      [at, value] = [next, area];
    }
    return value;
  };
}
const AIR_STEP = 1.5;
/** Falls freely for `dt` seconds: exactly in a vacuum, in steps through the air. */
export function fall(m: Motion, dt: number, body: CelestialBody, drag: Drag = 0): Motion {
  if (!(dt > 0)) return {r: m.r.clone(), v: m.v.clone(), t: m.t};
  const edge = body.radius + body.atmosphereTop * 1.5;
  if (drag && sinks(body) && m.r.length() > edge) {
    // A long fall from an orbit: without drag down to the edge of the air, and on from there with it.
    let at = m;
    for (let left = dt; left > 0;) {
      const wait = Math.min(left, Math.max(5, (at.r.length() - edge) / 3000)),
        next = keplerDrift(at.r, at.v, body.mu, wait);
      at = {r: next.position, v: next.velocity, t: at.t + wait};
      left -= wait;
      if (at.r.length() <= edge) return fall(at, left, body, drag);
    }
    return at;
  }
  if (!drag || m.r.length() > edge) {
    const at = keplerDrift(m.r, m.v, body.mu, dt);
    return {r: at.position, v: at.velocity, t: m.t + dt};
  }
  let {r, v} = {r: m.r.clone(), v: m.v.clone()};
  const n = Math.max(1, Math.ceil(dt / AIR_STEP)),
    h = dt / n;
  for (let i = 0; i < n; i++) {
    const half = r.clone().addScaledVector(v, h / 2),
      a = pull(half, v, body, drag);
    v = v.clone().addScaledVector(a, h);
    r = half.addScaledVector(v, h / 2);
  }
  return {r, v, t: m.t + dt};
}
/** Gravity, and the drag of a craft falling tail first. */
export function pull(r: T.Vector3, v: T.Vector3, body: CelestialBody, drag: Drag): T.Vector3 {
  const radius = r.length(),
    a = r.clone().multiplyScalar(-body.mu / radius ** 3);
  if (drag && radius < body.radius + body.atmosphereTop) {
    const wind = v.clone().sub(groundVelocity(body, r)),
      speed = wind.length(),
      air = bodyAir(body, Math.max(0, radius - body.radius)),
      area = typeof drag === 'number' ? drag : drag(speed / air.soundSpeed),
      push = (air.density * speed * area) / 2;
    // A step never turns the wind round, however thick the air.
    a.addScaledVector(wind, -Math.min(push, 1 / AIR_STEP));
  }
  return a;
}
/**
 * The velocity at `r` that leads on to the lowest point `low` (distance from the centre) in the direction
 * `unit`, going round the way `normal` says; with the seconds until then. Null where no such orbit exists.
 */
export function velocityOver(
  r: T.Vector3,
  unit: T.Vector3,
  low: number,
  mu: number,
  normal: T.Vector3
): {velocity: T.Vector3; time: number; angle: number} | null {
  const radius = r.length(),
    up = r.clone().divideScalar(radius),
    n = up.clone().cross(unit),
    size = n.length();
  if (size < 1e-6) return null;
  n.divideScalar(size);
  let angle = Math.atan2(size, up.dot(unit));
  if (n.dot(normal) < 0) {
    n.negate();
    angle = 2 * Math.PI - angle;
  }
  const below = low - radius * Math.cos(angle);
  if (!(below > 0) || radius < low) return null;
  const e = (radius - low) / below;
  // On its way out a path that leaves for good has its lowest point behind it. (About the least moons a few metres a
  // second are enough for one.)
  if (e >= 1 && angle > Math.PI) return null;
  const p = low * (1 + e),
    k = Math.sqrt(mu / p),
    velocity = n
      .clone()
      .cross(up)
      .multiplyScalar(k * (1 + e * Math.cos(angle)))
      .addScaledVector(up, -k * e * Math.sin(angle));
  return {velocity, time: timeToLow(e, low, mu, angle), angle};
}
/** Seconds from `angle` before the lowest point to it. */
function timeToLow(e: number, low: number, mu: number, angle: number): number {
  if (Math.abs(e - 1) < 1e-6) e = 1 - 1e-6;
  const a = low / (1 - e);
  if (e < 1) {
    let E = Math.atan2(Math.sqrt(1 - e * e) * Math.sin(angle), e + Math.cos(angle));
    if (E < 0) E += 2 * Math.PI;
    return Math.sqrt(a ** 3 / mu) * (E - e * Math.sin(E));
  }
  const H = 2 * Math.atanh(Math.min(1 - 1e-12, Math.sqrt((e - 1) / (e + 1)) * Math.abs(Math.tan(angle / 2))));
  return Math.sqrt((-a) ** 3 / mu) * (e * Math.sinh(H) - H);
}
/** The velocity at `r` that passes through `to` in `time` seconds. */
export function velocityThrough(
  r: T.Vector3,
  to: T.Vector3,
  time: number,
  mu: number,
  normal: T.Vector3
): T.Vector3 | null {
  try {
    return lambertArc(r, to, time, mu, normal).departure;
  } catch {
    return null;
  }
}
/** The engine as the guidance sees it: what it can give now and after some seconds of burning. */
export class Thrust {
  private index = 0;
  private spent = 0;
  /** Δv burnt so far (m/s), and the times a stage was dropped at (Δv burnt then). */
  used = 0;
  drops = 0;
  constructor(
    readonly stages: readonly BurnStage[],
    /** What the outside pressure leaves of the thrust. */
    readonly share = 1,
    /** Goes on with the last stage's acceleration when it is burnt out: for the Δv a landing would need. */
    readonly endless = false
  ) {}
  /** Full acceleration now (m/s²), 0 when everything is burnt. */
  now(): number {
    const s = this.stages[this.index];
    if (!s) return this.endless ? this.dry() : 0;
    return s.acceleration * this.share * Math.exp(this.spent / s.exhaust);
  }
  /** The acceleration of the last stage as it runs dry. */
  private dry(): number {
    const s = this.stages.at(-1);
    return s ? s.acceleration * this.share * Math.exp(s.dv / s.exhaust) : 0;
  }
  /** Full acceleration after another `dv`. */
  after(dv: number): number {
    let left = dv + this.spent;
    for (const s of this.stages.slice(this.index)) {
      if (left <= s.dv) return s.acceleration * this.share * Math.exp(left / s.exhaust);
      left -= s.dv;
    }
    return this.endless ? this.dry() : this.now();
  }
  /** The same engine as it is now, to be burnt on paper. */
  copy(): Thrust {
    const other = new Thrust(this.stages, this.share, this.endless);
    other.index = this.index;
    other.spent = this.spent;
    return other;
  }
  /** Leaves the lit stage with what is in it. */
  skip(): void {
    this.index++;
    this.spent = 0;
  }
  /**
   * Whether the lit stage is better left before a braking burn of `need` m/s: it would run dry in the middle
   * of it, or stands under the legs (`covered`), and the next ones hold the landing by themselves.
   */
  leaveFirst(need: number, covered: boolean): boolean {
    const stage = this.stages[this.index],
      next = this.stages[this.index + 1];
    if (!stage || !next) return false;
    const own = stage.dv - this.spent;
    return (covered || own < need) && this.left() - own > need * 1.04;
  }
  left(): number {
    return this.stages.slice(this.index).reduce((sum, s) => sum + s.dv, -this.spent);
  }
  burn(dv: number): void {
    this.used += dv;
    this.spent += dv;
    while (this.stages[this.index] && this.spent >= this.stages[this.index].dv) {
      this.spent -= this.stages[this.index].dv;
      this.index++;
      if (this.stages[this.index]) this.drops++;
    }
  }
}
/** How far (rad) off the wind a craft can hold its tail at a dynamic pressure (Pa) with its engine burning. */
export type WindHold = (pressure: number) => number;
/** `demand` leaned no more than `most` (rad) away from `back`, and only what it asks for in that direction. */
function leaned(demand: T.Vector3, back: T.Vector3, most: number): T.Vector3 {
  const off = demand.angleTo(back);
  if (off <= most) return demand;
  const axis = back.clone().cross(demand);
  if (axis.lengthSq() < 1e-12) return demand.copy(back).multiplyScalar(0.01);
  const way = back.clone().applyAxisAngle(axis.normalize(), most);
  return demand.copy(way.multiplyScalar(Math.max(0.01, demand.dot(way))));
}
/** Away from home a craft comes down from an orbit through the air by its engine; at home a capsule does. */
export const sinks = (body: CelestialBody): boolean => hasAir(body) && body.id !== PRIMARY.id;
/** The most (rad) a craft leans from upright to go sideways through the air. */
const LEAN_AIR = Math.PI / 4;
/** `demand` turned against the wind as far as the air forces it: `m` flies tail first through it. */
export function againstWind(demand: T.Vector3, m: Motion, g: Goal, hold: WindHold | null): T.Vector3 {
  if (!hold || !demand.lengthSq()) return demand;
  // (From an orbit the flight itself is level, and so is the thrust against it.)
  if (!sinks(g.body)) leaned(demand, m.r.clone().normalize(), LEAN_AIR);
  const wind = m.v.clone().sub(groundVelocity(g.body, m.r)),
    speed = wind.length(),
    density = bodyAir(g.body, Math.max(0, m.r.length() - g.body.radius)).density;
  // On the way up the craft slows down by its weight alone.
  if (speed < 5 || wind.dot(m.r) > 0) return demand;
  return leaned(demand, wind.divideScalar(-speed), hold((density * speed * speed) / 2));
}
/** Position and velocity of the gate at a time. */
function gateAt(g: Goal, t: number): {r: T.Vector3; v: T.Vector3} {
  const up = goalUnit(g, t),
    r = up.clone().multiplyScalar(g.body.radius + g.stand + gateHeight(g));
  return {r, v: groundVelocity(g.body, r).addScaledVector(up, -gateSpeed(g))};
}
/**
 * The thrust acceleration now and at the end of a braking burn that reaches the gate in `time` seconds. The
 * drag is left out: it fades with the speed that is being taken away, and what it helps is a reserve. (Down from an
 * orbit through thin air another law comes before this one: air-brake.ts.)
 */
export function brakingDemand(m: Motion, g: Goal, time: number): {now: T.Vector3; end: T.Vector3} {
  const free = fall(m, time, g.body),
    gate = gateAt(g, m.t + time),
    miss = gate.r.sub(free.r),
    change = gate.v.sub(free.v),
    square = time * time;
  // The last moment takes out the speed only: a metre beside the gate is not worth a kick.
  if (time < SPEED_ONLY) {
    const now = change.divideScalar(Math.max(time, 0.02));
    return {now, end: now.clone()};
  }
  return {
    now: miss
      .clone()
      .multiplyScalar(6 / square)
      .addScaledVector(change, -2 / time),
    end: miss.multiplyScalar(-6 / square).addScaledVector(change, 4 / time)
  };
}
/** The share of the thrust such a burn asks for at the most, at its start or at its end. */
export function brakingLoad(m: Motion, g: Goal, time: number, thrust: Thrust): number {
  const d = brakingDemand(m, g, time),
    a = d.now.length(),
    b = d.end.length(),
    first = thrust.now();
  if (!first) return Infinity;
  return Math.max(a / first, b / thrust.after((time * (a + b)) / 2));
}
/** The duration with the lowest demand. */
export function brakingTime(
  m: Motion,
  g: Goal,
  thrust: Thrust,
  about: number | null = null
): {time: number; load: number} {
  const speed = m.v.clone().sub(groundVelocity(g.body, m.r)).length(),
    far = gateAt(g, m.t).r.sub(m.r).length(),
    full = Math.max(0.1, thrust.now()),
    weight = g.body.mu / m.r.lengthSq(),
    load = (time: number) => brakingLoad(m, g, time, thrust);
  // Seconds a straight fall or flight to the gate takes: a burn that is over much later than twice that
  // would fly past the target and come back.
  const direct = far / Math.max(0.1, speed / 2 + Math.sqrt((speed * speed) / 4 + (weight * far) / 2));
  let low = about ? about * 0.8 : Math.max(1, Math.min((0.4 * speed) / full, direct)),
    high = about ? about * 1.25 : Math.max(low * 1.5, 2.6 * direct),
    best = {time: low, load: Infinity};
  const n = about ? 6 : 22,
    ratio = (high / low) ** (1 / n);
  for (let i = 0, time = low; i <= n; i++, time *= ratio) {
    const l = load(time);
    if (l < best.load) best = {time, load: l};
  }
  low = best.time / ratio;
  high = best.time * ratio;
  for (let i = 0; i < 10; i++) {
    const a = low + (high - low) * 0.382,
      b = low + (high - low) * 0.618;
    if (load(a) < load(b)) high = b;
    else low = a;
  }
  const time = (low + high) / 2,
    l = load(time);
  return l < best.load ? {time, load: l} : best;
}
/**
 * Whether the braking burn is due now, and the seconds it takes: its demand has come up to what it is lit
 * at, or the gate is next. In the air it waits for the way down.
 */
export function brakingDue(m: Motion, g: Goal, thrust: Thrust, drag: Drag): {due: boolean; time: number} {
  const down = m.v.clone().sub(groundVelocity(g.body, m.r)).dot(m.r) < 0;
  if (drag && !down) return {due: false, time: NaN};
  const {time, load} = brakingTime(m, g, thrust),
    height = m.r.length() - g.body.radius - g.stand;
  return {due: load >= ignitionLoad(g, drag) || (down && height < 1.3 * gateHeight(g)), time};
}
/** The speed (m/s, down) for the last metres at `height` over the ground: `stop` m/s² can always end it. */
export const sinkSpeed = (height: number, touchdown: number, stop: number): number =>
  Math.sqrt(touchdown * touchdown + 2 * stop * Math.max(0, height - 1.5));
/** The deceleration (m/s²) the last metres are planned with, from the thrust and the weight. */
export const sinkStop = (full: number, weight: number): number =>
  T.MathUtils.clamp((full * 0.9 - weight) * 0.4, 0.15, Math.max(0.55, weight * 0.25));
/** The lean (tangent) the last metres may take for the sideways motion, by height. */
const lean = (height: number): number =>
  Math.tan((T.MathUtils.clamp(2 + height * 0.5, 3, 18) * Math.PI) / 180);
/**
 * The thrust acceleration for the last metres: the sink speed of the height, upright but for the lean that
 * takes out the sideways speed and, while there is height for it, the distance to the target.
 */
export function finalDemand(m: Motion, g: Goal, full: number, drag: Drag = 0): T.Vector3 {
  const radius = m.r.length(),
    up = m.r.clone().divideScalar(radius),
    height = radius - g.body.radius - g.stand,
    v = m.v.clone().sub(groundVelocity(g.body, m.r)),
    sink = -v.dot(up),
    side = v.addScaledVector(up, sink),
    // What the thrust has to carry: the weight less what the way round the body and the air take off.
    weight = -pull(m.r, m.v, g.body, drag).dot(up) - (m.v.lengthSq() - m.v.dot(up) ** 2) / radius,
    stop = sinkStop(full, weight),
    wanted = sinkSpeed(height, g.touchdown, stop),
    slow = wanted > g.touchdown * 1.05 ? stop : 0,
    vertical = T.MathUtils.clamp(weight + slow + (sink - wanted) * 1.2, 0, full),
    to = goalUnit(g, m.t).multiplyScalar(radius).sub(m.r);
  to.addScaledVector(up, -to.dot(up));
  // Towards the target no faster than there is time for, and not at all over the last metres.
  const most = lean(height) * Math.max(vertical, weight * 0.5),
    left = (2 * height) / (wanted + g.touchdown),
    pace = height < 6 ? 0 : Math.min(0.25 * to.length(), 0.3 * most * left, 12),
    sideways = (to.length() > 0.01 ? to.setLength(pace) : to.set(0, 0, 0))
      .sub(side)
      .multiplyScalar(Math.min(0.7, 2 / (g.turn ?? 1)));
  if (sideways.length() > most) sideways.setLength(most);
  return sideways.addScaledVector(up, vertical);
}
