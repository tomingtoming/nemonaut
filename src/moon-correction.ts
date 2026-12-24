// The small burn on the way to a moon that puts the pass right: the path as it is hits the ground there, runs by
// far outside, or misses the moon altogether, because no departure is flown to the centimetre a second (28,000 km
// out, one metre a second at home is hundreds of kilometres). Found on the path without the moon's pull, where
// the nearest point moves evenly with the burn; the height of the true pass, with it, is what is aimed at.
// Pure: no DOM, no flight state.
import * as T from 'three';
import {bodyState, bodyOrbitState, type OrbitState} from './celestial.js';
import {planetOfMoon, satelliteById, type Satellite} from './bodies.js';
import {coastDrift} from './coast-orbit.js';
import {moonEncounter, type MoonEncounter} from './moon-encounter.js';

export interface PassCorrection {
  time: number;
  /** Where and how fast the craft is then, before the burn. */
  position: T.Vector3;
  velocity: T.Vector3;
  impulse: T.Vector3;
  deltaV: number;
  /** The height (m) over the moon's ground of the pass it leads to. */
  altitude: number;
}
/** Shares of the way there at which a burn is looked for: the later the dearer, the sooner the less exact. */
const MOMENTS = [0, 0.1, 0.25, 0.4, 0.6, 0.8];
/** No path is mended with more than this (m/s): then another departure is the answer. */
const MOST = 400;
/** The nearest point is aimed at this closely (share of the height, m at the least). */
const CLOSE = 0.05,
  CLOSE_AT_LEAST = 1000;

/** Whether the pass is one to go on with. */
export function goodPass(pass: Pick<MoonEncounter, 'body' | 'enter' | 'altitude'>): boolean {
  const mend = satelliteById(pass.body.id)?.guide.mend;
  return pass.enter !== null && !!mend && pass.altitude >= mend.low && pass.altitude <= mend.high;
}

interface Moment {
  time: number;
  position: T.Vector3;
  velocity: T.Vector3;
}
/** From the moon at the nearest point of the path, its pull left out: the way to the craft; and when that is. */
function miss(
  at: Moment,
  dv: T.Vector3,
  moon: Satellite,
  guess: number
): {b: T.Vector3; v: T.Vector3; time: number} | null {
  const velocity = at.velocity.clone().add(dv);
  let time = guess;
  try {
    for (let i = 0; i < 12; i++) {
      const p = coastDrift(at.position, velocity, at.time, time - at.time),
        m = bodyState(moon, time),
        r = p.position.sub(m.position),
        v = p.velocity.sub(m.velocity),
        step = r.dot(v) / v.lengthSq();
      if (Math.abs(step) < 0.01) return {b: r, v, time};
      time -= Math.max(-3600, Math.min(3600, step));
      if (!(time > at.time)) return null;
    }
  } catch {}
  return null;
}
/** The smallest burn at one moment whose path passes the moon at `want` (from its centre, square to the path). */
function burnTo(at: Moment, want: (b: T.Vector3) => T.Vector3, moon: Satellite, guess: number) {
  const dv = new T.Vector3(),
    h = 0.05;
  for (let i = 0; i < 12; i++) {
    const here = miss(at, dv, moon, guess);
    if (!here) return null;
    guess = here.time;
    const off = want(here.b).sub(here.b);
    if (off.length() < 200) return {dv, time: guess};
    // Along the path nothing can be asked for: the two directions square to it are met with the least change.
    const e1 = here.b.clone().normalize(),
      e2 = here.v.clone().normalize().cross(e1),
      a = new T.Vector3(),
      c = new T.Vector3();
    for (const axis of ['x', 'y', 'z'] as const) {
      const next = dv.clone();
      next[axis] += h;
      const there = miss(at, next, moon, guess);
      if (!there) return null;
      there.b.sub(here.b).divideScalar(h);
      a[axis] = there.b.dot(e1);
      c[axis] = there.b.dot(e2);
    }
    const aa = a.lengthSq(),
      cc = c.lengthSq(),
      ac = a.dot(c),
      size = aa * cc - ac * ac;
    if (!(size > 0)) return null;
    const p = off.dot(e1),
      q = off.dot(e2),
      step = a.multiplyScalar((p * cc - q * ac) / size).addScaledVector(c, (q * aa - p * ac) / size),
      reach = 60;
    if (step.length() > reach) step.setLength(reach);
    dv.add(step);
    if (!(dv.length() < MOST)) return null;
  }
  return null;
}
/**
 * The cheapest burn from `lead` seconds on that lets the path `o` pass `moon` at the height `aim` over its
 * ground; null when there is none on this path.
 */
