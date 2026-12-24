// The way from one planet to another, as MechJeb's transfer planners find it: a table of departures and flight
// times, each an arc about the Sun (Lambert's), gives the window; the burn out of the orbit the craft is on then
// has to leave the planet with the speed and the direction that arc begins with. And from a path about the Sun:
// the burn that brings it to a planet, be it a small correction on the way or a whole new way home.
//
// What the table takes for points are spheres of 84,000 and 52,000 km, and a craft leaves one a day or two after
// its burn, off to a side. So every burn found is flown out along its conics and aimed again until it arrives
// (aimed): the numbers a plan carries are those of the path the map draws. Pure: no DOM, no flight state.
import * as T from 'three';
import {PRIMARY, SUN, orbitShape, satelliteById, type OrbitingBody} from './bodies.js';
import {bodyOrbitState, bodyState, type OrbitState} from './celestial.js';
import {coastDrift} from './coast-orbit.js';
import {lambertArc} from './lambert.js';
import {lunarEscape} from './lunar-return.js';
import {moonEncounter} from './moon-encounter.js';

/** Where a transfer aims: metres over the ground at the nearest point. */
const aimOver = (goal: OrbitingBody): number => satelliteById(goal.id)?.guide.mend.aim ?? HOME_AIM;
/** Home is aimed at like this from far away; the way into the air is put right near it (moon-mission.ts homeStep). */
const HOME_AIM = 40000;
/** A state seen from the Sun. */
interface SunState {
  r: T.Vector3;
  v: T.Vector3;
}
const fromSun = (body: OrbitingBody, time: number): SunState => {
  const sun = bodyState(SUN, time),
    at = bodyState(body, time);
  return {r: at.position.sub(sun.position), v: at.velocity.sub(sun.velocity)};
};
/** The arc about the Sun between two places, forwards round it; null where there is none. */
function arc(
  from: SunState,
  to: T.Vector3,
  flight: number
): {departure: T.Vector3; arrival: T.Vector3} | null {
  try {
    return lambertArc(from.r, to, flight, SUN.mu, from.r.clone().cross(from.v));
  } catch {
    return null;
  }
}
/** The burn (m/s) between a circle of radius r and a path that keeps `speed` far away. */
const circleCost = (mu: number, r: number, speed: number): number =>
  Math.sqrt(speed * speed + (2 * mu) / r) - Math.sqrt(mu / r);
/** What stopping at a planet costs: into a low circle, or nothing much at home, where a capsule brakes in the air. */
const arrivalCost = (goal: OrbitingBody, speed: number): number =>
  goal.id === PRIMARY.id
    ? 0.15 * Math.max(0, speed - 900)
    : circleCost(goal.mu, goal.radius + aimOver(goal), speed);

/** A place in the table: when to leave, when one arrives, and what that takes from a low circle to a low circle. */
export interface TransferWindow {
  departure: number;
  arrival: number;
  /** The speed (m/s) kept beyond the planet that is left, and at the arrival. */
  leaving: T.Vector3;
  arriving: number;
  /** The burn out of a circle of the asked radius, and the whole with the arrival. */
  burn: number;
  cost: number;
}
const STEP = 5 * 21600;
/** Flight times worth a look (s): about that of half an ellipse between the two orbits. */
function flights(from: OrbitingBody, to: OrbitingBody): number[] {
  const half = Math.PI * Math.sqrt(((from.orbitRadius + to.orbitRadius) / 2) ** 3 / SUN.mu);
  return Array.from({length: 25}, (_, i) => half * (0.55 + 0.045 * i));
}
function cell(
  from: OrbitingBody,
  to: OrbitingBody,
  radius: number,
  normal: T.Vector3 | null,
  departure: number,
  flight: number
): TransferWindow | null {
  const a = fromSun(from, departure),
    b = fromSun(to, departure + flight),
    way = arc(a, b.r, flight);
  if (!way) return null;
  const leaving = way.departure.sub(a.v),
    arriving = way.arrival.sub(b.v).length(),
    // What points out of the plane of the craft's orbit is made by a turn, now or on the way.
    aside = normal ? Math.abs(leaving.dot(normal)) : 0,
    flat = Math.sqrt(Math.max(0, leaving.lengthSq() - aside * aside)),
    burn = circleCost(from.mu, radius, flat) + aside;
  return {
    departure,
    arrival: departure + flight,
    leaving,
    arriving,
    burn,
    cost: burn + arrivalCost(to, arriving)
  };
}
/** The best flight time of one departure. */
function best(
  from: OrbitingBody,
  to: OrbitingBody,
  radius: number,
  normal: T.Vector3 | null,
  departure: number
): TransferWindow | null {
  return flights(from, to)
    .map(flight => cell(from, to, radius, normal, departure, flight))
    .reduce((a, b) => (!a || (b && b.cost < a.cost) ? b : a), null);
}
/** Seconds after which the two planets stand to each other as before. */
export const windowsApart = (a: OrbitingBody, b: OrbitingBody): number =>
  (2 * Math.PI) / Math.abs(orbitShape(a).rate - orbitShape(b).rate);
