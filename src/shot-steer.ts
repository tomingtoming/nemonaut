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
  /** It is laid over above the thick air only (LATE), and how high (m) it is. */
  late?: boolean;
  height?: number;
  /** What the air does to it (aero-stability.ts); null: next to nothing. */
  grip: Pick<AirGrip, 'share' | 'air' | 'helm' | 'pressure'> | null;
}
export type Steer =
  /** `until`: the lean at which the key is let go (it turns on a little). */
  | {press: 'more' | 'less'; seconds: number; until: number; why?: undefined}
  /** high: it goes straight up through the thick air first. slow: not fast enough yet. turning: it has not come to rest. held: the SAS is at work against the air. air: a press would be too much in this air. there: it is where it is to be, or nearly. */
  | {press: null; why: 'high' | 'slow' | 'turning' | 'held' | 'air' | 'there'};
/** The shot is judged with the nose laid over from this speed (m/s) on (shot-trial.ts). */
export const LAID_FROM = 60;
/** One that the thick air would turn over goes straight up through it, and is laid over above this height (m) where the air pushes less than this (Pa). */
export const LATE = {height: 10000, pressure: 1500};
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
  /** In thin air: so far over the aim (degrees) it is asked to come back. */
  OVER_HIGH = 7;
/**
 * How far (degrees) a press of so many seconds turns it until it has settled: the turn gathers way for a second or so, and
 * runs on after the key is let go. As flown by the crafts of the tests, down in the air and above it, where less damps it.
 */
const PRESSED = [0, 0.3, 0.6, 1, 1.5, 2],
  TURNED = {low: [0, 5, 15, 32, 55, 79], high: [0, 5, 16, 38, 80, 105]},
  /** Nobody holds a key to the tenth: longer than this (s) is not asked for at once. */
  LONG = 1.5,
  /** The same above the thick air, where less stops the turn. */
  LONG_HIGH = 1.2;
/** The seconds for so many degrees, and where to let go for it to run on to them. */
function pressFor(gap: number, turned: readonly number[], long: number): {seconds: number; share: number} {
  const i = Math.max(
      1,
      turned.findIndex(d => d >= gap)
    ),
    end = gap > turned[turned.length - 1] ? turned.length - 1 : i,
    share = Math.min(1, (gap - turned[end - 1]) / (turned[end] - turned[end - 1])),
    seconds = PRESSED[end - 1] + share * (PRESSED[end] - PRESSED[end - 1]);
  return {seconds: Math.min(long, Math.max(0.2, seconds)), share: 0.8};
}
export function shotSteer(s: SteerState): Steer {
  const gap = s.aim - s.lean;
  if (s.late) {
    if ((s.height ?? 0) < LATE.height || (s.grip?.pressure ?? 0) > LATE.pressure)
      return {press: null, why: 'high'};
    if (gap < UNDER && gap > -OVER_HIGH) return {press: null, why: 'there'};
    // (The air is too thin there to take the nose along: only a turn that is still going on is waited for.)
    return s.rate > CALM ? {press: null, why: 'turning'} : asked(s, TURNED.high, LONG_HIGH);
  }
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
  return asked(s, TURNED.low, LONG);
}
function asked({lean, aim}: SteerState, turned: readonly number[], long: number): Steer {
  const gap = aim - lean,
    {seconds, share} = pressFor(Math.abs(gap), turned, long);
  return {press: gap > 0 ? 'more' : 'less', seconds, until: Math.round(lean + gap * share)};
}
/** The same for a craft in flight; its lean counted as the hints count it (flight-lean.ts). */
export function steerOf(f: Flight, aim: number, late = false): Steer {
  const nose = new T.Vector3(0, 1, 0).applyQuaternion(f.q),
    way = surfaceRelativeVelocity(f.pos, f.vel, f.universalTime);
  return shotSteer({
    lean: leanOf(f),
    aim,
    speed: way.length(),
    off: nose.angleTo(way) / RAD,
    held: f.sas && f.holdQ ? f.q.angleTo(f.holdQ) / RAD : 0,
    rate: f.omega.length() / RAD,
    grip: flightGrip(f),
    late,
    height: f.orbit?.altitude ?? 0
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
 * move away much faster any more, or has come back, or is where it was reckoned to come (`reach`). A hand takes a second or two, and past the best it falls off steeply.
 */
export function pastItsBest(falls: readonly number[], reach = Infinity): boolean {
  const last = falls.at(-1) ?? 0,
    most = Math.max(0, ...falls);
  if (most < FAR) return false;
  if (last < most * 0.98) return true;
  // (Near the speed of an orbit it moves away by a hundred kilometres a second: what is reached before the key is counted.)
  if (last + (last - (falls.at(-2) ?? last)) * FOUND >= reach) return true;
  const gains = falls.slice(OVER_SECONDS).map((d, i) => d - falls[i]),
    now = gains.at(-1);
  return now !== undefined && now < Math.max(...gains) * (reach < Infinity ? SLOWS_NEAR : SLOWS);
}
/** So far (m) a shot has to carry by then; the seconds over which its gain is taken, and the share of the best gain at which it ends. */
const FAR = 100000,
  OVER_SECONDS = 3,
  SLOWS = 0.8,
  /** The same where it is known how far it can come. */
  SLOWS_NEAR = 0.3,
  /** Seconds until a hand has found the key. */
  FOUND = 1.5;
