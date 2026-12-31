// The way to another planet and back as the planner offers it: what comes next for the flown craft, why it cannot
// be made now, and the plan itself. The searches are those of planet-transfer.ts; the burn into an orbit there,
// the landing and the take-off are the moons' own (moon-mission.ts asks here for what lies round the Sun). No DOM.
import * as T from 'three';
import {AZUKI, PRIMARY, SUN, satelliteById, type OrbitingBody, type Satellite} from './bodies.js';
import {advanceCelestialOrbit, type OrbitState} from './celestial.js';
import {captureBurnEstimate} from './lunar-capture.js';
import {coastDrift} from './coast-orbit.js';
import {maneuverUntouched, type ManeuverNodeRecord} from './maneuver-node.js';
import {passAhead} from './moon-leaving.js';
import type {MoonEncounter} from './moon-encounter.js';
import {terminalBurnThrottle} from './maneuver-thrust-profile.js';
import {plannedOrbit} from './plan-forecast.js';
import {
  ejection,
  nextWindow,
  searchFromSun,
  type FlyBurn,
  type TransferBurn,
  type TransferWindow
} from './planet-transfer.js';
import type {Flight} from './core.js';

/** The planet of that id, home included; null for what is none. */
export const planetById = (id: string | null | undefined): OrbitingBody | null =>
  id === PRIMARY.id ? PRIMARY : (satelliteById(id)?.parent === SUN.id && satelliteById(id)) || null;

const orbitKey = (o: OrbitState): string =>
  [o.evec, o.normal]
    .flatMap(v => v.toArray())
    .concat(o.p / 1e6)
    .map(n => n.toFixed(4))
    .concat(o.bodyId)
    .join();
interface Known<R> {
  key: string;
  from: number;
  until: number;
  found: R;
}
/** Keeps the last answers of a search while the orbit stays what it is, until the moment they are about. */
function remembered<R>(
  search: (o: OrbitState, goal: OrbitingBody, lead: number) => {found: R; until: number}
) {
  let known: Known<R>[] = [];
  return (o: OrbitState, goal: OrbitingBody, lead: number): R => {
    const key = orbitKey(o) + goal.id + Math.round(lead / 60),
      now = o.universalTime,
      kept = known.find(k => k.key === key && now >= k.from && now < k.until);
    if (kept) return kept.found;
    const {found, until} = search(o, goal, lead);
    known = [{key, from: now, until, found}, ...known.filter(k => k.key !== key)].slice(0, 6);
    return found;
  };
}
/** The next window out of a closed orbit about a planet. */
export const followWindow = remembered<TransferWindow | null>((o, goal, lead) => {
  const from = planetById(o.bodyId),
    found = from && nextWindow(from, goal, o.universalTime + lead, o.radius, o.normal);
  return {
    found,
    until: found ? Math.max(o.universalTime + 60, found.departure - lead) : o.universalTime + 600
  };
});
/** The way back from a planet for one who comes there at `time`: how long it waits, how much it burns, how long it takes. */
export interface ReturnTrip {
  wait: number;
  burn: number;
  takes: number;
}
let returns: {key: string; found: ReturnTrip | null}[] = [];
const underWork = new Set<string>();
/** One of them is asked for and not there yet. */
export const returnAwaited = (): boolean => underWork.size > 0;
/**
 * The same from a low circle, remembered. The search takes a moment: the first question only begins it, and is answered
 * with undefined until it is through.
 */
export function followReturn(
  from: Satellite,
  time: number,
  normal: T.Vector3
): ReturnTrip | null | undefined {
  const key = [from.id, Math.round(time / 43200), ...normal.toArray().map(v => v.toFixed(2))].join(),
    kept = returns.find(k => k.key === key);
  if (kept) return kept.found;
  if (!underWork.has(key)) {
    underWork.add(key);
    setTimeout(() => {
      underWork.delete(key);
      returns = [{key, found: returnTrip(from, time, normal.clone())}, ...returns].slice(0, 6);
    });
  }
  return undefined;
}
/**
 * `normal`: of the orbit the craft is in, there or still at home: the turn out of it is part of the burn. Without it the
 * figure comes out up to a fifth too low; with that of the orbit at home it was never too low.
 */
export function returnTrip(from: Satellite, time: number, normal: T.Vector3): ReturnTrip | null {
  const found = nextWindow(from, PRIMARY, time, from.radius + from.guide.mend.aim, normal);
  return found && {wait: found.departure - time, burn: found.burn, takes: found.arrival - found.departure};
}
/** The burn from a path about the Sun to a planet. */
export const followFromSun = remembered<TransferBurn | null>((o, goal, lead) => {
  const found = searchFromSun(o, goal, lead);
  return {found, until: found ? Math.max(o.universalTime + 60, found.time - lead) : o.universalTime + 600};
});

