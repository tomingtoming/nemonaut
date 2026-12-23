// How a part stands in a bay before it touches anything: the first part of a new craft, and a part held in
// free space. Pure.
//  - Vertical bay: upright, +Y up.
//  - Horizontal bay: lying along the bay with its nose (+Y) to the door side (+Z) and its own top (+Z, the
//    canopy of a cockpit, the deck of a hull) up. The craft's instruments expect a cockpit to lie so
//    (command-frame.ts). What has a foot of its own stands on it instead: running gear, a probe core (its
//    way ahead is its +Z: the rover samples carry it standing), a dish, a mast, a parachute.
import * as T from 'three';
import {PARTS, type Part} from './catalog.js';

const LYING = new T.Euler(Math.PI / 2, Math.PI, 0);
/** Whether a part lies down in the horizontal bay. */
export function liesInBay(p: Pick<Part, 'type'>): boolean {
  const d = PARTS[p.type];
  if (d.surfaceUpright || d.commandFrame === 'legacy-auto') return false;
  return !!d.stackDiameters || !d.surfaceMount || d.surfaceMount[4] > -0.9;
}
export function bayRotation(p: Pick<Part, 'type'>, bay: string): T.Quaternion {
  const q = new T.Quaternion();
  return bay === 'sph' && liesInBay(p) ? q.setFromEuler(LYING) : q;
}
