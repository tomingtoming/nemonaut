// When a key helps a rocket that is laid over for a shot, and when it is better left alone. What turns it over is the end
// of a press: the SAS leans against the air with the angle by which the nose stands off what it holds, and a key sets that
// angle to nothing (core.ts). Where the air pushes, a touch lets the nose go; and what the air has once turned past the
// strength of the controls does not come back. Pure.
import * as T from 'three';
import {flightGrip, type AirGrip} from './aero-stability.js';
import {attitudeAuthority} from './attitude-authority.js';
import {spec} from './catalog.js';
import type {Flight} from './core.js';
import {shroudedEngines} from './engine-shrouds.js';
import {controlAcceleration} from './sas-gain.js';
import {leanOf, leanUp} from './flight-lean.js';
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
  /** Fine control is on: the keys do a quarter. */
  fine?: boolean;
  /** How hard the controls turn it (degrees a second squared). */
  strength?: number;
  /** How much farther over it lies than the attitude that the SAS holds (degrees): the air leans on it. */
  carried?: number;
  /** Seconds until it is as high as REFRESHED; null: it is above that, or does not come there. */
  refresh?: number | null;
  /** What the air does to it (aero-stability.ts); null: next to nothing. */
  grip: Pick<AirGrip, 'share' | 'air' | 'helm' | 'pressure'> | null;
}
interface Pressed {
  press: 'more' | 'less';
  seconds: number;
  until: number;
  why?: undefined;
}
export type Steer =
  /** `until`: the lean at which the key is let go (it turns on a little). */
  | Pressed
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
  SHY = 6,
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
  OVER_HIGH = 3;
/**
 * What a key held in turns it by. The SAS keeps the lean at which the key is let go: the nose runs on some ten degrees and
 * comes back to it within three seconds. Until then it gathers way toward some 44° a second, the sooner the stronger the
 * controls are for its mass (degrees a second squared): fitted to nine crafts, down in the air and above it.
 */
const FASTEST = 44,
  /** Above the thick air it runs on by this share more; a hand lets go a little late, and short of the aim is easier mended. */
  RUNS_ON = 1.28,
  /**
   * At this height (m) the SAS takes the attitude of that moment for the one to hold (measured with four craft): what the nose
   * has run on past the end of a press just then, it keeps, up to thirteen degrees. It runs on and comes back in RIGHTED seconds.
   */
  REFRESHED = 35000,
  RIGHTED = 3,
  GATHERS = 62,
  /** Longer than this (s) is not asked for at once: it begins to roll, and nobody holds a key to the tenth. */
  LONG = 1.5,
  /** The share of a key under fine control, and how long one is held then. */
  FINE = 0.25,
  LONG_FINE = 4,
  SHORT = 0.2,
  USUAL = 100;
