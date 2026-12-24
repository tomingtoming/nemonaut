// Braking from the speed of an orbit through thin air: the engine against the flight, where the air pushes as hard
// as it does. The law without air (brakingDemand, lander-guidance.ts) knows nothing of that and lights far too
// early. Here the rest of the burn is flown ahead on paper instead, with the drag in it, for one throttle and one
// small lean up and to the side; the three are set so that it ends at the gate over the target. Below SLOW the
// other law takes over, for which the air is little by then. Both the forecast and the autopilot use it. Pure.
import * as T from 'three';
import {
  gateHeight,
  gateSpeed,
  goalUnit,
  groundVelocity,
  pull,
  type Drag,
  type Goal,
  type Motion,
  type Thrust,
  type WindHold
} from './lander-guidance.js';
import {bodyAir} from './planet.js';
/** Speed over the ground (m/s) from which on down the law without air lands the craft. */
export const SLOW = 180;
/** The share of the thrust the burn is planned with, straight against the flight: the rest is reserve. */
const LIT = 0.78;
/** It may be lit earlier for a target that is near, or later for a far one: between these shares. */
const SOONEST = 0.5,
  LATEST = 0.9;
export interface AirBrake {
  share: number;
  /** Radians off the way straight against the flight: up, and to the side. */
  lift: number;
  side: number;
}
/** One step under thrust. */
export function pushed(m: Motion, a: T.Vector3, dt: number, g: Goal, drag: Drag): Motion {
  const half = m.r.clone().addScaledVector(m.v, dt / 2),
    total = pull(half, m.v, g.body, drag).add(a),
    v = m.v.clone().addScaledVector(total, dt);
  return {r: half.addScaledVector(v, dt / 2), v, t: m.t + dt};
}
const windOf = (m: Motion, g: Goal): T.Vector3 => m.v.clone().sub(groundVelocity(g.body, m.r));
/** Where the thrust points (a unit vector). */
export function brakeWay(m: Motion, g: Goal, {lift, side}: Pick<AirBrake, 'lift' | 'side'>): T.Vector3 {
  const back = windOf(m, g).negate().normalize(),
    up = m.r.clone().normalize();
  up.addScaledVector(back, -up.dot(back));
  if (up.lengthSq() < 1e-6) return back;
  up.normalize();
  const across = back.clone().cross(up);
  return back.addScaledVector(up, Math.tan(lift)).addScaledVector(across, Math.tan(side)).normalize();
}
const heightOf = (m: Motion, g: Goal): number => m.r.length() - g.body.radius - g.stand;
/** Where the burn ends that begins now. */
function stopOf(start: Motion, g: Goal, thrust: Thrust, drag: Drag, c: AirBrake): Motion {
  const gently = gateSpeed(g);
  let m = start;
  for (let i = 0; i < 1200; i++) {
    const speed = windOf(m, g).length(),
      full = thrust.now() * c.share;
    if (speed <= gently + 1 || !full || heightOf(m, g) < -5000) break;
    const dt = Math.min(0.5, (speed - gently) / full);
    m = pushed(m, brakeWay(m, g, c).multiplyScalar(full), dt, g, drag);
    thrust.burn(full * dt);
  }
  return m;
}
/**
 * Whether it is time to light the engine: the burn that ends at the gate's height now comes as far as the target.
 * Short of it the craft waits, until that takes nearly all of the thrust.
 */