/**
 * The next departure worth waiting for, from `time` on: the first low point of the cost that is not much above the
 * lowest there is until the planets stand the same again. `normal`: of the orbit it is left from.
 */
export function nextWindow(
  from: OrbitingBody,
  to: OrbitingBody,
  time: number,
  radius: number,
  normal: T.Vector3 | null = null
): TransferWindow | null {
  const row = Array.from({length: Math.ceil((windowsApart(from, to) * 1.05) / STEP)}, (_, i) =>
      best(from, to, radius, normal, time + i * STEP)
    ),
    cost = (i: number) => row[i]?.cost ?? Infinity,
    least = Math.min(...row.map((_, i) => cost(i)));
  if (!Number.isFinite(least)) return null;
  const at = row.findIndex(
    (_, i) => cost(i) <= least * 1.1 && cost(i) <= cost(i - 1) && cost(i) <= cost(i + 1)
  );
  let found = row[Math.max(0, at)];
  // Closer in: day by day, hour by hour.
  for (let days = STEP / 2, long = STEP; found && days > 1800; days /= 2, long /= 2)
    for (const [d, f] of [
      [-1, 0],
      [1, 0],
      [0, -1],
      [0, 1],
      [-1, 1],
      [1, -1]
    ]) {
      const next = cell(
        from,
        to,
        radius,
        normal,
        Math.max(time, found.departure + d * days),
        found.arrival - found.departure + f * long
      );
      if (next && next.cost < found.cost) found = next;
    }
  return found;
}

/** A burn that sets out for a planet, and the path it leads to. */
export interface TransferBurn {
  time: number;
  /** Where the craft is then and how fast, in the frame of the game, before the burn. */
  position: T.Vector3;
  velocity: T.Vector3;
  impulse: T.Vector3;
  deltaV: number;
  goal: OrbitingBody;
  /** When it passes the goal, how high over its ground, and how fast it comes in (m/s, far from it). */
  arrival: number;
  altitude: number;
  arriving: number;
}
/** The place beside a planet at which to aim, its pull left out, so that it is passed at `height` eastwards. */
function aimPoint(goal: OrbitingBody, coming: T.Vector3, height: number, scale: number): T.Vector3 {
  const speed = coming.length(),
    low = goal.radius + height,
    beside = low * Math.sqrt(1 + (2 * goal.mu) / (low * speed * speed)) * scale;
  return new T.Vector3()
    .crossVectors(coming, new T.Vector3(1, 0, 0))
    .normalize()
    .multiplyScalar(beside);
}
const TRIES = 8;
/**
 * The speed about the Sun that leads from a state about it to the pass of a planet at `arrival`; null when no arc
 * does. (The planet's own pull is in it by the place aimed at.)
 */
function towards(
  at: SunState,
  time: number,
  goal: OrbitingBody,
  arrival: number,
  scale = 1
): {velocity: T.Vector3; coming: T.Vector3} | null {
  const there = fromSun(goal, arrival),
    straight = arc(at, there.r, arrival - time);
  if (!straight) return null;
  const coming = straight.arrival.sub(there.v),
    beside = arc(at, there.r.clone().add(aimPoint(goal, coming, aimOver(goal), scale)), arrival - time);
  return beside && {velocity: beside.departure, coming};
}
/** The pass of the goal a path about the Sun comes to; null when it does not enter its sphere. */
function passOf(o: OrbitState, goal: OrbitingBody): {time: number; altitude: number} | null {
  const met = moonEncounter(o, [goal]);
  return met?.enter != null ? met : null;
}
/** A path about the Sun made to pass the goal, from the state it has at `time`: the change of speed and the pass. */
function aimed(
  position: T.Vector3,
  velocity: T.Vector3,
  time: number,
  goal: OrbitingBody,
  arrival: number
): {impulse: T.Vector3; coming: number; time: number; altitude: number} | null {
  const sun = bodyState(SUN, time),
    at = {r: position.clone().sub(sun.position), v: velocity.clone().sub(sun.velocity)};
  let scale = 1,
    kept: {impulse: T.Vector3; coming: number; time: number; altitude: number} | null = null;
  for (let i = 0; i < 4; i++) {
    const way = towards(at, time, goal, arrival, scale);
    if (!way) return kept;
    const impulse = way.velocity.sub(at.v),
      pass = passOf(bodyOrbitState(position, velocity.clone().add(impulse), time, SUN), goal);
    if (!pass) return kept;
    const wanted = aimOver(goal);
    if (!kept || Math.abs(pass.altitude - wanted) < Math.abs(kept.altitude - wanted))
      kept = {impulse, coming: way.coming.length(), time: pass.time, altitude: pass.altitude};
    if (Math.abs(pass.altitude - wanted) < 1000) break;
    scale *= Math.max(0.3, (goal.radius + wanted) / Math.max(goal.radius * 0.1, goal.radius + pass.altitude));
  }
  return kept;
}
/** The least burn (m/s) worth a plan. */
const LEAST = 0.7;
/** Shares of the way at which a burn is looked for. */
const MOMENTS = [0, 0.03, 0.08, 0.15, 0.25, 0.4, 0.55, 0.7, 0.85];
/**
 * The cheapest burn that brings a path about the Sun to a planet: on the way there already a small one, that keeps
 * the arrival it has or shifts it; else one within the next turn. `lead`: seconds before the first moment.
 */
