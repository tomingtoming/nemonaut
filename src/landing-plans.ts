// The burns a craft still had planned when an automatic landing took it. The landing changes the orbit they
// stand on and its waits must not stop for them, so they are set aside, and can be given back when the
// landing is stopped before the ground: untouched while it has not burnt, else as later burns of the chain
// (maneuver-chain.ts), which are worked out anew on the orbit the craft is on. No DOM.
import type {Flight} from './core.js';
import type {OrbitState} from './celestial.js';
import {orbitNow} from './chain-flight.js';
import {
  chainOf,
  chainSnapshot,
  clearPlans,
  placeOf,
  planCount,
  restoreSnapshot,
  type ChainSnapshot
} from './maneuver-chain.js';
interface Aside {
  before: ChainSnapshot;
  count: number;
  /** The orbit they were made for, and Δv the landing has burnt since. */
  orbit: OrbitState;
  burnt: number;
}
const aside = new WeakMap<Flight, Aside>();
/** Less than this (m/s) leaves the orbit as it was. */
const SAME = 0.05;
/** Takes the plans off the craft; returns how many. Plans set aside earlier stay when there are no new ones. */
export function setPlansAside(f: Flight): number {
  const count = planCount(f);
  if (count) aside.set(f, {before: chainSnapshot(f), count, orbit: orbitNow(f), burnt: 0});
  clearPlans(f);
  return count;
}
/** The landing burnt `deltaV` while they were set aside. */
export function burntAside(f: Flight, deltaV: number): void {
  const kept = aside.get(f);
  if (kept) kept.burnt += deltaV;
}
/** How many can be given back now: none once the player has planned something else, or on the ground. */
export const plansAside = (f: Flight): number =>
  f.landed || f.crashed || planCount(f) ? 0 : (aside.get(f)?.count ?? 0);
export const forgetPlansAside = (f: Flight): void => void aside.delete(f);
/** Gives them back; returns how many came. */
export function givePlansBack(f: Flight): number {
  const kept = aside.get(f);
  if (!kept || !plansAside(f)) return 0;
  aside.delete(f);
  const {before, orbit, burnt} = kept,
    {maneuver, state} = before;
  if (burnt < SAME) {
    restoreSnapshot(f, before);
    return planCount(f);
  }
  const later = [...state.later];
  // Burns for the Moon and for a meeting belong to the orbit they were made on; they have to be made again.
  if (
    maneuver &&
    !maneuver.complete &&
    !maneuver.capture &&
    !maneuver.returnPlan &&
    !maneuver.departure &&
    !maneuver.rendezvous
  )
    later.unshift({
      node: maneuver,
      place: placeOf(orbit, maneuver, orbit.universalTime),
      refusal: '',
      estimate: false,
      base: null,
      orbit: null
    });
  const chain = chainOf(f);
  Object.assign(chain, {later, done: 0, all: false, since: f.universalTime, open: later.length > 0});
  chain.edits++;
  return later.length;
}
