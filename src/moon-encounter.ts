// The next meeting of an orbit about a body with one of its moons, or about the Sun with a planet, as the map
// shows it: when the craft enters its
// sphere of influence, how near it passes and when, and the path up to there. Both arcs are the conics
// the flight itself coasts on; no thrust is counted. Pure: no DOM, no flight state.
import type * as T from 'three';
import {SUN, SUN_FIRE, circlingBodies, orbitShape, reachOf, type OrbitingBody} from './bodies.js';
import {bodyOrbitState, bodyState, type OrbitState} from './celestial.js';
import {coastDrift} from './coast-orbit.js';
import {apsisPlan, surfaceImpactTime} from './orbit-plan.js';

/** A point of the path: in space, and from the Moon at the same moment. */
export interface EncounterPoint {
  time: number;
  position: T.Vector3;
  moon: T.Vector3;
}
export interface MoonEncounter {
  /** The moon that is met. */
  body: OrbitingBody;
  /** When the craft enters the Moon's sphere of influence; null when it only passes outside. */
  enter: number | null;
  /** The nearest point to the Moon: its time, the height above the ground (negative: it hits), the place. */
  time: number;
  altitude: number;
  position: T.Vector3;
  moon: T.Vector3;
  /** Seconds of flight that were searched, from the orbit's own time. */
  horizon: number;
  /** The search ended while they still came nearer. */
  atEnd: boolean;
  /** From the orbit's own time through the sphere of influence. */
  path: EncounterPoint[];
}
/** The longest flight searched (s): a week; about the Sun three of home's years. */
const LONGEST = 604800,
  LONGEST_AT_SUN = 2.8e7;
const STEPS = 480;
/** The moons an orbit comes near to: one that stays lower than a moon never comes into question. */
function inReach(o: OrbitState): OrbitingBody[] {
  return circlingBodies(o.body).filter(moon => !(o.energy < 0 && o.body.radius + o.apoapsis < reachOf(moon)));
}
/** Seconds until a path that comes too near to the Sun is nearest to it, where it ends at the latest. */
const burnsUp = (o: OrbitState): number =>
  o.bodyId === SUN.id && o.periapsis < SUN_FIRE && o.vertical < 0
    ? (apsisPlan(o).periapsis?.time ?? 0)
    : Infinity;
/** The nearest point to one moon so far. */
interface Near {
  moon: OrbitingBody;
  gap: number;
  index: number;
}
/**
 * The meeting within one turn from the orbit's own time: the first moon whose sphere of influence it enters; or
 * else the one it goes out to (on its way it may well run nearer to an inner one), and of a path that does not
 * come back the one it passes nearest to. Null for an orbit that stays far below every moon.
 */