export function turnedBy(seconds: number, strength = USUAL): number {
  const lag = GATHERS / Math.max(20, strength);
  return FASTEST * (seconds - lag * (1 - Math.exp(-seconds / lag)));
}
export function shotSteer(s: SteerState): Steer {
  const gap = s.aim - s.lean;
  if (s.late) {
    // (Laid over once, it is on its way, though the air may push harder again: nobody is sent back to straight up.)
    if ((s.height ?? 0) < LATE.height || (s.grip?.pressure ?? 0) > LATE.pressure)
      return {
        press: null,
        why: s.lean > TAKEN ? (gap < UNDER && gap > -OVER_HIGH ? 'there' : 'air') : 'high'
      };
    if (gap < UNDER && gap > -OVER_HIGH) return {press: null, why: 'there'};
    // (The air is too thin there to take the nose along: only a turn that is still going on is waited for.)
    if (s.rate > CALM) return {press: null, why: 'turning'};
    const ask = asked(s);
    return s.refresh != null && s.refresh < ask.seconds + RIGHTED ? {press: null, why: 'turning'} : ask;
  }
  // (Laid over already it loses a little speed at first: that sends nobody back to straight up.)
  if (s.speed < (s.lean > TAKEN ? LAID_FROM * 0.7 : LAID_FROM)) return {press: null, why: 'slow'};
  if (gap < (s.grip && s.grip.pressure > FELT ? UNDER_IN_AIR : UNDER) && gap > -OVER)
    return {press: null, why: 'there'};
  if (s.rate > CALM) return {press: null, why: 'turning'};
  // (Fins that hold it by themselves bring it back to its way, whoever lets go: there only what breaks them counts.)
  const firm = !!s.grip && s.grip.share < FIRM;
  if (firm && s.grip && s.grip.pressure > BREAKS) return {press: null, why: 'air'};
  if (!firm && s.held > HELD) return {press: null, why: 'held'};
  if (!firm && s.grip && (s.grip.share > THICK || s.grip.pressure > HARD || s.off > WIDE))
    return {press: null, why: 'air'};
  // (Down in the air it lies over a little farther by itself, and past the aim it would turn over.)
  return asked({...s, aim: gap > SHY ? s.aim - SHY : s.aim});
}
/** So long a press as turns it there, and the lean at which it is let go for that. */
function asked({lean, aim, strength, late, fine, carried = 0}: SteerState): Pressed {
  // (A key sets what the SAS holds to the attitude of that moment, and the air then leans on it anew by as much as before: a
  // touch back changes nothing, and a press onward goes so much farther.)
  const wanted = aim - lean - carried,
    gap = !late
      ? aim - lean
      : // (Never the other way than it has to go.)
        (Math.sign(aim - lean) * Math.max(0, wanted * Math.sign(aim - lean))) / RUNS_ON;
  const long = fine ? LONG_FINE : LONG,
    turns = (time: number) => turnedBy(time, strength) * (fine ? FINE : 1);
  let seconds = SHORT;
  while (seconds < long && turns(seconds) < Math.abs(gap)) seconds += 0.05;
  seconds = Math.round(Math.min(long, seconds) * 20) / 20;
  const turn = Math.min(Math.abs(gap), turns(seconds));
  return {
    press: aim > lean ? 'more' : 'less',
    seconds,
    until: Math.round(lean + Math.sign(gap) * (seconds < long ? Math.abs(gap) : turn))
  };
}
/** How hard its controls turn a craft about its weaker axis across, now (degrees a second squared). */
function strengthOf(f: Flight): number {
  const {inertia} = attitudeAuthority(f.parts, {fuel: new Map(f.fuel), wheels: 0}),
    turn = controlAcceleration({
      parts: f.parts,
      com: f.stats.com,
      wheels: f.reactionEnabled
        ? f.parts.reduce(
            (sum, p) => sum + (p.reactionEnabled === false ? 0 : (spec(p).reactionTorque ?? 0)),
            0
          ) * (f.telemetry.power?.ratio ?? 1)
        : 0,
      thrusters: [],
      thrust: f.engineThrust,
      shrouded: shroudedEngines(f.parts),
      dynamicPressure: 0.5 * (f.telemetry.atmosphere?.density ?? 0) * (f.telemetry.surfaceSpeed ?? 0) ** 2,
      principal: inertia,
      frame: new T.Quaternion()
    });
  return Math.min(turn.x, turn.z) / RAD;
}
/** The same for a craft in flight; its lean counted as the hints count it (flight-lean.ts). */
export function steerOf(f: Flight, aim: number, late = false, fine = false): Steer {
  const nose = new T.Vector3(0, 1, 0).applyQuaternion(f.q),
    way = surfaceRelativeVelocity(f.pos, f.vel, f.universalTime);
  const up = leanUp(f),
    height = f.orbit?.altitude ?? 0,
    climbing = f.orbit?.vertical ?? 0,
    holds = f.sas && f.holdQ ? new T.Vector3(0, 1, 0).applyQuaternion(f.holdQ) : nose;
  return shotSteer({
    carried: (nose.angleTo(up) - holds.angleTo(up)) / RAD,
    refresh: height < REFRESHED && climbing > 0 ? (REFRESHED - height) / climbing : null,
    lean: leanOf(f),
    aim,
    speed: way.length(),
    off: nose.angleTo(way) / RAD,
    held: f.sas && f.holdQ ? f.q.angleTo(f.holdQ) / RAD : 0,
    rate: f.omega.length() / RAD,
    grip: flightGrip(f),
    late,
    fine,
    height,
    strength: strengthOf(f)
  });
}
/** Laid over so far (degrees), a shot keeps the way it has taken; before that it is laid to the east. */
const TAKEN = 15;
export function shotCourse(f: Flight): number {
  const heading = compassHeading(new T.Vector3(0, 1, 0).applyQuaternion(f.q), f.pos, f.universalTime);
  return leanOf(f) > TAKEN && heading !== null ? heading : 90;
}
/** The times (s) for which it is looked ahead what burning on would give, the second of them what a hand takes to find the key. */
export const LOOKED = [0, 1.5, 3, 4.5, 6, 8, 10, 13, 16, 20, 26, 34, 44, 60];
/**
 * Whether the engine is best shut now, from how far it would come if it burnt on for each of these times (fall-ahead.ts): nothing
 * later, before it falls off for good or does not come down any more, is farther than where the hand has found the key.
 */
export function shutDue(ahead: readonly (number | null)[]): 'best' | 'last' | null {
  const [now, by, ...later] = ahead;
  if (now == null) return null;
  // (A hand that is three seconds late still has to stop it in time.)
  if (by == null || later.slice(0, 2).includes(null)) return 'last';
  // (Low in the air it may first fall off, where the air would turn it over, and then go on to several times as far.)
  if (later.some(d => d !== null && d > by * FARTHER)) return null;
  let most = by;
  for (const d of later) {
    if (d === null || d < by * GONE_BY) break;
    most = Math.max(most, d);
  }
  return most > by * WORTH_WAITING ? null : 'best';
}
const WORTH_WAITING = 1.004,
  GONE_BY = 0.85,
  FARTHER = 1.5;