/** The way to a planet is worth going on with: what is left to do is done in its own sphere, for a few m/s. */
export function goodArrival(pass: Pick<MoonEncounter, 'body' | 'enter' | 'altitude'>): boolean {
  const mend = satelliteById(pass.body.id)?.guide.mend;
  return (
    pass.enter !== null &&
    (mend ? pass.altitude >= mend.low && pass.altitude <= mend.high : Math.abs(pass.altitude) < HOME_CORRIDOR)
  );
}
/** Metres off the edge of home at which the path may pass it, seen from far away. */
const HOME_CORRIDOR = 3e6;
/** On its way to that planet already, if only nearly. */
export function boundFor(o: OrbitState, goal: OrbitingBody): MoonEncounter | null {
  const pass = passAhead(o);
  return pass?.body.id === goal.id && pass.altitude < 8 * goal.sphereOfInfluence ? pass : null;
}
/** The plan of a departure to that planet, or of a burn about the Sun that leads there, still to be burnt. */
export function setsOut(node: ManeuverNodeRecord | null | undefined, goal: OrbitingBody): boolean {
  if (!node || node.complete) return false;
  if (node.departure) return node.departure.body === goal.id;
  return (
    !node.capture &&
    !node.returnPlan &&
    !node.rendezvous &&
    maneuverUntouched(node) &&
    boundFor(plannedOrbit(node), goal) !== null
  );
}

/** The burn as the automatic burn flies it: in one direction from its start on, the thrust taken back at the end. */
function flownWith(f: Flight): FlyBurn {
  return ({time, position, velocity, impulse}) => {
    const total = impulse.length(),
      burn = captureBurnEstimate(f, total);
    if (!burn.enough) return null;
    const direction = impulse.clone().normalize(),
      mean = total / burn.duration,
      start = coastDrift(position, velocity, time, -burn.duration / 2);
    let pos = start.position,
      vel = start.velocity,
      now = time - burn.duration / 2,
      left = total;
    for (let i = 0; i < 20000 && left > 0.5; i++) {
      const strength =
          Math.max(mean / 4, burn.acceleration + (2 * (mean - burn.acceleration) * (total - left)) / total) *
          terminalBurnThrottle(left),
        dt = Math.min(0.5, Math.max(0.01, (left - 0.5) / strength)),
        next = advanceCelestialOrbit(pos, vel, direction.clone().multiplyScalar(strength), dt, now);
      ({pos, vel} = next);
      now += dt;
      left -= strength * dt;
    }
    return {time: now, position: pos, velocity: vel};
  };
}
/** The plan of the departure to a planet out of the orbit the craft is on; throws with the reason. */
export function planetDepartureNode(
  f: Flight,
  o: OrbitState,
  goal: OrbitingBody,
  lead: number
): ManeuverNodeRecord {
  const from = planetById(o.bodyId),
    window = followWindow(o, goal, lead);
  if (!from || !window) throw Error('この軌道から惑星へ移る時期が見つかりません');
  // Half of the burn has to fit in before it as well.
  const half = captureBurnEstimate(f, window.burn).duration / 2,
    found =
      ejection(o, from, goal, window, lead + half, flownWith(f)) ??
      ejection(o, from, goal, window, lead + half);
  if (!found) throw Error('この軌道から惑星へ移る噴射が見つかりません');
  const {time, deltaV} = found,
    {duration, enough} = captureBurnEstimate(f, deltaV);
  if (!enough) throw Error('現在の点火段では推進剤が不足しています');
  const start = time - duration / 2,
    impulse = found.impulse.toArray();
  return {
    universalTime: start,
    time: f.time + start - f.universalTime,
    position: found.position.toArray(),
    velocity: found.velocity.clone().add(found.impulse).toArray(),
    impulse,
    remaining: [...impulse],
    complete: false,
    departure: {
      midTime: time,
      duration,
      deltaV: new T.Vector3(...impulse).length(),
      // As exactly as that can be said from here: the pass is made on the way (「道すじを直す」).
      periapsis: Math.min(Math.max(found.altitude, passOf(goal)[0]), passOf(goal)[1]),
      body: goal.id
    }
  };
}
/** Metres over the ground between which the pass of a departure is written down (maneuver-node.ts). */
const passOf = (goal: OrbitingBody): readonly [number, number] =>
  (satelliteById(goal.id) ?? AZUKI).guide.pass;