export function searchCorrection(
  o: OrbitState,
  moon: Satellite,
  {aim = moon.guide.mend.aim, lead}: {aim?: number; lead: number}
): PassCorrection | null {
  if (o.bodyId !== moon.parent) return null;
  const now = o.universalTime,
    from = o.r.clone().add(o.center),
    velocity = o.relativeVelocity.clone().add(o.bodyVelocity),
    pass = moonEncounter(o, [moon]);
  if (!pass || pass.time <= now + lead + 600) return null;
  // A burn this small cannot be planned: near a small moon the same change is made later, where it takes more.
  const least = planetOfMoon(moon.id) ? 0.7 : 0;
  let best: PassCorrection | null = null;
  for (const share of least ? [...MOMENTS, 0.9, 0.95] : MOMENTS) {
    const wait = lead + (pass.time - now - lead) * share;
    let at: Moment;
    try {
      at = {time: now + wait, ...coastDrift(from, velocity, now, wait)};
    } catch {
      continue;
    }
    // From how far off the moon's pull brings the craft to that height: worked out, then set right by the true pass.
    const speed = miss(at, new T.Vector3(), moon, pass.time),
      fast =
        speed &&
        coastDrift(at.position, at.velocity, at.time, speed.time - at.time)
          .velocity.sub(bodyState(moon, speed.time).velocity)
          .length();
    if (!speed || !fast) continue;
    const low = moon.radius + aim;
    let off = low * Math.sqrt(1 + (2 * moon.mu) / (low * fast * fast));
    for (let i = 0; i < 6; i++) {
      const side = (b: T.Vector3) =>
          b.length() > 1 ? b.clone().setLength(off) : o.normal.clone().setLength(off),
        found = burnTo(at, side, moon, speed.time);
      if (!found) break;
      const {dv} = found,
        after = bodyOrbitState(at.position, at.velocity.clone().add(dv), at.time),
        // (among all: a way through another moon's sphere is none)
        met = moonEncounter(after),
        led = met?.enter != null && met.body !== moon ? null : moonEncounter(after, [moon]);
      if (led?.enter != null && Math.abs(led.altitude - aim) < Math.max(CLOSE_AT_LEAST, CLOSE * aim)) {
        if (dv.length() >= least && (!best || dv.length() < best.deltaV - 0.2))
          best = {...at, impulse: dv, deltaV: dv.length(), altitude: led.altitude};
        break;
      }
      if (!led) break;
      // The height grows with the distance aimed past, a little faster than that.
      off = Math.max(low, off - (led.altitude - aim) * 0.8);
    }
  }
  return best;
}
let known: {key: string; until: number; found: PassCorrection | null}[] = [];
/** The same, remembered while the path stays what it is and the burn is still to come. */
export function followCorrection(o: OrbitState, moon: Satellite, lead: number): PassCorrection | null {
  const key = [o.evec, o.normal]
      .flatMap(v => v.toArray())
      .concat(o.p / 1e6)
      .map(n => n.toFixed(5))
      .concat(o.bodyId, moon.id)
      .join(),
    now = o.universalTime,
    kept = known.find(k => k.key === key && now < k.until && now > k.until - 1e6);
  if (kept) return kept.found;
  const found = searchCorrection(o, moon, {lead});
  known = [
    {key, until: found ? Math.max(now + 30, found.time - lead) : now + 120, found},
    ...known.filter(k => k.key !== key)
  ].slice(0, 4);
  return found;
}
