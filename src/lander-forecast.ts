// The powered landing flown ahead on paper with the laws of lander-guidance.ts: which burns lead to the
// target, where and when the craft comes down, and what it costs. The autopilot (rocket-landing.ts) asks it
// before it starts, whether the landing can be done at all, and while it flies, for the predicted place, the
// time and the Δv its window and the map show. A craft that turns as fast as it is told is assumed. Pure.
import * as T from 'three';
import {stagedBurnTime} from './burn-estimate.js';
import {surfaceOrientation} from './surface-frame.js';
import {
  BRAKED,
  brakingDue,
  gateHeight,
  gateSpeed,
  Thrust,
  brakingDemand,
  brakingTime,
  fall,
  finalDemand,
  goalUnit,
  groundVelocity,
  pull,
  velocityOver,
  velocityThrough,
  againstWind,
  type WindHold,
  type Drag,
  type Goal,
  type Motion
} from './lander-guidance.js';
export interface LanderBurn {
  /**
   * plane: turns the orbit to pass over the target. over: lowers it to its lowest point above the target.
   * through: bends a falling arc to pass over the target.
   */
  kind: 'plane' | 'over' | 'through';
  /** The middle of the burn, and when the arc it leads to is over the target (universal time). */
  time: number;
  arrival: number;
  /** Distance from the centre at which it passes the target. */
  low: number;
  deltaV: number;
  /** Where it is aimed instead of the target, for what the air takes off the way (fixed frame). */
  aim?: T.Vector3;
}
/** The velocity a burn is after at this moment; null when its geometry is gone. */
export function burnGoal(b: LanderBurn, m: Motion, g: Goal): T.Vector3 | null {
  const normal = m.r.clone().cross(m.v);
  if (b.kind === 'plane') {
    const up = m.r.clone().normalize(),
      n = up.clone().cross(goalUnit(g, b.arrival));
    if (n.length() < 1e-3) return null;
    n.normalize();
    if (n.dot(normal) < 0) n.negate();
    const climb = m.v.dot(up);
    return n
      .cross(up)
      .multiplyScalar(Math.sqrt(Math.max(0, m.v.lengthSq() - climb * climb)))
      .addScaledVector(up, climb);
  }
  if (b.kind === 'through')
    return velocityThrough(
      m.r,
      goalUnit({body: g.body, unit: b.aim ?? g.unit}, b.arrival).multiplyScalar(b.low),
      b.arrival - m.t,
      g.body.mu,
      normal
    );
  return velocityOver(m.r, goalUnit(g, b.arrival), b.low, g.body.mu, normal)?.velocity ?? null;
}
/** The acceleration a guided burn runs at with `rest` m/s to go: easing off over its last second and a half. */
export const burnPace = (rest: number, full: number): number =>
  Math.min(full * 0.95, Math.max(rest / 1.5, Math.min(0.3, full * 0.05)));
/** A guided burn ends with this much (m/s) left: the braking burn takes the rest. */
export const BURN_DONE = 0.15;
export interface LandingForecast {
  /** Universal times: the first burn's ignition (null: none), the braking burn's, the gate, the touchdown. */
  burns: {kind: LanderBurn['kind']; start: number; end: number; deltaV: number}[];
  ignition: number;
  gate: number;
  touchdown: number;
  /** The touchdown in the body's fixed frame, and metres of ground between it and the target. */
  place: T.Vector3;
  miss: number;
  deltaV: number;
  /** Δv left in the craft afterwards. */
  left: number;
  /** Speed over the ground at the touchdown (m/s). */
  speed: number;
  /** The lowest height over the ground while still faster than 50 m/s, and heights at which a stage ran dry. */
  lowest: number;
  drops: number[];
  /** The greatest share of the thrust the braking burn asked for. */
  load: number;
  /** The propellant ran out before the ground. */
  dry: boolean;
}
export interface LanderCraft {
  thrust: (endless?: boolean) => Thrust;
  drag: Drag;
  /** What the air allows of the attitude; null without air. */
  hold: WindHold | null;
  /** The lit stage stands under the legs of the craft that is left without it. */
  covered: boolean;
}
/** What the braking and the last metres will take (m/s) from a fall that passes the target in `arrival` seconds. */
export const brakingNeed = (m: Motion, g: Goal, drag: Drag, arrival: number): number => {
  const at = fall(m, Math.max(0, arrival), g.body, drag);
  return 1.12 * at.v.sub(groundVelocity(g.body, at.r)).length() + 45;
};
const heightOf = (m: Motion, g: Goal): number => m.r.length() - g.body.radius - g.stand;
/** The direction of `r` in the body's fixed frame. */
export const fixedUnit = (r: T.Vector3, g: Pick<Goal, 'body'>, t: number): T.Vector3 =>
  r.clone().applyQuaternion(surfaceOrientation(t, g.body).invert()).normalize();
