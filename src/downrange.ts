// How far over the ground a craft has come from where it set out, the way it went: a shot that lands beyond the far side of
// the planet has gone more than half round it, though it lies nearer the other way. Pure.
import * as T from 'three';

/** Followed from point to point; `turned`: how far round the planet along its way (rad), below zero where it went back past the start. */
export interface Track {
  start: T.Vector3;
  /** Of the plane it goes in, once it is far enough out to have one. */
  normal: T.Vector3 | null;
  turned: number;
}
/** `at`: over the ground, in the frame that turns with it, from the middle. */
export const trackFrom = (at: T.Vector3): Track => ({start: at.clone().normalize(), normal: null, turned: 0});
/** Up to here (rad) the shorter way is the way it went, and the plane still follows the craft. */
const NEAR = Math.PI / 2;
export function follow(track: Track, at: T.Vector3): void {
  const {start} = track,
    here = at.clone().normalize(),
    straight = start.angleTo(here);
  if (!track.normal || Math.abs(track.turned) < NEAR) {
    // (Back over the start and out on the other side: a new way out.)
    if (straight < NEAR * 1.2 || !track.normal) {
      const normal = start.clone().cross(here);
      if (normal.lengthSq() > 1e-12) track.normal = normal.normalize();
      track.turned = straight;
      return;
    }
  }
  const side = track.normal.clone().cross(start),
    angle = Math.atan2(here.dot(side), here.dot(start)),
    round = 2 * Math.PI,
    step = ((((angle - track.turned + Math.PI) % round) + round) % round) - Math.PI;
  track.turned += step;
}
/** Metres over the ground, the way it went. */
export function downrange({turned, start}: Track, at: T.Vector3, radius: number): number {
  const straight = start.angleTo(at),
    t = Math.abs(turned);
  // (Round the planet and more: whole rounds, and the rest of it.)
  const whole = Math.floor(t / (2 * Math.PI)),
    rest = t - whole * 2 * Math.PI;
  return (whole * 2 * Math.PI + (rest > Math.PI ? 2 * Math.PI - straight : straight)) * radius;
}
export const beyondFarSide = (track: Track): boolean => Math.abs(track.turned) > Math.PI;
