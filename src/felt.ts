// The weight on board: every push on the craft but gravity, over its mass, as an accelerometer beside the crew would show
// it. 1 standing on the pad, 0 on an orbit. Read from what each step of the flight has made of its speed and its turn: so the
// ground, the water, a parachute and a part that hits count like the engine and the air. It is only looked at: nothing here
// changes the flight. No DOM.
import * as T from 'three';
import {bodyGravity, bodyOrbitState, referenceBody} from './celestial.js';
import {centerOfMass} from './center-of-mass.js';
import type {Flight, FlightPart} from './core.js';
import {lightBurns, lightPush} from './light-cruise.js';
import {surfaceAngularVelocity, surfaceRelativeVelocity} from './surface-frame.js';
import {cabins, floorOf, tetherReading} from './tether.js';

/** What one g is (m/s²), as everywhere in the game. */
export const G = 9.81;
/** The instrument follows within this time (s): a knock shows, the trembling of a single step of the flight does not. */
export const FOLLOWS = 0.1;
export interface Felt {
  /** In g, never negative. */
  weight: number;
  /** It hangs in its belts: pushed to the ceiling of the craft, or forward in a rocket that brakes nose first. */
  hangs: boolean;
  /** The most (g) since it was read before: a knock between two pictures is not lost. */
  peak: number;
}
interface Kept {
  at: number;
  body: string;
  velocity: T.Vector3;
  omega: T.Vector3;
  parts: number;
  /** What was felt at each place, followed (m/s², world); null before there were two steps to compare. */
  places: T.Vector3[] | null;
  most: number;
  /** The most since it was last read. */
  since: number;
}
const kept = new WeakMap<Flight, Kept>(),
  seats = new WeakMap<readonly FlightPart[], T.Vector3[]>();
/** Seconds after it was set down that count for no highest. */
export const SETTLES = 1.5;
const ALL = {has: () => true};
/** Where somebody is on board, in the craft's own frame: the floor of every cabin; without any the probe's, else its middle. */
function seatsOf(f: Flight): T.Vector3[] {
  let found = seats.get(f.parts);
  if (!found) {
    found = cabins(f, ALL).map(p => floorOf(p).place);
    seats.set(f.parts, found.length ? found : [f.stats.com.clone()]);
    found = seats.get(f.parts) ?? found;
  }
  return found;
}
/** What a turn adds at a place `arm` from the middle of the mass. */
const turning = (arm: T.Vector3, omega: T.Vector3, change: T.Vector3): T.Vector3 =>
  omega.clone().cross(omega.clone().cross(arm)).add(change.clone().cross(arm));
const armOf = (f: Flight, seat: T.Vector3): T.Vector3 => seat.clone().sub(f.stats.com).applyQuaternion(f.q);
/** After every step of the flight of the craft that is flown. */
export function feel(f: Flight): void {
  const o = f.orbit,
    last = kept.get(f);
  if (!o || !f.parts.length) return;
  const now: Kept = {
      at: f.universalTime,
      body: o.bodyId,
      velocity: o.relativeVelocity.clone(),
      omega: f.omega.clone(),
      parts: f.parts.length,
      places: null,
      most: last?.most ?? 0,
      since: last?.since ?? 0
    },
    dt = last ? now.at - last.at : 0;
  kept.set(f, now);
  // (Fast time on rails lies between, or the flight was set back; and a craft that has just come apart has another middle.)
  if (!last || !(dt > 0) || dt > 0.5) return;
  if (last.body !== now.body || last.parts !== now.parts) {
    now.places = last.places;
    return;
  }
  const middle = o.r.clone().add(o.center),
    pushed = now.velocity
      .clone()
      .sub(last.velocity)
      .divideScalar(dt)
      .sub(bodyGravity(middle, now.at, o.body)),
    change = now.omega.clone().sub(last.omega).divideScalar(dt),
    share = 1 - Math.exp(-dt / FOLLOWS);
  now.places = seatsOf(f).map((seat, i) => {
    const here = turning(armOf(f, seat), now.omega, change).add(pushed),
      before = last.places?.[i];
    return before ? before.clone().lerp(here, share) : here;
  });
  // (Set down on the pad it still settles; and what is felt in a wreck is no figure of the flight.)
  if (f.time < SETTLES || f.crashed) return;
  const weight = heaviest(now.places).length() / G;
  now.most = Math.max(now.most, weight);
  now.since = Math.max(now.since, weight);
}
const heaviest = (places: readonly T.Vector3[]): T.Vector3 =>
  places.reduce((a, b) => (b.lengthSq() > a.lengthSq() ? b : a), places[0] ?? new T.Vector3());
/** Under this (g) there is no saying which way. */
const FAINT = 0.05;
const reading = (f: Flight, places: readonly T.Vector3[], since = 0): Felt => {
  const most = heaviest(places),
    weight = most.length() / G,
    up = new T.Vector3(0, 1, 0).applyQuaternion(f.q);
  return {
    weight,
    // (On cables the crew's floor looks the other way: its own instrument says how they stand.)
    hangs: weight > FAINT && !tetherReading(f) && most.dot(up) < -0.7 * most.length(),
    peak: Math.max(weight, since)
  };
};
/** On rails nothing pushes but the ground under a craft that stands, a drive that shines, and a turn on cables. */
function onRails(f: Flight): T.Vector3[] {
  const still = new T.Vector3(),
    turns = tetherReading(f) ? f.omega : still;
  let pushed = still;
  const middle = centerOfMass(f);
  if (
    f.landed ||
    // (Just set down, before the first step has said so.)
    (f.time < SETTLES && surfaceRelativeVelocity(middle, f.vel, f.universalTime).length() < 1)
  ) {
    const body = referenceBody(middle, f.universalTime),
      spin = surfaceAngularVelocity(body);
    pushed = spin
      .clone()
      .cross(spin.clone().cross(bodyOrbitState(middle, f.vel, f.universalTime, body).r))
      .sub(bodyGravity(middle, f.universalTime, body));
  } else if (lightBurns(f)) pushed = lightPush(f).force.divideScalar(f.stats.mass);
  return seatsOf(f).map(seat => turning(armOf(f, seat), turns, still).add(pushed));
}
/** What is felt now. `rails`: fast time that does not step the flight (more than 50 times). */
export function felt(f: Flight, rails = false): Felt {
  const known = kept.get(f);
  if (!rails && known?.places) {
    const {since} = known;
    known.since = 0;
    return reading(f, known.places, since);
  }
  const now = reading(f, onRails(f));
  if (known) known.most = Math.max(known.most, now.weight);
  return now;
}
/** The most of the flight (g), as far as it was seen; null where nothing of it was. */
export const mostFelt = (f: Flight): number | null => kept.get(f)?.most ?? null;
