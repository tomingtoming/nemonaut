// The way home of a slow aircraft. The circuit and the final approach were made for craft of 60 to 110 m/s: a turn 2.5 km
// wide, a final of 10 km from 350 m. A craft that flies at 16 or 35 m/s takes three quarters of an hour or its whole battery
// for that, and never came into the window the landing was prepared in. It gets the same circuit in its own measure: as
// many seconds, not as many metres. Aircraft from SLOW up fly the figures they have always flown.
import {minimumCruiseSpeed, SLOWEST, type CruiseFlight} from './cruise-pilot.js';
type Flown = Pick<CruiseFlight, 'pos' | 'universalTime' | 'stats'>;
/** The return speed (m/s) under which a craft flies the small circuit. */
export const SLOW = 45;
/** Under this one (m/s) it is a glider: its wing carries it too far for a path of 3°. */
const GLIDER = 32;
const rad = Math.PI / 180,
  clamp = (v: number, low: number, high: number) => Math.min(high, Math.max(low, v));
/** Where the glide path meets the ground, metres behind the threshold. */
export const AIM = 180;
/** The widest cross-track (m) at which the landing of an aircraft that is not slow is prepared. */
export const LANDING_CORRIDOR = 250;
export interface ApproachShape {
  slow: boolean;
  /** Height (m) of the circuit, and the lowest a return can begin at. */
  height: number;
  floor: number;
  /** The glide path (degrees). */
  slope: number;
  /** The window the landing is prepared in: heights, and metres before the threshold. */
  low: number;
  high: number;
  near: number;
  far: number;
  /** Slowest (m/s) in it, and the largest cross-track (m). */
  least: number;
  corridor: number;
  /** Where the way round ends, metres before the threshold. */
  leg: number;
  /** The narrowest turn (m), and the shortest way round (m). */
  radius: number;
  shortest: number;
  /** So near its end (m) the way round is over and the centreline is flown. */
  end: number;
  /** Metres over which a distance from the line is flown off. */
  centring: number;
}
/**
 * The fastest return the approach can still slow down from: 1.3 × the slowest cruise speed at the 350 m
 * return altitude (the wing at 12°), and never under the cruise pilot's slowest. A return requested faster
 * (the cruise speed or the current speed) flies at this, so the final approach starts near its plan speed.
 */
export function approachSpeedLimit(f: Flown): number {
  return Math.max(SLOWEST, Math.round(1.3 * minimumCruiseSpeed(f, 350)));
}
/**
 * The speed (m/s) of the way home. One that is slow and no glider flies it a little under that limit: on a battery of a few
 * minutes the way at the limit costs a tenth more.
 */
export function returnSpeed(f: Flown, requested: number): number {
  const limit = approachSpeedLimit(f);
  return Math.min(requested, limit < SLOW && limit >= GLIDER ? 0.92 * limit : limit);
}
/** The circuit for a craft that returns at `speed` (m/s); `limit` is the fastest its approach allows. */
export function approachShape(f: Flown, speed = Infinity): ApproachShape {
  const limit = approachSpeedLimit(f),
    v = Math.min(speed, limit);
  if (limit >= SLOW)
    return {
      slow: false,
      height: 350,
      floor: 300,
      slope: 3,
      low: 300,
      high: 400,
      near: 5000,
      far: 10000,
      least: 40,
      corridor: LANDING_CORRIDOR,
      leg: 8850 + 46 * v,
      radius: 2500,
      shortest: 6000,
      end: 1200,
      centring: 1500
    };
  const slope = limit < GLIDER ? 2 : 3,
    height = Math.round(slope < 3 ? 90 : clamp(1.7 * limit, 60, 90)),
    glide = height / Math.tan(slope * rad) - AIM;
  return {
    slow: true,
    height,
    floor: Math.max(50, Math.round(height / 2)),
    slope,
    low: 0.5 * height,
    high: 1.5 * height,
    near: 0.85 * glide,
    far: glide + 45 * limit,
    least: 0.7 * limit,
    corridor: Math.max(40, 3 * limit),
    leg: glide + (slope < 3 ? 25 : 14) * limit,
    radius: Math.max(150, (1.15 * v ** 2) / (9.81 * Math.tan(18 * rad))),
    shortest: 15 * limit,
    end: 10 * limit,
    centring: 16 * limit
  };
}
