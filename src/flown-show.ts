// Puts what the flown craft has been through (flown-watch.ts) on its objects, when it changes or they were made anew.
import {Mesh, Vector3, type Object3D} from 'three';
import type {Flight, FlightPart} from './core.js';
import {spec} from './catalog.js';
import {vesselPointToPart} from './part-frame.js';
import {objects} from './scene.js';
import {showFlown} from './dress.js';
import {readFlown, type Snag} from './flown.js';
import {watchFlown} from './flown-watch.js';

/** What stands on a round part and leaves a wake: at most four. */
export function snagsOn(p: FlightPart, parts: readonly FlightPart[]): Snag[] {
  return parts
    .filter(q => q.parent === p.id && q.attachment?.mode === 'surface' && !spec(q).wing)
    .slice(0, 4)
    .map(q => {
      const at = vesselPointToPart(p, new Vector3(...q.p));
      return {round: Math.atan2(at.x, at.z), y: at.y};
    });
}
/** Puts a part's history on its object as it is now; for whoever makes the object, or adds a model to it. */
export function wearHistoryOf(o: Object3D, p: FlightPart, parts: readonly FlightPart[]) {
  const flown = readFlown(p.paint);
  if (flown) showFlown(o, flown, snagsOn(p, parts));
}
/** What each object shows. */
const shown = new WeakMap<Object3D, string>();
/** Whether a model has joined an object since its history was put on it (a detailed level, a fitting). */
function newcomer(o: Object3D): boolean {
  let found = false;
  o.traverse(m => {
    found ||= m instanceof Mesh && !m.userData.flown;
  });
  return found;
}
export function showHistory(flight: Flight) {
  if (!watchFlown(flight)) return;
  for (const p of flight.parts) {
    if (!p.paint?.startsWith('^')) continue;
    const o = objects.get(p.id),
      code = p.paint.slice(0, p.paint.indexOf('^', 1));
    if (!o || (shown.get(o) === code && !newcomer(o))) continue;
    shown.set(o, code);
    wearHistoryOf(o, p, flight.parts);
  }
}
