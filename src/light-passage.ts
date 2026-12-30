// The way to another world under the constant push of light: thrust one way, turn over, brake. Between the planets the
// pull of the Sun bends it by a few thousandths; the plan is found by flying it ahead in the numbers of the flight itself
// (light-cruise.ts) and mending six things until it ends where and as fast as it should: the way of the first burn, the way
// of the second, and how long each lasts. Pure.
import * as T from 'three';
import {SUN, type CelestialBody, type OrbitingBody} from './bodies.js';
import {bodyState, referenceBody} from './celestial.js';
import {coastDrift, keplerDrift} from './coast-orbit.js';
import {LIGHT} from './light-drive.js';

export interface LightState {
  /** Δv spent since the plan began (m/s): so much lighter the craft has become. */
  spent?: number;
  position: T.Vector3;
  velocity: T.Vector3;
  time: number;
}
export interface LightBurn {
  /** Way of the push (unit). */
  way: T.Vector3;
  /** Seconds. */
  lasts: number;
}
export interface LightPassage {
  first: LightBurn;
  second: LightBurn;
  /** Seconds without thrust between the two, in which the craft turns over. */
  turning: number;
  arrival: number;
  /** Greatest speed against the state it sets out in (m/s), and Δv in all (m/s). */
  fastest: number;
  deltaV: number;
  /** How far (m) and how fast (m/s) past its goal the plan ends. */
  miss: number;
  past: number;
}
/**
 * One stretch of the way with a steady thrust, or none. `accel`: what it gives (m/s²) with nothing spent. `sunOnly`: only
 * the Sun pulls, as between the worlds: a smooth path without edges, for the search.
 */
export function flyAhead(
  s: LightState,
  way: T.Vector3 | null,
  accel: number,
  seconds: number,
  sunOnly = false
): LightState {
  let {position, velocity, time, spent = 0} = s;
  const end = time + seconds;
  for (let n = 0; time < end - 1e-6 && n < 5000; n++) {
    const body = sunOnly ? SUN : referenceBody(position, time),
      centre = bodyState(body, time),
      r = position.distanceTo(centre.position),
      // A small part of the time in which the pull changes, and never long.
      dt = Math.min(end - time, 600, 0.05 * Math.sqrt(r ** 3 / body.mu)),
      // (The lighter, the faster: a passage burns some thousandths of the craft.)
      gain = way ? -LIGHT * Math.log(1 - (accel * Math.exp(spent / LIGHT) * dt) / LIGHT) : 0,
      push = (way ?? new T.Vector3()).clone().multiplyScalar(gain / 2),
      from = velocity.clone().add(push);
    let out;
    if (sunOnly) {
      const local = keplerDrift(
          position.clone().sub(centre.position),
          from.sub(centre.velocity),
          body.mu,
          dt
        ),
        then = bodyState(body, time + dt);
      out = {position: local.position.add(then.position), velocity: local.velocity.add(then.velocity)};
    } else out = coastDrift(position, from, time, dt);
    position = out.position;
    velocity = out.velocity.clone().add(push);
    time += dt;
    spent += gain;
  }
  return {position, velocity, time, spent};
}
/** Where a craft shall be, and how fast, at a time. */
export type LightGoal = (time: number) => {position: T.Vector3; velocity: T.Vector3};
/**
 * A place on a circular orbit about `goal` at `radius`, abeam of the way from which the craft comes: the light it brakes
 * with goes past the world and not onto it.
 */