/** Seconds until the free fall is nearest to the gate, or reaches the ground; NaN when neither comes within `most`. */
export function passage(m: Motion, g: Goal, drag: Drag, most: number): number {
  const goal = (t: number) => goalUnit(g, m.t + t).multiplyScalar(g.body.radius + g.stand + gateHeight(g)),
    far = (at: Motion, t: number) => at.r.distanceTo(goal(t)),
    gap = m.r.distanceTo(goal(0)),
    speed = Math.max(1, m.v.length()),
    dt = T.MathUtils.clamp(most / 240, 0.5, Math.max(2, (0.03 * m.r.length()) / speed));
  let at = m,
    best = {t: 0, d: gap},
    t = 0;
  for (let i = 0; i < 1500 && t < most; i++) {
    const step = Math.max(dt, drag ? 0 : (0.05 * far(at, t)) / speed),
      next = fall(at, step, g.body, drag);
    t += step;
    if (heightOf(next, g) < 0) {
      // Under the ground: the last piece, halved until it ends there.
      let low = t - step,
        high = t;
      for (let k = 0; k < 12; k++) {
        const mid = (low + high) / 2;
        if (heightOf(fall(m, mid, g.body, drag), g) < 0) high = mid;
        else low = mid;
      }
      return low;
    }
    const d = far(next, t);
    if (d < best.d) best = {t, d};
    // Past it and leaving: this is the passage.
    else if (best.t > 0 && best.d < 0.2 * g.body.radius && d > best.d * 2 + 20000) break;
    at = next;
  }
  return best.t || (heightOf(fall(m, 5, g.body, drag), g) < heightOf(m, g) ? 0 : NaN);
}
/**
 * Seconds until the braking burn lights on the free fall that passes the target in `arrival` seconds; its
 * demand rises towards the target and is watched backwards from there.
 */
export function ignitionIn(m: Motion, g: Goal, thrust: Thrust, drag: Drag, arrival: number): number {
  const at = fall(m, Math.max(0, arrival), g.body, drag),
    speed = at.v.clone().sub(groundVelocity(g.body, at.r)).length(),
    burn = speed / Math.max(0.1, thrust.now()),
    first = Math.max(0, arrival - 2.5 * burn - 20),
    step = Math.max(0.5, (arrival - first) / 40),
    due = (t: number) => brakingDue(fall(m, t, g.body, drag), g, thrust, drag).due;
  let t = first,
    before = first;
  while (t < arrival && !due(t)) {
    before = t;
    t += step;
  }
  if (t === first) return first;
  let low = before,
    high = Math.min(t, arrival);
  for (let i = 0; i < 7; i++) {
    const mid = (low + high) / 2;
    if (due(mid)) high = mid;
    else low = mid;
  }
  return high;
}
/**
 * The last seconds (s) of the braking burn are flown as they were planned. Before them, the air takes speed off
 * that the plan did not count on, and the time left is worked out again.
 */
