// The next meeting of an orbit about the planet with the Moon, as the map shows it: when the craft enters the
// Moon's sphere of influence, how near it passes and when, and the path up to there. Both arcs are the conics
// the flight itself coasts on; no thrust is counted. Pure: no DOM, no flight state.
import type * as T from 'three';
import {bodyOrbitState, bodyState, MOON, type OrbitState} from './celestial.js';
import {coastDrift} from './coast-orbit.js';
import {apsisPlan, surfaceImpactTime} from './orbit-plan.js';

/** A point of the path: in space, and from the Moon at the same moment. */
export interface EncounterPoint {
  time: number;
  position: T.Vector3;
  moon: T.Vector3;
}
export interface MoonEncounter {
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
/** Orbits that stay lower than this never come into question (m from the planet's centre). */
const REACH = MOON.orbitRadius - 2.2 * MOON.sphereOfInfluence;
/** The longest flight searched (s): a week. */
const LONGEST = 604800;
const STEPS = 480;
/** The meeting within one turn from the orbit's own time; null for an orbit that stays far below the Moon. */
export function moonEncounter(o: OrbitState): MoonEncounter | null {
  if (o.bodyId !== 'planet' || o.normal.lengthSq() < 0.5) return null;
  if (o.energy < 0 && o.body.radius + o.apoapsis < REACH) return null;
  const start = o.universalTime,
    horizon = Math.min(o.energy < 0 ? o.period : LONGEST, LONGEST, surfaceImpactTime(o)),
    from = o.r.clone().add(o.center),
    velocity = o.relativeVelocity.clone().add(o.bodyVelocity),
    at = (time: number): EncounterPoint & {velocity: T.Vector3} => ({
      time,
      ...coastDrift(from, velocity, start, time - start),
      moon: bodyState(MOON, time).position
    }),
    gap = (p: EncounterPoint) => p.position.distanceTo(p.moon);
  if (!(horizon > 0)) return null;
  const path: EncounterPoint[] = [];
  let near = at(start),
    before = near,
    index = 0;
  for (let i = 0; i <= STEPS; i++) {
    const p = at(start + (horizon * i) / STEPS);
    if (gap(p) < MOON.sphereOfInfluence) {
      // The edge lies between the last two.
      let low = before.time,
        high = p.time;
      for (let k = 0; k < 40 && high - low > 1e-3; k++) {
        const middle = (low + high) / 2;
        if (gap(at(middle)) < MOON.sphereOfInfluence) high = middle;
        else low = middle;
      }
      const entry = at(high),
        inside = bodyOrbitState(entry.position, entry.velocity, high, MOON),
        wait = apsisPlan(inside).periapsis?.time ?? 0,
        closest = high + wait,
        through = (time: number): EncounterPoint => ({
          time,
          position: coastDrift(entry.position, entry.velocity, high, time - high).position,
          moon: bodyState(MOON, time).position
        });
      path.push(entry);
      const nearest = through(closest),
        // It leaves as long after the nearest point as it came before it; the ground ends it there.
        until = inside.periapsis < 0 ? closest : closest + wait;
      for (let k = 1; k <= 120; k++) {
        const point = through(high + ((until - high) * k) / 120);
        if (gap(point) < MOON.radius) break;
        path.push(point);
      }
      return {
        enter: high,
        time: closest,
        altitude: inside.periapsis,
        position: nearest.position,
        moon: nearest.moon,
        horizon,
        atEnd: false,
        path
      };
    }
    path.push(p);
    if (gap(p) < gap(near)) {
      near = p;
      index = i;
    }
    before = p;
  }
  let low = start + (horizon * Math.max(0, index - 1)) / STEPS,
    high = start + (horizon * Math.min(STEPS, index + 1)) / STEPS;
  for (let k = 0; k < 40; k++) {
    const a = low + (high - low) / 3,
      b = high - (high - low) / 3;
    if (gap(at(a)) < gap(at(b))) high = b;
    else low = a;
  }
  near = at((low + high) / 2);
  return {
    enter: null,
    time: near.time,
    altitude: gap(near) - MOON.radius,
    position: near.position,
    moon: near.moon,
    horizon,
    atEnd: index === STEPS,
    path
  };
}
/** The last answers: the same orbit is asked about by every readout, several times a second. */
let known: {key: string; at: number; found: MoonEncounter | null}[] = [];
/**
 * The same, remembered while the orbit stays what it is. `now`: a coasting craft keeps the answer it had until
 * the meeting is past.
 */
export function followEncounter(o: OrbitState, now = o.universalTime): MoonEncounter | null {
  if (o.bodyId !== 'planet' || (o.energy < 0 && o.body.radius + o.apoapsis < REACH)) return null;
  const key = [o.evec, o.normal]
      .flatMap(v => v.toArray())
      .concat(o.p / 1e6)
      .map(n => n.toFixed(5))
      .join(),
    kept = known.find(
      k =>
        k.key === key &&
        o.universalTime >= k.at &&
        o.universalTime < k.at + 600 &&
        (!k.found || k.found.time > now)
    );
  if (kept) return kept.found;
  const found = moonEncounter(o);
  known = [{key, at: o.universalTime, found}, ...known.filter(k => k.key !== key)].slice(0, 4);
  return found;
}
