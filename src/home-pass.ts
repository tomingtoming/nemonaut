// The cheapest burn that brings a craft home from a path that is no closed orbit about the Moon: one that only
// passes it, or one about the planet that comes down from out there but over the air. Found on the same two-body
// arcs the flight coasts on (out of the Moon's sphere of influence, then about the planet), each in closed form,
// so that a search over the moments and directions of the burn takes some milliseconds. lunar-return.ts does the
// same for an orbit about the Moon, along its velocity only. Pure: no DOM, no flight state.
import * as T from 'three';
import {SATELLITES, satelliteById, type Satellite, homeMoonById} from './bodies.js';
import {PRIMARY, bodyOrbitState, bodyState, type OrbitState} from './celestial.js';
import {coastDrift} from './coast-orbit.js';
import {apsisPlan} from './orbit-plan.js';

/** A burn in one instant and the way home it leads to. */
export interface HomeBurn {
  time: number;
  /** Where and how fast the craft is then, before the burn. */
  position: T.Vector3;
  velocity: T.Vector3;
  impulse: T.Vector3;
  deltaV: number;
  /** Its lowest point over the planet (m), as the arcs give it. */
  periapsis: number;
}
export interface HomeSearch {
  /** The height over the planet to come home at (m). */
  aim: number;
  /** Seconds from now to the first moment a burn can be made. */
  lead: number;
  /** Seconds before the edge of the sphere of influence, or before the lowest point, at which it is too late. */
  spare?: number;
}
/** The burn keeps this far (m) from the Moon's ground. */
const CLEAR = 10000;
/** The way home goes no farther out than this many times the moon's distance: farther out it would take so long that the moon has come round again. */
const FARTHEST = 1.9;
/** The moon a path belongs to: the one it is at, or the one from whose distance it comes down. */
export function moonOfPath(o: OrbitState): Satellite {
  const at = homeMoonById(o.bodyId);
  if (at) return at;
  const out = o.energy < 0 ? o.body.radius + o.apoapsis : o.radius;
  return (
    SATELLITES.find(s => out < FARTHEST * s.orbitRadius - s.sphereOfInfluence) ??
    SATELLITES[SATELLITES.length - 1]
  );
}
/** Seconds a path that leaves the planet for good is looked along: the longer it waits, the more it takes. */
const OUTWARD = 21600;
/** Moments that are looked at before the best one is refined. */
const MOMENTS = 20;
/** Sideways starts of the search, in the parent's frame, and how hard (m/s). */
const PUSHES = [
    [0, 1, 0],
    [0, -1, 0],
    [0, 0, 1],
    [0, 0, -1],
    [1, 0, 0],
    [-1, 0, 0]
  ] as const,
  PUSH = 150;
/** Where a burn leads. */
interface Outcome {
  /** From the planet, on the way home: how far away, and the speed across the line to it in two directions. */
  distance: number;
  across: number;
  aside: number;
  energy: number;
  /** The lowest radius over the Moon that is still to come. */
  moon: number;
}
/** What may have to be met exactly beside the height over the planet. */
type Limit = 'energy' | 'moon';
const targetEnergy = (moon: Satellite): number =>
  -PRIMARY.mu / (FARTHEST * moon.orbitRadius + PRIMARY.radius);

