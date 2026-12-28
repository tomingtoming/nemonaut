// A whole craft moved or turned as one thing: up and down in the hall, and from lying to standing when it goes from one
// hall to the other. Every part, joint and symmetric set stays as it is among the others. Pure.
import * as T from 'three';
import {spec, typeOnly} from './catalog.js';
import type {FlightPart} from './core.js';
import {bayRotation, liesInBay} from './bay-pose.js';
import {boxCenter, partRotation} from './aero.js';
import {boxCorners} from './part-frame.js';
import {transformSymmetryFrames} from './symmetry.js';

export type Hall = 'vab' | 'sph';
/** The craft carried by a motion that turns and shifts it. */
export function moved(parts: readonly FlightPart[], motion: T.Matrix4): FlightPart[] {
  const turn = new T.Quaternion().setFromRotationMatrix(motion),
    turns = Math.abs(turn.w) < 1 - 1e-12,
    next = structuredClone([...parts]);
  for (const p of next) {
    p.p = new T.Vector3(...p.p).applyMatrix4(motion).toArray();
    if (!turns) continue;
    const e = new T.Euler().setFromQuaternion(turn.clone().multiply(partRotation(p)));
    p.r = [e.x, e.y, e.z];
  }
  transformSymmetryFrames(next, motion);
  return next;
}
/** The lowest point of its parts' boxes. */
export const lowest = (parts: readonly FlightPart[]): number =>
  Math.min(
    ...parts.map(p => {
      const q = partRotation(p);
      return boxCenter(p).y + Math.min(...boxCorners(spec(p).size).map(c => c.applyQuaternion(q).y));
    })
  );
/** Which way the craft was begun: by the part it hangs from, if that is one that lies in one hall and stands in the other. */
export function builtFor(parts: readonly FlightPart[]): Hall | null {
  const telling = [...parts]
    .sort((a, b) => Number(!!a.parent) - Number(!!b.parent))
    .find(p => liesInBay(p) && !spec(p).wing && !spec(p).wheel);
  if (!telling) return null;
  const axis = new T.Vector3(0, 1, 0).applyQuaternion(partRotation(telling));
  return Math.abs(axis.y) > 0.8 ? 'vab' : Math.abs(axis.z) > 0.8 ? 'sph' : null;
}
/** The craft stood up for the one hall or laid down for the other, over its middle and `clear` metres off the floor. */
export function stoodFor(parts: readonly FlightPart[], hall: Hall, clear: number): FlightPart[] {
  const root = parts.find(p => !p.parent) ?? parts[0];
  if (!root) return [];
  const lying = bayRotation(typeOnly('capsule'), 'sph'),
    turn = hall === 'sph' ? lying : lying.clone().invert(),
    motion = new T.Matrix4()
      .makeRotationFromQuaternion(turn)
      .multiply(new T.Matrix4().makeTranslation(new T.Vector3(...root.p).negate())),
    next = moved(parts, motion);
  return moved(next, new T.Matrix4().makeTranslation(0, clear - lowest(next), 0));
}
/** Steps of a drag on the whole craft, and the least height its lowest point is left over the floor (m). */
const STEP = 0.25,
  CLEAR = 0.2;
/** How far the craft follows a drag: in steps, and never into the floor. */
export function dragged(by: T.Vector3, hall: string, low: number, steps: boolean): T.Vector3 {
  const way = by.clone();
  if (steps) {
    way.y = Math.round(way.y / STEP) * STEP;
    if (hall === 'sph') way.z = Math.round(way.z / STEP) * STEP;
  }
  way.y = Math.max(way.y, Math.min(0, CLEAR - low));
  return way;
}
/** What stays of it when the hand lets go: up or down, and in the hall of the aircraft forward or back. */
export const kept = (by: T.Vector3, hall: string): T.Vector3 =>
  new T.Vector3(0, by.y, hall === 'sph' ? by.z : 0);
