// How far the nose of a flying rocket is from straight up, for the prompt and for the figure beside PITCH alike: PITCH counts
// from the ground, and one who is told 55° looks for it there. Pure but for what it keeps of a flight.
import * as T from 'three';
import {bodyUp} from './celestial.js';
import type {Flight} from './core.js';

/** The straight up of the start, of those that are shot: far off the ground has turned away under them. */
const starts = new WeakMap<Flight, T.Vector3>();
export function countLeanFrom(f: Flight, up: T.Vector3 | null): void {
  if (up) starts.set(f, up);
  else starts.delete(f);
}
/** Degrees. */
export const leanOf = (f: Flight): number =>
  T.MathUtils.radToDeg(
    new T.Vector3(0, 1, 0).applyQuaternion(f.q).angleTo(starts.get(f) ?? bodyUp(f.pos, f.universalTime))
  );