/** The seconds between two true anomalies of a conic, the second later on an open one. */
function conicTime(mu: number, p: number, e: number, from: number, to: number): number {
  if (e > 1) {
    const mean = (nu: number) => {
      const h = 2 * Math.atanh(Math.sqrt((e - 1) / (e + 1)) * Math.tan(nu / 2));
      return e * Math.sinh(h) - h;
    };
    return (mean(to) - mean(from)) * Math.sqrt((p / (e * e - 1)) ** 3 / mu);
  }
  const mean = (nu: number) => {
      const E = 2 * Math.atan2(Math.sqrt(1 - e) * Math.sin(nu / 2), Math.sqrt(1 + e) * Math.cos(nu / 2));
      return E - e * Math.sin(E);
    },
    turn = 2 * Math.PI,
    left = (mean(to) - mean(from)) % turn;
  return (left < 0 ? left + turn : left) * Math.sqrt((p / (1 - e * e)) ** 3 / mu);
}
/** Out of the Moon's sphere from `r`, `v` (from the Moon) at `time`: the state from the planet at its edge. */
function leaveMoon(
  body: Satellite,
  r: T.Vector3,
  v: T.Vector3,
  time: number
): {r: T.Vector3; v: T.Vector3; low: number} | null {
  const {mu, sphereOfInfluence: edge} = body,
    h = r.clone().cross(v),
    p = h.lengthSq() / mu,
    radius = r.length(),
    x = v
      .clone()
      .cross(h)
      .divideScalar(mu)
      .addScaledVector(r, -1 / radius),
    e = x.length(),
    cos = (p / edge - 1) / e;
  // Straight up or down, or not fast enough to leave for good: what only touches the edge is no way home.
  if (p < 1 || e < 1 + 1e-6 || !(Math.abs(cos) < 1)) return null;
  x.divideScalar(e);
  const y = h.normalize().cross(x),
    out = Math.acos(cos),
    now = Math.atan2(r.dot(y), r.dot(x)),
    wait = conicTime(mu, p, e, now, out);
  if (!(wait >= 0) || !Number.isFinite(wait)) return null;
  const moon = bodyState(body, time + wait),
    planet = bodyState(PRIMARY, time + wait),
    speed = Math.sqrt(mu / p);
  return {
    r: x
      .clone()
      .multiplyScalar(edge * cos)
      .addScaledVector(y, edge * Math.sin(out))
      .add(moon.position)
      .sub(planet.position),
    v: x
      .clone()
      .multiplyScalar(-speed * Math.sin(out))
      .addScaledVector(y, speed * (e + cos))
      .add(moon.velocity)
      .sub(planet.velocity),
    low: r.dot(v) < 0 ? p / (1 + e) : radius
  };
}
/** One moment of the path: the state from the body it is about. */
interface Moment {
  /** The moon it is at, or comes down from; `inside` its sphere of influence. */
  moon: Satellite;
  inside: boolean;
  /** It falls in from round the Sun: the air alone ends that way, whatever its speed. */
  falling?: boolean;
  time: number;
  r: T.Vector3;
  v: T.Vector3;
}
const AXIS = new T.Vector3(1, 0, 0);
function outcome(at: Moment, dv: T.Vector3): Outcome | null {
  const v = at.v.clone().add(dv),
    out = at.inside ? leaveMoon(at.moon, at.r, v, at.time) : {r: at.r, v, low: Infinity};
  if (!out) return null;
  const distance = out.r.length(),
    up = out.r.clone().divideScalar(distance),
    side = AXIS.clone().cross(up);
  if (side.lengthSq() < 1e-6) return null;
  side.normalize();
  return {
    distance,
    across: out.v.dot(side),
    aside: out.v.dot(up.cross(side)),
    energy: out.v.lengthSq() / 2 - PRIMARY.mu / distance,
    moon: out.low
  };
}
/** The speed across the line to the planet that has its lowest point at `radius`. */
const crossSpeed = (o: Outcome, radius: number): number =>
  (radius / o.distance) * Math.sqrt(Math.max(0, 2 * (o.energy + PRIMARY.mu / radius)));
/** The lowest radius over the planet. */
function homeRadius({distance, across, aside, energy}: Outcome): number {
  const h2 = (across * across + aside * aside) * distance * distance;
  return h2 / PRIMARY.mu / (1 + Math.sqrt(Math.max(0, 1 + (2 * energy * h2) / PRIMARY.mu ** 2)));
}
/**
 * The smallest burn at this moment whose way home passes the planet at `radius` (and meets `limit` exactly),
 * by Newton's method from `start`; null where that does not settle. The speed across the line to the planet
 * has a length to be met, its direction is free: the linear problem is solved for the cheapest one.
 */