export function searchFromSun(o: OrbitState, goal: OrbitingBody, lead: number): TransferBurn | null {
  if (o.bodyId !== SUN.id) return null;
  const now = o.universalTime,
    from = o.r.clone().add(o.center),
    speed = o.relativeVelocity.clone().add(o.bodyVelocity),
    near = moonEncounter(o, [goal]),
    turn = Math.min(o.period, orbitShape(goal).period),
    onWay = near && near.altitude < 6 * goal.sphereOfInfluence && near.time - now > 2 * lead,
    // Burns and arrivals to try: about the pass there is, or all over the next turn and the one after.
    burns = onWay
      ? MOMENTS.map(share => now + lead + (near.time - now - lead) * share)
      : Array.from({length: 40}, (_, i) => now + lead + (turn * i) / 40),
    arrivals = (burn: number): number[] =>
      onWay
        ? [-0.06, -0.03, -0.01, 0, 0.01, 0.03, 0.06].map(s => near.time + s * (near.time - now))
        : Array.from({length: 30}, (_, i) => burn + turn * (0.12 + 0.03 * i));
  // The best so far.
  const kept: {time: number; arrival: number; cost: number}[] = [],
    look = (time: number, arrival: number) => {
      if (time < now + lead || arrival - time < 20 * 21600 * (onWay ? 0.02 : 1)) return;
      const at = coastDrift(from, speed, now, time - now),
        sun = bodyState(SUN, time),
        state = {r: at.position.sub(sun.position), v: at.velocity.sub(sun.velocity)},
        there = fromSun(goal, arrival),
        way = arc(state, there.r, arrival - time);
      if (!way) return;
      const dv = way.departure.sub(state.v).length(),
        // Less than half a metre a second cannot be planned: later on the way the same change takes more.
        cost = dv + (dv < LEAST ? 1000 - dv : 0) + arrivalCost(goal, way.arrival.sub(there.v).length());
      if (!kept.length || cost < kept[0].cost) kept[0] = {time, arrival, cost};
    };
  for (const time of burns) for (const arrival of arrivals(time)) look(time, arrival);
  for (let step = onWay ? (near.time - now) * 0.02 : turn * 0.015, i = 0; i < 9; i++, step /= 2) {
    if (!kept.length) return null;
    const [{time, arrival}] = kept;
    for (const [d, a] of [
      [-1, 0],
      [1, 0],
      [0, -1],
      [0, 1],
      [1, 1],
      [-1, -1]
    ])
      look(time + d * step, arrival + a * step);
  }
  if (!kept.length) return null;
  const [{time, arrival}] = kept,
    at = coastDrift(from, speed, now, time - now),
    hit = aimed(at.position, at.velocity, time, goal, arrival);
  return (
    hit && {
      time,
      position: at.position,
      velocity: at.velocity,
      impulse: hit.impulse,
      deltaV: hit.impulse.length(),
      goal,
      arrival: hit.time,
      altitude: hit.altitude,
      arriving: hit.coming
    }
  );
}

/**
 * The speed at a place beside a planet with which a craft leaves it for good with the speed `away`; `r` from its
 * centre. (Battin: the one conic through the place with that asymptote, the short way round.)
 */
