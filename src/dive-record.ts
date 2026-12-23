// How deep a craft is and how deep it has been: the depth of its centre of mass under the surface of the
// water. The greatest depth of a flight is kept here, beside the flight, and saved with it (flight-save.ts).
// The game has no sea floor and no water pressure: a depth is all there is to tell. No DOM.
import type {Vector3} from 'three';
import {bodyAltitude} from './celestial.js';
import {centerOfMass} from './center-of-mass.js';
import {overWater} from './surface-frame.js';
import {PLANET} from './planet.js';
interface Diver {
  pos: Vector3;
  q: import('three').Quaternion;
  stats: {com: Vector3};
  universalTime: number;
}
/** From this depth (m) on a craft is under water, not a ship with a draught. */
export const SUBMERGED = 3;
/** A flight has dived once it was this deep (m). */
export const DIVED = 5;
/** Metres under the surface of the water, 0 over it and on land. */
export function waterDepth(f: Diver): number {
  // Dry for all but a few craft: the coast is asked only below sea level.
  const at = centerOfMass(f),
    depth = -bodyAltitude(at, f.universalTime);
  return depth > 0 && overWater(at, f.universalTime) ? depth : 0;
}
const deepest = new WeakMap<object, number>();
/** Notes the present depth. */
export function followDive(f: Diver): void {
  const depth = waterDepth(f);
  if (depth > (deepest.get(f) ?? 0)) deepest.set(f, depth);
}
/** The greatest depth of the flight, 0 where it has not dived. */
export const greatestDepth = (f: object): number => {
  const depth = deepest.get(f) ?? 0;
  return depth >= DIVED ? depth : 0;
};
/** A saved depth: absent, or metres down to the middle of the planet at most. */
export const savedDepth = (value: unknown): value is number | undefined =>
  value === undefined ||
  (typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= PLANET.radius);
/** Gives a loaded flight its depth back. */
export function restoreDepth(f: object, value: number | undefined): void {
  if (value) deepest.set(f, value);
}
