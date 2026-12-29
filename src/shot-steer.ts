// When a key helps a rocket that is laid over for a shot, and when it is better left alone. What turns it over is the end
// of a press: the SAS leans against the air with the angle by which the nose stands off what it holds, and a key sets that
// angle to nothing (core.ts). Where the air pushes, a touch lets the nose go; and what the air has once turned past the
// strength of the controls does not come back. Pure.
import * as T from 'three';
import {flightGrip, type AirGrip} from './aero-stability.js';
import type {Flight} from './core.js';
import {leanOf} from './flight-lean.js';
import {compassHeading} from './navigation.js';
import {surfaceRelativeVelocity} from './surface-frame.js';

export interface SteerState {
  /** The nose from straight up, and where the shot wants it (degrees). */
  lean: number;
  aim: number;
  /** Speed over the ground (m/s). */
  speed: number;
  /** The nose off the way it flies, and off what the SAS holds (degrees); how fast it turns (degrees a second). */
  off: number;
  held: number;
  rate: number;
  /** What the air does to it (aero-stability.ts); null: next to nothing. */
  grip: Pick<AirGrip, 'share' | 'air' | 'helm' | 'pressure'> | null;
}
export type Steer =
  /** `until`: the lean at which the key is let go (it turns on a little). */
  | {press: 'more' | 'less'; seconds: number; until: number; why?: undefined}
  /** slow: not fast enough yet. turning: it has not come to rest. held: the SAS is at work against the air. air: a press would be too much in this air. there: it is where it is to be, or nearly. */
  | {press: null; why: 'slow' | 'turning' | 'held' | 'air' | 'there'};
/** The shot is judged with the nose laid over from this speed (m/s) on (shot-trial.ts). */
export const LAID_FROM = 60;
const RAD = Math.PI / 180,
  /** So near is near enough (degrees): over the aim it falls back by itself. */
  UNDER = 4,
  /** In the air a few degrees are not worth letting go of it for. */
  UNDER_IN_AIR = 10,
  OVER = 14,
  CALM = 6,
  HELD = 3,
  /** The air's torque against the SAS's: from here on the end of a press may let the nose go. */
  THICK = 0.2,
  /** And so far (degrees) off the way it flies. */
  WIDE = 12,
  /** Air that pushes so hard (Pa) turns what a press leaves askew, whatever the reckoning about a small angle says. */
  HARD = 6000,
  FELT = 1500,
  FIRM = -0.15,
  BREAKS = 20000,
  /** How a full press turns it: settled after so many degrees for a second held. */
  TURNS = 33;
export function shotSteer(s: SteerState): Steer {
  const gap = s.aim - s.lean;
  if (s.speed < LAID_FROM) return {press: null, why: 'slow'};
  if (gap < (s.grip && s.grip.pressure > FELT ? UNDER_IN_AIR : UNDER) && gap > -OVER)
    return {press: null, why: 'there'};
  if (s.rate > CALM) return {press: null, why: 'turning'};
  // (Fins that hold it by themselves bring it back to its way, whoever lets go: there only what breaks them counts.)
  const firm = !!s.grip && s.grip.share < FIRM;
  if (firm && s.grip && s.grip.pressure > BREAKS) return {press: null, why: 'air'};
  if (!firm && s.held > HELD) return {press: null, why: 'held'};
  if (!firm && s.grip && (s.grip.share > THICK || s.grip.pressure > HARD || s.off > WIDE))
    return {press: null, why: 'air'};
  const seconds = Math.min(2, Math.max(0.2, Math.abs(gap) / TURNS));
  return {
    press: gap > 0 ? 'more' : 'less',
    seconds,
    until: Math.round(s.lean + (gap > 0 ? 1 : -1) * Math.max(Math.abs(gap) * 0.7, Math.abs(gap) - 8))
  };
}
/** The same for a craft in flight; its lean counted as the hints count it (flight-lean.ts). */
export function steerOf(f: Flight, aim: number): Steer {
  const nose = new T.Vector3(0, 1, 0).applyQuaternion(f.q),
    way = surfaceRelativeVelocity(f.pos, f.vel, f.universalTime);
  return shotSteer({
    lean: leanOf(f),
    aim,
    speed: way.length(),
    off: nose.angleTo(way) / RAD,
    held: f.sas && f.holdQ ? f.q.angleTo(f.holdQ) / RAD : 0,
    rate: f.omega.length() / RAD,
    grip: flightGrip(f)
  });
}
/** Laid over so far (degrees), a shot keeps the way it has taken; before that it is laid to the east. */
const TAKEN = 15;
export function shotCourse(f: Flight): number {
  const heading = compassHeading(new T.Vector3(0, 1, 0).applyQuaternion(f.q), f.pos, f.universalTime);
  return leanOf(f) > TAKEN && heading !== null ? heading : 90;
}
/**
 * Whether the engine had better be shut: where it would come down (m), looked at once a second while it burns, does not
 * move away much faster any more, or has come back. A hand takes a second or two, and past the best it falls off steeply.
 */
export function pastItsBest(falls: readonly number[]): boolean {
  const last = falls.at(-1) ?? 0,
    most = Math.max(0, ...falls);
  if (most < FAR) return false;
  if (last < most * 0.98) return true;
  const gains = falls.slice(OVER_SECONDS).map((d, i) => d - falls[i]),
    now = gains.at(-1);
  return now !== undefined && now < Math.max(...gains) * SLOWS;
}
/** So far (m) a shot has to carry by then; the seconds over which its gain is taken, and the share of the best gain at which it ends. */
const FAR = 100000,
  OVER_SECONDS = 3,
  SLOWS = 0.8;