export function besideGoal(goal: OrbitingBody, radius: number, from: T.Vector3): LightGoal {
  return time => {
    const at = bodyState(goal, time),
      way = at.position.clone().sub(from).normalize(),
      side = new T.Vector3(1, 0, 0).cross(way).normalize(),
      speed = Math.sqrt(goal.mu / radius);
    return {
      position: at.position.clone().addScaledVector(side, radius),
      velocity: at.velocity.clone().addScaledVector(way, speed)
    };
  };
}
type Off = {off: number[]; fast: number; time: number};
/** Solves the six for a craft that pushes with `accel`; null when nothing is found. */
export function planPassage(
  s: LightState,
  goal: LightGoal,
  accel: number,
  turning = 120,
  /** The two burns it should be near, where the way is under way already; else half and half. */
  near?: readonly [LightBurn, LightBurn]
): LightPassage | null {
  /** What a craft that nothing pulls would have to be pushed over (m) in `span` seconds. */
  const gapIn = (span: number) => {
    const end = goal(s.time + span);
    return end.position
      .clone()
      .sub(s.position)
      .addScaledVector(s.velocity.clone().add(end.velocity), -span / 2);
  };
  /** The two burns (Δv) that would do it with nothing pulling, half the time each; what is under way already counts. */
  const halves = (span: number): [T.Vector3, T.Vector3] => {
      const over = gapIn(span).multiplyScalar(2 / span),
        half = goal(s.time + span)
          .velocity.sub(s.velocity)
          .divideScalar(2);
      return [half.clone().add(over), half.sub(over)];
    },
    needs = (span: number) => {
      const [a, b] = halves(span);
      return (a.length() + b.length()) / accel;
    };
  let span = near ? near[0].lasts + near[1].lasts : 60;
  if (!near) {
    // The shortest time in which such a thrust can do it.
    while (needs(span) > span && span < 1e8) span *= 1.3;
    let least = span / 1.3;
    for (let i = 0; i < 40; i++) {
      const mid = (least + span) / 2;
      if (needs(mid) > mid) least = mid;
      else span = mid;
    }
  }
  const guess = near ? null : halves(span),
    // A miss in metres weighs like the speed that would make it up over the whole way.
    scale = [1 / span, 1 / span, 1 / span, 1, 1, 1],
    size = (off: readonly number[]) => Math.hypot(...off.map((v, i) => v * scale[i])),
    burn = (v: readonly number[], i: number): LightBurn => {
      const own = new T.Vector3(v[i], v[i + 1], v[i + 2]);
      return {way: own.clone().normalize(), lasts: own.length() / accel};
    },
    ends = (v: readonly number[], sunOnly: boolean): Off => {
      const one = burn(v, 0),
        two = burn(v, 3),
        fast = flyAhead(s, one.way, accel, one.lasts, sunOnly),
        at = flyAhead(flyAhead(fast, null, accel, turning, sunOnly), two.way, accel, two.lasts, sunOnly),
        to = goal(at.time);
      return {
        off: [...at.position.sub(to.position).toArray(), ...at.velocity.sub(to.velocity).toArray()],
        fast: fast.velocity.distanceTo(s.velocity),
        time: at.time
      };
    };
  // Both burns as the Δv each gives (m/s): its way and its length in one.
  let x = near
      ? near.flatMap(b =>
          b.way
            .clone()
            .multiplyScalar(b.lasts * accel)
            .toArray()
        )
      : (guess ?? []).flatMap(b => b.toArray()),
    /** What the worlds near the two ends add to the smooth path: aimed off by as much. */
    lead = [0, 0, 0, 0, 0, 0],
    best: {x: number[]; end: Off} | null = null;
  for (let round = 0; round < 12; round++) {
    const smooth = mend(
      x,
      v => ends(v, true).off.map((o, i) => o + lead[i]),
      size,
      scale,
      1e-4 * accel * span
    );
    if (!smooth) break;
    x = smooth;
    const end = ends(x, false);
    if (!best || size(end.off) < size(best.end.off)) best = {x, end};
    if (size(end.off) < 1e-3) break;
    const plain = ends(x, true).off;
    lead = end.off.map((o, i) => o - plain[i]);
  }
  if (!best) return null;
  const {off} = best.end,
    miss = Math.hypot(...off.slice(0, 3)),
    past = Math.hypot(...off.slice(3)),
    first = burn(best.x, 0),
    second = burn(best.x, 3);
  if (!(miss < 1e6) || !(past < 100)) return null;
  return {
    ...{first, second, turning, miss, past, arrival: best.end.time, fastest: best.end.fast},
    deltaV: (first.lasts + second.lasts) * accel
  };
}
/** Newton's way to the six for which nothing is off; null when it does not get there. */
function mend(
  from: readonly number[],
  offOf: (v: readonly number[]) => number[],
  size: (off: readonly number[]) => number,
  scale: readonly number[],
  d: number
): number[] | null {
  let x = [...from],
    off = offOf(x);
  for (let round = 0; round < 30; round++) {
    if (size(off) < 1e-4) return x;
    const slopes = x.map((_, k) =>
        offOf(x.map((o, i) => (i === k ? o + d : o))).map((o, i) => ((o - off[i]) * scale[i]) / d)
      ),
      step = solve(
        off.map((_, i) => slopes.map(r => r[i])),
        off.map((o, i) => -o * scale[i])
      );
    if (!step) return null;
    let mended = false;
    for (let share = 1; share > 0.01 && !mended; share /= 2) {
      const v = x.map((o, i) => o + share * step[i]),
        now = offOf(v);
      if (size(now) >= size(off)) continue;
      [x, off, mended] = [v, now, true];
    }
    if (!mended) break;
  }
  return size(off) < 0.1 ? x : null;
}
/** How near (m) a body's middle a plan's first burn passes in its first `seconds`. */
export function leastDistance(
  s: LightState,
  burn: LightBurn,
  accel: number,
  body: CelestialBody,
  seconds = 1800
): number {
  const piece = Math.min(burn.lasts, seconds) / 60;
  let at = s,
    least = Infinity;
  for (let i = 0; i < 60; i++) {
    at = flyAhead(at, burn.way, accel, piece);
    least = Math.min(least, at.position.distanceTo(bodyState(body, at.time).position));
  }
  return least;
}
/** Gauss with the largest pivot. */
function solve(a: readonly (readonly number[])[], b: readonly number[]): number[] | null {
  const n = b.length,
    m = a.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(m[r][c]) > Math.abs(m[p][c])) p = r;
    if (Math.abs(m[p][c]) < 1e-14) return null;
    [m[c], m[p]] = [m[p], m[c]];
    for (let r = 0; r < n; r++)
      if (r !== c) {
        const k = m[r][c] / m[c][c];
        for (let j = c; j <= n; j++) m[r][j] -= k * m[c][j];
      }
  }
  return m.map((r, i) => r[n] / r[i]);
}