export function escapeSpeed(r: T.Vector3, away: T.Vector3, mu: number): T.Vector3 {
  const radius = r.length(),
    speed = away.length(),
    out = r.clone().divideScalar(radius),
    along = away.clone().divideScalar(speed),
    d = Math.sqrt(mu / (radius * (1 + Math.max(-0.999999, out.dot(along)))) + (speed * speed) / 4);
  return along.multiplyScalar(d + speed / 2).addScaledVector(out, d - speed / 2);
}
/** The lowest point (m from the centre) of the conic with this place and speed. */
function lowest(r: T.Vector3, v: T.Vector3, mu: number): number {
  const h2 = r.clone().cross(v).lengthSq(),
    e = Math.sqrt(Math.max(0, 1 + (h2 * (v.lengthSq() - (2 * mu) / r.length())) / (mu * mu)));
  return h2 / mu / (1 + e);
}
/** The cheapest place on the orbit within a turn from `time` to leave with the speed `away`. */
function bestPlace(
  o: OrbitState,
  from: OrbitingBody,
  time: number,
  away: T.Vector3
): {time: number; position: T.Vector3; velocity: T.Vector3; impulse: T.Vector3} | null {
  const start = o.r.clone().add(o.center),
    speed = o.relativeVelocity.clone().add(o.bodyVelocity),
    floor = from.radius + Math.max(5000, from.atmosphereTop + 2000),
    look = (at: number) => {
      const p = coastDrift(start, speed, o.universalTime, at - o.universalTime),
        body = bodyState(from, at),
        r = p.position.clone().sub(body.position),
        v = p.velocity.clone().sub(body.velocity),
        after = escapeSpeed(r, away, from.mu),
        impulse = after.clone().sub(v);
      return {
        ...{time: at, position: p.position, velocity: p.velocity, impulse},
        cost: impulse.length() + (lowest(r, after, from.mu) < floor && after.dot(r) < 0 ? 1e5 : 0)
      };
    };
  let found = Array.from({length: 72}, (_, i) => look(time + (o.period * i) / 72)).reduce((a, b) =>
    b.cost < a.cost ? b : a
  );
  for (let step = o.period / 144; step > 0.05; step /= 2)
    for (const at of [found.time - step, found.time + step])
      if (at >= time) {
        const next = look(at);
        if (next.cost < found.cost) found = next;
      }
  return found.cost < 1e5 ? found : null;
}
/** How a burn is really flown: the path (place and speed at a time) it leads to; the burn in one instant when left out. */
export type FlyBurn = (burn: {
  time: number;
  position: T.Vector3;
  velocity: T.Vector3;
  impulse: T.Vector3;
}) => {time: number; position: T.Vector3; velocity: T.Vector3} | null;
const atOnce: FlyBurn = ({time, position, velocity, impulse}) => ({
  time,
  position,
  velocity: velocity.clone().add(impulse)
});
/**
 * The burn out of the closed orbit `o` that begins the way of a window. (The windows are chosen so that the way
 * begins near the plane of the orbit: what is left aside goes into the one burn.)
 */
export function ejection(
  o: OrbitState,
  from: OrbitingBody,
  to: OrbitingBody,
  window: TransferWindow,
  lead: number,
  fly: FlyBurn = atOnce
): TransferBurn | null {
  const first = Math.max(o.universalTime + lead, window.departure - o.period / 2),
    // What the burn is told to leave with, so that the way beyond the planet is the one wanted.
    away = window.leaving.clone(),
    aim = aimOver(to);
  let arrival = window.arrival,
    kept: TransferBurn | null = null,
    place = bestPlace(o, from, first, away);
  for (let i = 0; i < TRIES && place; i++) {
    const flown = fly(place),
      out = flown && lunarEscape(flown.position, flown.velocity, flown.time);
    if (!out || out.orbit.bodyId !== SUN.id) return kept;
    const sun = bodyState(SUN, out.time),
      state = {r: out.position.clone().sub(sun.position), v: out.velocity.clone().sub(sun.velocity)};
    // The day of the arrival gives way a little: half round the Sun it may turn the plane of the whole way.
    const wanted = (at: number): number => {
      const next = arc(state, fromSun(to, at).r, at - out.time);
      return next ? next.departure.sub(state.v).length() : Infinity;
    };
    for (let step = (arrival - out.time) * 0.04; step > 600; step /= 2)
      for (const at of [arrival - step, arrival + step])
        if (wanted(at) < wanted(arrival) - 0.01) arrival = at;
    const way = towards(state, out.time, to, arrival);
    if (!way) return kept;
    const pass = passOf(out.orbit, to),
      deltaV = place.impulse.length();
    if (!kept || (pass && Math.abs(pass.altitude - aim) < Math.abs(kept.altitude - aim)))
      kept = {
        ...place,
        ...{deltaV, goal: to, arriving: way.coming.length()},
        arrival: pass?.time ?? arrival,
        altitude: pass?.altitude ?? Infinity
      };
    const off = way.velocity.clone().sub(state.v);
    if (off.length() < 0.02) break;
    away.add(off);
    place = bestPlace(o, from, i < 2 ? first : Math.max(first, place.time - 60), away);
  }
  return kept;
}
/** The home planet or a world of its kind: what a transfer can go from and to. */
export const isPlanet = (body: {readonly parent: string | null}): boolean => body.parent === SUN.id;
