// How far the nose of a flying rocket is from straight up, for the prompt and for the figure beside PITCH alike: PITCH counts
// from the ground, and one who is told 55° looks for it there. Pure but for what it keeps of a flight.
import * as T from 'three';
import {bodyUp} from './celestial.js';
import type {Flight} from './core.js';

/** The straight up of the start, of those that are shot: far off the ground has turned away under them. */
const starts = new WeakMap<Flight, T.Vector3>();
const counted = new WeakSet<Flight>();
export function countLeanFrom(f: Flight, up: T.Vector3 | null): void {
  if (up) {
    starts.set(f, up);
    counted.add(f);
  } else starts.delete(f);
}
/** Whether it is of use beside PITCH: a shot whose engine is shut only falls, and from another straight up it would jump. */
export const leanTold = (f: Flight): boolean => starts.has(f) || !counted.has(f);
/** The straight up that its lean is counted from. */
export const leanUp = (f: Flight): T.Vector3 => (starts.get(f) ?? bodyUp(f.pos, f.universalTime)).clone();
/** Degrees. */
export const leanOf = (f: Flight): number =>
  T.MathUtils.radToDeg(
    new T.Vector3(0, 1, 0).applyQuaternion(f.q).angleTo(starts.get(f) ?? bodyUp(f.pos, f.universalTime))
  );