export function moonEncounter(
  o: OrbitState,
  among: readonly OrbitingBody[] = inReach(o)
): MoonEncounter | null {
  if (!among.length || o.normal.lengthSq() < 0.5) return null;
  const longest = o.bodyId === SUN.id ? LONGEST_AT_SUN : LONGEST,
    start = o.universalTime,
    horizon = Math.min(o.energy < 0 ? o.period : longest, longest, surfaceImpactTime(o), burnsUp(o)),
    from = o.r.clone().add(o.center),
    velocity = o.relativeVelocity.clone().add(o.bodyVelocity),
    at = (time: number) => ({time, ...coastDrift(from, velocity, start, time - start)}),
    gap = (p: {time: number; position: T.Vector3}, moon: OrbitingBody) =>
      p.position.distanceTo(bodyState(moon, p.time).position),
    seen = (p: {time: number; position: T.Vector3}, moon: OrbitingBody): EncounterPoint => ({
      time: p.time,
      position: p.position,
      moon: bodyState(moon, p.time).position
    });
  /** The meeting with a body whose edge is crossed at `high`. */
  const meeting = (
    moon: OrbitingBody,
    high: number,
    path: readonly ReturnType<typeof at>[]
  ): MoonEncounter => {
    const entry = at(high),
      inside = bodyOrbitState(entry.position, entry.velocity, high, moon),
      wait = apsisPlan(inside).periapsis?.time ?? 0,
      closest = high + wait,
      through = (time: number): EncounterPoint => ({
        time,
        position: coastDrift(entry.position, entry.velocity, high, time - high).position,
        moon: bodyState(moon, time).position
      }),
      way = [...path, entry].map(q => seen(q, moon));
    const nearest = through(closest),
      // It leaves as long after the nearest point as it came before it; the ground ends it there.
      until = inside.periapsis < 0 ? closest : closest + wait;
    for (let k = 1; k <= 120; k++) {
      const point = through(high + ((until - high) * k) / 120);
      if (point.position.distanceTo(point.moon) < moon.radius) break;
      way.push(point);
    }
    return {
      body: moon,
      enter: high,
      time: closest,
      altitude: inside.periapsis,
      position: nearest.position,
      moon: nearest.moon,
      horizon,
      atEnd: false,
      path: way
    };
  };
  if (!(horizon > 0)) return null;
  if (o.bodyId === SUN.id) {
    // A planet's sphere is small against its orbit: a path may cross it between two of the points looked at. So
    // every place where the two come nearer than before and after is looked at closely.
    const path = Array.from({length: STEPS + 1}, (_, i) => at(start + (horizon * i) / STEPS)),
      nears = among.flatMap(moon => approaches(moon, path, at, gap)),
      [met] = nears.filter(n => n.enter !== null).sort((a, b) => (a.enter ?? 0) - (b.enter ?? 0));
    if (met?.enter != null) {
      const {enter} = met;
      return meeting(
        met.moon,
        enter,
        path.filter(p => p.time < enter)
      );
    }
    // Else the one it comes nearest to, measured by the size of its sphere.
    const close = nears.reduce<Approach | null>(
      (a, b) => (!a || b.gap / b.moon.sphereOfInfluence < a.gap / a.moon.sphereOfInfluence ? b : a),
      null
    );
    if (!close) return null;
    const p = seen(at(close.time), close.moon);
    return {
      body: close.moon,
      enter: null,
      time: p.time,
      altitude: close.gap - close.moon.radius,
      position: p.position,
      moon: p.moon,
      horizon,
      atEnd: close.atEnd,
      path: path.map(q => seen(q, close.moon))
    };
  }
  const path: ReturnType<typeof at>[] = [],
    near: Near[] = among.map(moon => ({moon, gap: Infinity, index: 0}));
  let before = at(start);
  for (let i = 0; i <= STEPS; i++) {
    const p = at(start + (horizon * i) / STEPS),
      // (Another planet has moved on by then, and its moons with it.)
      out = p.position.distanceTo(o.body.parent === SUN.id ? bodyState(o.body, p.time).position : o.center);
    let met: {moon: OrbitingBody; low: number; high: number} | null = null;
    for (const n of near) {
      const {moon} = n,
        {nearest, farthest} = orbitShape(moon);
      // Nearer to it than their distances from the parent differ the two cannot be: mostly that is enough.
      if (Math.max(nearest - out, out - farthest) >= Math.max(n.gap, moon.sphereOfInfluence)) continue;
      const distance = gap(p, moon);
      if (distance < n.gap) Object.assign(n, {gap: distance, index: i});
      if (distance >= moon.sphereOfInfluence) continue;
      // The edge lies between the last two.
      let low = before.time,
        high = p.time;
      for (let k = 0; k < 40 && high - low > 1e-3; k++) {
        const middle = (low + high) / 2;
        if (gap(at(middle), moon) < moon.sphereOfInfluence) high = middle;
        else low = middle;
      }
      if (!met || high < met.high) met = {moon, low, high};
    }
    if (met) return meeting(met.moon, met.high, path);
    path.push(p);
    before = p;
  }
  const passes = near.map(({moon, index}) => {
    let low = start + (horizon * Math.max(0, index - 1)) / STEPS,
      high = start + (horizon * Math.min(STEPS, index + 1)) / STEPS;
    for (let k = 0; k < 40; k++) {
      const a = low + (high - low) / 3,
        b = high - (high - low) / 3;
      if (gap(at(a), moon) < gap(at(b), moon)) high = b;
      else low = a;
    }
    const p = seen(at((low + high) / 2), moon);
    return {moon, index, p, altitude: p.position.distanceTo(p.moon) - moon.radius};
  });
  const top = o.body.radius + o.apoapsis,
    off = ({moon, altitude}: (typeof passes)[number]) =>
      o.energy < 0 ? Math.abs(moon.orbitRadius - top) : altitude,
    {moon, index, p, altitude} = passes.reduce((a, b) => (off(b) < off(a) ? b : a));
  return {
    body: moon,
    enter: null,
    time: p.time,
    altitude,
    position: p.position,
    moon: p.moon,
    horizon,
    atEnd: index === STEPS,
    path: path.map(q => seen(q, moon))
  };
}
/** A place where a path about the Sun comes nearest to a planet, and when it enters its sphere before that. */
interface Approach {
  moon: OrbitingBody;
  time: number;
  gap: number;
  enter: number | null;
  atEnd: boolean;
}
type Point = {time: number; position: T.Vector3};
function approaches(
  moon: OrbitingBody,
  path: readonly Point[],
  at: (time: number) => Point,
  gap: (p: Point, moon: OrbitingBody) => number
): Approach[] {
  const gaps = path.map(p => gap(p, moon)),
    edge = moon.sphereOfInfluence,
    last = path.length - 1,
    found: Approach[] = [];
  // (Not the start: a craft that has just left the planet is nearest to it then.)
  for (let i = 1; i <= last; i++) {
    if (gaps[i] > gaps[i - 1] || (i < last && gaps[i] >= gaps[i + 1])) continue;
    let low = path[i - 1].time,
      high = path[Math.min(last, i + 1)].time;
    for (let k = 0; k < 60; k++) {
      const a = low + (high - low) / 3,
        b = high - (high - low) / 3;
      if (gap(at(a), moon) < gap(at(b), moon)) high = b;
      else low = a;
    }
    const time = (low + high) / 2,
      nearest = gap(at(time), moon);
    let enter: number | null = null,
      before = i - 1;
    while (before > 0 && gaps[before] < edge) before--;
    if (nearest < edge && gaps[before] >= edge) {
      let outside = path[before].time;
      let inside = time;
      for (let k = 0; k < 60 && inside - outside > 1e-3; k++) {
        const middle = (inside + outside) / 2;
        if (gap(at(middle), moon) < edge) inside = middle;
        else outside = middle;
      }
      enter = inside;
    }
    found.push({moon, time, gap: nearest, enter, atEnd: i === last});
  }
  return found;
}
/** The last answers: the same orbit is asked about by every readout, several times a second. */
let known: {key: string; at: number; found: MoonEncounter | null}[] = [];
/**
 * The same, remembered while the orbit stays what it is. `now`: a coasting craft keeps the answer it had until
 * the meeting is past.
 */
export function followEncounter(o: OrbitState, now = o.universalTime): MoonEncounter | null {
  const among = inReach(o);
  if (!among.length) return null;
  const key = [o.evec, o.normal]
      .flatMap(v => v.toArray())
      .concat(o.p / 1e6)
      .map(n => n.toFixed(5))
      .concat(o.bodyId)
      .join(),
    kept = known.find(
      k =>
        k.key === key &&
        o.universalTime >= k.at &&
        o.universalTime < k.at + (o.bodyId === SUN.id ? 100000 : 600) &&
        (!k.found || k.found.time > now)
    );
  if (kept) return kept.found;
  const found = moonEncounter(o, among);
  known = [{key, at: o.universalTime, found}, ...known.filter(k => k.key !== key)].slice(0, 4);
  return found;
}
