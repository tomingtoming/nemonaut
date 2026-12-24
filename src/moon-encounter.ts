// The next meeting of an orbit about a body with one of its moons, as the map shows it: when the craft enters its
// sphere of influence, how near it passes and when, and the path up to there. Both arcs are the conics
// the flight itself coasts on; no thrust is counted. Pure: no DOM, no flight state.
import type * as T from 'three';
import {moonsOf, orbitShape, reachOf, type Satellite} from './bodies.js';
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
  body: Satellite;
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
/** The longest flight searched (s): a week. */
const LONGEST = 604800;
const STEPS = 480;
/** The moons an orbit comes near to: one that stays lower than a moon never comes into question. */
function inReach(o: OrbitState): Satellite[] {
  return moonsOf(o.body).filter(moon => !(o.energy < 0 && o.body.radius + o.apoapsis < reachOf(moon)));
}
/** The nearest point to one moon so far. */
interface Near {
  moon: Satellite;
  gap: number;
  index: number;
}
/**
 * The meeting within one turn from the orbit's own time: the first moon whose sphere of influence it enters; or
 * else the one it goes out to (on its way it may well run nearer to an inner one), and of a path that does not
 * come back the one it passes nearest to. Null for an orbit that stays far below every moon.
 */
export function moonEncounter(o: OrbitState, among: readonly Satellite[] = inReach(o)): MoonEncounter | null {
  if (!among.length || o.normal.lengthSq() < 0.5) return null;
  const start = o.universalTime,
    horizon = Math.min(o.energy < 0 ? o.period : LONGEST, LONGEST, surfaceImpactTime(o)),
    from = o.r.clone().add(o.center),
    velocity = o.relativeVelocity.clone().add(o.bodyVelocity),
    at = (time: number) => ({time, ...coastDrift(from, velocity, start, time - start)}),
    gap = (p: {time: number; position: T.Vector3}, moon: Satellite) =>
      p.position.distanceTo(bodyState(moon, p.time).position),
    seen = (p: {time: number; position: T.Vector3}, moon: Satellite): EncounterPoint => ({
      time: p.time,
      position: p.position,
      moon: bodyState(moon, p.time).position
    });
  if (!(horizon > 0)) return null;
  const path: ReturnType<typeof at>[] = [],
    near: Near[] = among.map(moon => ({moon, gap: Infinity, index: 0}));
  let before = at(start);
  for (let i = 0; i <= STEPS; i++) {
    const p = at(start + (horizon * i) / STEPS),
      out = p.position.distanceTo(o.center);
    let met: {moon: Satellite; low: number; high: number} | null = null;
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
    if (met) {
      const {moon, high} = met,
        entry = at(high),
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
    }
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
        o.universalTime < k.at + 600 &&
        (!k.found || k.found.time > now)
    );
  if (kept) return kept.found;
  const found = moonEncounter(o, among);
  known = [{key, at: o.universalTime, found}, ...known.filter(k => k.key !== key)].slice(0, 4);
  return found;
}