export function brakeDue(m: Motion, g: Goal, thrust: () => Thrust, drag: Drag): boolean {
  const end = (share: number) => stopOf(m, g, thrust(), drag, {share, lift: 0, side: 0}),
    high = (at: Motion) => heightOf(at, g) > gateHeight(g);
  if (!high(end(LATEST))) return true;
  // (Lit now it would stop in the air even so: it is far too early.)
  if (high(end(SOONEST))) return false;
  let low = SOONEST,
    up = LATEST;
  for (let i = 0; i < 5; i++) {
    const mid = (low + up) / 2;
    if (high(end(mid))) up = mid;
    else low = mid;
  }
  const stop = end(up),
    along = windOf(m, g);
  return stop.r.clone().normalize().sub(goalUnit(g, stop.t)).dot(along) >= 0;
}
/** The most the thrust may lean off the flight in that wind (rad). */
function mostLean(m: Motion, g: Goal, hold: WindHold | null): number {
  const {density} = bodyAir(g.body, Math.max(0, m.r.length() - g.body.radius));
  return Math.min(0.14, hold ? 0.7 * hold((density * windOf(m, g).lengthSq()) / 2) : 0.14);
}
/** The throttle and the lean that end the burn at the gate; `from`: what they were, `rounds` of refinement. */
export function solveBrake(
  m: Motion,
  g: Goal,
  thrust: () => Thrust,
  drag: Drag,
  hold: WindHold | null,
  from: AirBrake = {share: LIT, lift: 0, side: 0},
  rounds = 5
): AirBrake {
  const most = mostLean(m, g, hold),
    within = (c: AirBrake): AirBrake => ({
      share: T.MathUtils.clamp(c.share, 0.25, 1),
      lift: T.MathUtils.clamp(c.lift, -most, most),
      side: T.MathUtils.clamp(c.side, -most, most)
    }),
    up = m.r.clone().normalize(),
    along = windOf(m, g);
  along.addScaledVector(up, -along.dot(up)).normalize();
  const across = up.clone().cross(along),
    /** Metres the end lies over the gate, past the target and beside it. */
    miss = (c: AirBrake): T.Vector3 => {
      const end = stopOf(m, g, thrust(), drag, c),
        off = end.r.clone().normalize().sub(goalUnit(g, end.t)).multiplyScalar(g.body.radius);
      return new T.Vector3(heightOf(end, g) - gateHeight(g), off.dot(along), off.dot(across));
    };
  let c = within(from);
  for (let i = 0; i < rounds; i++) {
    const here = miss(c);
    if (Math.abs(here.x) < 15 && Math.hypot(here.y, here.z) < 40) break;
    const step = {share: c.share > 0.95 ? -0.03 : 0.03, lift: 0.02, side: 0.02},
      by = (k: keyof AirBrake) =>
        miss({...c, [k]: c[k] + step[k]})
          .sub(here)
          .divideScalar(step[k]),
      a = by('share'),
      b = by('lift'),
      d = by('side'),
      way = new T.Matrix3().set(a.x, b.x, d.x, a.y, b.y, d.y, a.z, b.z, d.z);
    if (!(Math.abs(way.determinant()) > 1e-6)) break;
    const change = here.negate().applyMatrix3(way.invert());
    c = within({
      share: c.share + T.MathUtils.clamp(change.x, -0.15, 0.15),
      lift: c.lift + T.MathUtils.clamp(change.y, -0.06, 0.06),
      side: c.side + T.MathUtils.clamp(change.z, -0.06, 0.06)
    });
  }
  // The height comes first: what the lean cannot reach is left to the last kilometres.
  for (let i = 0, low = 0.25, high = 1; i < 9; i++) {
    const share = i ? (low + high) / 2 : c.share,
      over = heightOf(stopOf(m, g, thrust(), drag, {...c, share}), g) - gateHeight(g);
    if (i === 0 && Math.abs(over) < 60) break;
    if (over < 0) low = share;
    else high = share;
    c = {...c, share: high};
  }
  return c;
}
/** Whether the target is too far off for the last kilometres, so that the craft would sink to the ground on the way. */
export const outOfReach = (m: Motion, g: Goal, full: number, time: number): boolean =>
  time > (2.6 * windOf(m, g).length()) / Math.max(0.1, full) + 8;
/** Whether this law flies the craft now. */
export const brakesInAir = (m: Motion, g: Goal): boolean => windOf(m, g).length() > SLOW;