export const STEADY = 3;
/** One step under thrust. */
function push(m: Motion, a: T.Vector3, dt: number, g: Goal, drag: Drag): Motion {
  const half = m.r.clone().addScaledVector(m.v, dt / 2),
    total = pull(half, m.v, g.body, drag).add(a),
    v = m.v.clone().addScaledVector(total, dt);
  return {r: half.addScaledVector(v, dt / 2), v, t: m.t + dt};
}
/** The landing from `m` flown ahead; `braking`: the seconds the burning braking burn has left, null before it. */
export function forecastLanding(
  start: Motion,
  g: Goal,
  craft: LanderCraft,
  burns: readonly LanderBurn[],
  {
    braking = null,
    final = false,
    passing = NaN
  }: {
    braking?: number | null;
    final?: boolean;
    /** When the free fall passes the target (universal time), where known. */ passing?: number;
  } = {}
): LandingForecast {
  const thrust = craft.thrust(),
    {drag} = craft,
    done: LandingForecast['burns'] = [],
    drops: number[] = [];
  let m = start,
    lowest = Infinity,
    load = 0;
  const use = (a: T.Vector3, dt: number, step: Motion) => {
    const before = thrust.drops;
    thrust.burn(a.length() * dt);
    if (thrust.drops > before) drops.push(heightOf(step, g));
    if (step.v.clone().sub(groundVelocity(g.body, step.r)).length() > 50)
      lowest = Math.min(lowest, heightOf(step, g));
  };
  let arrival = passing;
  for (const b of burns) {
    const length = stagedBurnTime(thrust.stages, thrust.used + b.deltaV),
      took = (length ?? 0) - (stagedBurnTime(thrust.stages, thrust.used) ?? 0),
      begin = Math.max(m.t, b.time - took / 2);
    m = fall(m, begin - m.t, g.body, drag);
    const spent = thrust.used;
    let last = Infinity;
    for (let i = 0; i < 2400; i++) {
      const wanted = burnGoal(b, m, g),
        full = thrust.now();
      if (!wanted || !full) break;
      const rest = wanted.sub(m.v),
        size = rest.length();
      if (size < BURN_DONE || size > last + 5) break;
      last = Math.min(last, size);
      const a = burnPace(size, full),
        dt = Math.min(0.5, size / a);
      m = push(m, rest.setLength(a), dt, g, drag);
      use(rest, dt, m);
    }
    done.push({kind: b.kind, start: begin, end: m.t, deltaV: thrust.used - spent});
    arrival = b.kind === 'plane' ? NaN : b.arrival;
  }
  let ignition = m.t;
  if (!final && braking === null) {
    const to = Number.isFinite(arrival) ? arrival - m.t : passage(m, g, drag, 40000);
    if (Number.isFinite(to) && !drag && thrust.leaveFirst(brakingNeed(m, g, drag, to), craft.covered))
      thrust.skip();
    ignition = m.t + (Number.isFinite(to) ? ignitionIn(m, g, thrust, drag, to) : 0);
    m = fall(m, ignition - m.t, g.body, drag);
  }
  if (!final) {
    let time = braking ?? brakingTime(m, g, thrust).time,
      refined = m.t;
    for (let i = 0; i < 4000 && time > BRAKED && thrust.now(); i++) {
      const dt = Math.min(0.5, Math.max(0.05, time / 25)),
        demand = brakingDemand(m, g, time).now,
        full = thrust.now();
      if (time > STEADY) load = Math.max(load, demand.length() / full);
      againstWind(demand, m, g, craft.hold);
      if (demand.length() > full) {
        demand.setLength(full);
        time = Math.max(time, brakingTime(m, g, thrust, time).time);
      }
      m = push(m, demand, dt, g, drag);
      use(demand, dt, m);
      time -= dt;
      if (drag && time > STEADY && m.t - refined >= 0.5) {
        time = Math.min(time, brakingTime(m, g, thrust, time).time);
        refined = m.t;
      }
      if (heightOf(m, g) < 0.3 * gateHeight(g)) break;
    }
  }
  const gate = m.t;
  for (let i = 0; i < 4000 && heightOf(m, g) > 0; i++) {
    const full = thrust.now(),
      a = againstWind(finalDemand(m, g, full, drag), m, g, craft.hold);
    if (a.length() > full) a.setLength(full);
    const h = heightOf(m, g),
      dt = h > 200 ? 0.5 : h > 20 ? 0.2 : 0.1;
    m = push(m, a, dt, g, drag);
    use(a, dt, m);
  }
  const place = fixedUnit(m.r, g, m.t);
  return {
    burns: done,
    ignition,
    gate,
    touchdown: m.t,
    place,
    miss: place.angleTo(g.unit) * g.body.radius,
    deltaV: thrust.used,
    left: thrust.left(),
    speed: m.v.clone().sub(groundVelocity(g.body, m.r)).length(),
    lowest,
    drops,
    load,
    dry: !thrust.now()
  };
}
/**
 * Where a craft that falls to the ground stops when it brakes against its flight: the place it can land at
 * without steering for one. Null when full thrust does not stop it above the ground.
 */
export function naturalPlace(start: Motion, g: Goal, craft: LanderCraft): T.Vector3 | null {
  const gate = gateHeight(g),
    gently = gateSpeed(g),
    stopFrom = (wait: number, share: number, raise: number) => {
      const thrust = craft.thrust();
      let m = fall(start, wait, g.body, craft.drag);
      for (let i = 0; i < 4000; i++) {
        const wind = m.v.clone().sub(groundVelocity(g.body, m.r)),
          speed = wind.length(),
          up = m.r.clone().normalize(),
          sink = -wind.dot(up),
          full = thrust.now() * share;
        // A craft that is raised stops sinking first; what is left then goes sideways.
        if (
          speed <= gently + 1 ||
          (raise > 0 && sink < gently && speed < 3 * gently) ||
          !full ||
          heightOf(m, g) < -5000
        )
          break;
        const dt = Math.min(0.5, (speed - gently) / full),
          way = wind.divideScalar(-speed);
        if (raise && sink > 0) way.addScaledVector(up, raise).normalize();
        m = push(m, way.multiplyScalar(full), dt, g, craft.drag);
        thrust.burn(full * dt);
      }
      return m;
    },
    ground = passage(start, g, craft.drag, 40000);
  if (!Number.isFinite(ground)) return null;
  // Against the flight where that is enough; full thrust, raised more and more, where the ground is near.
  for (const [share, raise] of [
    [0.78, 0],
    [0.9, 0],
    [0.95, 0.1],
    [0.95, 0.2],
    [0.97, 0.4],
    [1, 0.8],
    [1, 0]
  ] as const) {
    if (heightOf(stopFrom(0, share, raise), g) < (share < 1 ? gate : 5)) continue;
    let low = 0,
      high = ground;
    for (let i = 0; i < 18; i++) {
      const mid = (low + high) / 2;
      if (heightOf(stopFrom(mid, share, raise), g) > gate) low = mid;
      else high = mid;
    }
    // Raised, there is no time to wait for: it burns at once and stops where it stops.
    const end = stopFrom(raise ? 0 : low, share, raise);
    return fixedUnit(end.r, g, end.t);
  }
  return null;
}