function smallest(at: Moment, radius: number, limit: Limit | null, start: T.Vector3): T.Vector3 | null {
  const dv = start.clone(),
    h = 0.02,
    energy = targetEnergy(at.moon),
    third = (o: Outcome) =>
      limit === 'energy' ? (o.energy - energy) / 500 : (o.moon - at.moon.radius - CLEAR) / 500;
  let reach = 250,
    met: T.Vector3 | null = null;
  for (let i = 0; i < 16; i++) {
    const here = outcome(at, dv);
    if (!here) return null;
    const a = new T.Vector3(),
      b = new T.Vector3(),
      c = new T.Vector3();
    for (const axis of ['x', 'y', 'z'] as const) {
      const next = dv.clone();
      next[axis] += h;
      const there = outcome(at, next);
      if (!there) return null;
      a[axis] = (there.across - here.across) / h;
      b[axis] = (there.aside - here.aside) / h;
      if (limit) c[axis] = (third(there) - third(here)) / h;
    }
    // An orthogonal frame of the directions that change them.
    const sizeA = a.length();
    if (sizeA < 1e-9) return null;
    const e1 = a.clone().divideScalar(sizeA),
      b1 = b.dot(e1),
      e2 = b.clone().addScaledVector(e1, -b1),
      b2 = e2.length();
    if (b2 < 1e-9) return null;
    e2.divideScalar(b2);
    const c1 = c.dot(e1),
      c2 = c.dot(e2),
      e3 = c.clone().addScaledVector(e1, -c1).addScaledVector(e2, -c2),
      c3 = e3.length();
    if (limit && c3 < 1e-9) return null;
    if (limit) e3.divideScalar(c3);
    const speed = crossSpeed(here, radius),
      left = [a.dot(dv) - here.across, b.dot(dv) - here.aside, limit ? c.dot(dv) - third(here) : 0] as const,
      along = (angle: number): [number, number, number] => {
        const x = (left[0] + speed * Math.cos(angle)) / sizeA,
          y = (left[1] + speed * Math.sin(angle) - b1 * x) / b2;
        return [x, y, limit ? (left[2] - c1 * x - c2 * y) / c3 : 0];
      },
      cost = (angle: number) => Math.hypot(...along(angle));
    let angle = 0;
    for (let k = 1; k < 24; k++) if (cost((k * Math.PI) / 12) < cost(angle)) angle = (k * Math.PI) / 12;
    for (let width = Math.PI / 12; width > 1e-4; width /= 2)
      for (const next of [angle - width, angle + width]) if (cost(next) < cost(angle)) angle = next;
    const [x, y, z] = along(angle),
      step = e1.multiplyScalar(x).addScaledVector(e2, y).addScaledVector(e3, z).sub(dv),
      length = step.length();
    // One that meets the goal is a way home; what is still to be won is its last few centimetres a second.
    if (Math.abs(homeRadius(here) - radius) < 50 && (!limit || Math.abs(third(here)) < 0.05)) {
      if (!met || dv.length() < met.length()) met = dv.clone();
      if (length < 0.02) return met;
    }
    if (length > reach) step.multiplyScalar(reach / length);
    // What swings about its goal is given shorter steps.
    reach *= 0.85;
    dv.add(step);
    if (dv.length() > 3000) return met;
  }
  return met;
}
/** The cheapest burn at one moment that comes home, clear of the Moon and not out to the stars. */
function burnAt(at: Moment, aim: number, starts: readonly T.Vector3[]): T.Vector3 | null {
  const radius = PRIMARY.radius + aim,
    broken = (dv: T.Vector3): Limit[] => {
      const o = outcome(at, dv);
      return [
        ...(!o || (!at.falling && o.energy > targetEnergy(at.moon) + 1000) ? (['energy'] as const) : []),
        ...(at.inside && (!o || o.moon < at.moon.radius + CLEAR - 100) ? (['moon'] as const) : [])
      ];
    };
  let best: T.Vector3 | null = null;
  for (const start of starts) {
    let dv = smallest(at, radius, null, start);
    if (dv && best && dv.length() >= best.length()) continue;
    const off = dv ? broken(dv) : (['energy', 'moon'] as const);
    if (off.length) {
      const from = dv ?? start;
      dv = null;
      for (const limit of off) {
        if (!at.inside && limit === 'moon') continue;
        const next = smallest(at, radius, limit, from);
        if (next && !broken(next).length && (!dv || next.length() < dv.length())) dv = next;
      }
    }
    if (dv && (!best || dv.length() < best.length())) best = dv;
  }
  return best;
}
/** Seconds until a path leaves the Moon's sphere; null when it does not. */
export function secondsInside(o: OrbitState): number | null {
  const moon = satelliteById(o.bodyId);
  if (!moon) return null;
  const {p, eccentricity: e} = o,
    cos = (p / moon.sphereOfInfluence - 1) / e;
  if (!(Math.abs(cos) < 1) || p < 1 || Math.abs(e - 1) < 1e-9) return null;
  const x = o.evec.clone().normalize(),
    y = o.normal.clone().cross(x);
  return conicTime(moon.mu, p, e, Math.atan2(o.r.dot(y), o.r.dot(x)), Math.acos(cos));
}
/** The moments between which a burn home can be made on this path, in seconds from now; null when there is none left. */
export function homeWindow(
  o: OrbitState,
  {lead, spare = 60}: Omit<HomeSearch, 'aim'>
): [number, number] | null {
  let end: number | null | undefined;
  if (satelliteById(o.bodyId)) {
    end = secondsInside(o);
    // The ground comes first.
    if (o.periapsis < 0 && o.vertical < 0) end = apsisPlan(o).periapsis?.time ?? null;
  } else end = apsisPlan(o).periapsis?.time ?? (o.vertical > 0 ? OUTWARD : null);
  if (end == null || !(end - spare > lead)) return null;
  return [lead, end - spare];
}
/** The cheapest burn home from the path `o`, now or later on it; null when there is none. */
export function searchHome(o: OrbitState, search: HomeSearch): HomeBurn | null {
  const span = homeWindow(o, search);
  if (!span) return null;
  const moon = moonOfPath(o),
    inside = moon.id === o.bodyId,
    falling = !inside && o.energy >= 0 && o.vertical < 0,
    now = o.universalTime,
    from = o.r.clone().add(o.center),
    velocity = o.relativeVelocity.clone().add(o.bodyVelocity),
    moment = (wait: number): Moment | null => {
      try {
        const at = coastDrift(from, velocity, now, wait),
          body = bodyState(o.body, now + wait);
        return {
          moon,
          inside,
          falling,
          time: now + wait,
          r: at.position.sub(body.position),
          v: at.velocity.sub(body.velocity)
        };
      } catch {
        return null;
      }
    },
    [first, last] = span,
    low = inside && o.vertical < 0 ? (apsisPlan(o).periapsis?.time ?? null) : null;
  // Evenly over the way, and closer about the point nearest to the Moon, where little time changes much.
  const waits = Array.from({length: MOMENTS}, (_, i) => first + ((last - first) * i) / (MOMENTS - 1));
  if (low !== null) {
    const swing = Math.sqrt((moon.radius + Math.max(0, o.periapsis)) ** 3 / moon.mu);
    for (const k of [-3, -1.5, -0.7, 0, 0.7, 1.5, 3]) waits.push(low + k * swing);
  }
  const found = waits
    .filter(w => w >= first && w <= last)
    .sort((a, b) => a - b)
    .map((wait): {wait: number; dv: T.Vector3 | null} => ({wait, dv: null}));
  const zero = new T.Vector3();
  let before: T.Vector3 | null = null;
  const solve = (wait: number, starts: readonly T.Vector3[]) => {
    const at = moment(wait);
    return at && burnAt(at, search.aim, starts);
  };
  // From the first moment also with a push to every side: the way home may lie on another one.
  const wide = PUSHES.map(([x, y, z]) => new T.Vector3(x, y, z).multiplyScalar(PUSH));
  found.forEach((f, i) => {
    f.dv = solve(f.wait, [...(before ? [before] : []), zero, ...(i ? [] : wide)]);
    before = f.dv ?? before;
  });
  // Back again from the end: another way home may have begun later.
  before = null;
  for (const f of [...found].reverse()) {
    if (before && (!f.dv || before.length() < f.dv.length())) {
      const dv = solve(f.wait, [before]);
      if (dv && (!f.dv || dv.length() < f.dv.length())) f.dv = dv;
    }
    before = f.dv ?? before;
  }
  // The sooner of two that cost the same.
  let index = -1;
  found.forEach((f, i) => {
    if (f.dv && (index < 0 || f.dv.length() < (found[index].dv?.length() ?? Infinity) - 0.5)) index = i;
  });
  if (index < 0) return null;
  let best = found[index],
    {wait: low1} = found[Math.max(0, index - 1)],
    {wait: high1} = found[Math.min(found.length - 1, index + 1)];
  for (let i = 0; i < 10 && high1 - low1 > 5; i++) {
    const a = low1 + (high1 - low1) * 0.382,
      b = low1 + (high1 - low1) * 0.618,
      start = best.dv ?? zero,
      [da, db] = [a, b].map(wait => ({wait, dv: solve(wait, [start])})),
      cost = (f: typeof best) => f.dv?.length() ?? Infinity;
    for (const f of [da, db]) if (cost(f) < cost(best) - 0.05) best = f;
    if (cost(da) <= cost(db)) high1 = b;
    else low1 = a;
  }
  const at = moment(best.wait),
    dv = best.dv,
    led = at && dv && outcome(at, dv);
  if (!at || !dv || !led) return null;
  const body = bodyState(o.body, at.time);
  return {
    time: at.time,
    position: at.r.add(body.position),
    velocity: at.v.add(body.velocity),
    impulse: dv,
    deltaV: dv.length(),
    periapsis: homeRadius(led) - PRIMARY.radius
  };
}
/** The burn at the same moment that comes home at `aim` with the least change; null when that does not settle. */
export function homeBurnNear(burn: HomeBurn, aim: number): T.Vector3 | null {
  const o = bodyOrbitState(burn.position, burn.velocity, burn.time),
    moon = moonOfPath(o),
    at = {moon, inside: moon.id === o.bodyId, time: burn.time, r: o.r, v: o.relativeVelocity},
    height = (dv: T.Vector3) => {
      const led = outcome(at, dv);
      return led && homeRadius(led) - PRIMARY.radius;
    },
    dv = burn.impulse.clone(),
    h = 0.005;
  for (let i = 0; i < 12; i++) {
    const here = height(dv);
    if (here === null) return null;
    if (Math.abs(here - aim) < 20) return dv;
    const slope = new T.Vector3();
    for (const axis of ['x', 'y', 'z'] as const) {
      const next = dv.clone();
      next[axis] += h;
      const there = height(next);
      if (there === null) return null;
      slope[axis] = (there - here) / h;
    }
    if (!(slope.lengthSq() > 0)) return null;
    dv.addScaledVector(slope, (aim - here) / slope.lengthSq());
  }
  return null;
}
let known: {key: string; from: number; until: number; found: HomeBurn | null}[] = [];
/**
 * The same, remembered while the path stays what it is and the burn it found is still to come, for what is
 * shown and asked again and again.
 */
export function followHome(o: OrbitState, search: HomeSearch): HomeBurn | null {
  const key = [o.evec, o.normal]
      .flatMap(v => v.toArray())
      .concat(o.p / 1e6, search.aim / 1e6, Math.round(search.lead / 30))
      .map(n => n.toFixed(4))
      .concat(o.bodyId)
      .join(),
    now = o.universalTime,
    kept = known.find(k => k.key === key && now >= k.from && now <= k.until);
  if (kept) return kept.found;
  const found = searchHome(o, search);
  known = [
    {key, from: now, until: found ? Math.max(now + 30, found.time - search.lead) : now + 60, found},
    ...known.filter(k => k.key !== key)
  ].slice(0, 8);
  return found;
}
