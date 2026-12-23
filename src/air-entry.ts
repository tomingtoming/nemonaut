// The way back into the air from an orbit or from the Moon, seen from above it: when the craft gets there, the
// one stop fast time makes before it, and the attitude the craft should have by then. Pure: the frame loop
// applies the stop, the guide (flight-guide.ts) says what to do.
import type {OrbitState} from './celestial.js';
import {radiusPassTimes} from './orbit-plan.js';
/** Seconds before the air at which fast time stops once, at the least; and at the most. */
export const AIR_LEAD = 90;
const AIR_MOST = 240,
  /** Seconds to see that time runs normally again, read the line and find the button. */
  NOTICE = 45;
/**
 * The same for a craft that needs `turn` seconds for half a turn on its wheels: a small capsule 20, a long
 * stack more than two minutes. The one lead of the stop and of the button that warps there (next-moment.ts).
 */
export const airLead = (turn: number): number =>
  Math.round(Math.min(AIR_MOST, Math.max(AIR_LEAD, NOTICE + turn)) / 5) * 5;
/** Slower than this (m/s) at the top of the air, a hop comes down cool: there is nothing to prepare. */
const HOT = 1500;
/** Two times of the same pass differ by less than this (s). */
const SAME_PASS = 600;
export interface AirEntry {
  /** Seconds until the craft is in the air. */
  wait: number;
  /** Its speed there (m/s). */
  speed: number;
}
type Falling = Pick<OrbitState, 'altitude' | 'periapsis' | 'energy'> & Parameters<typeof radiusPassTimes>[0];
/** Seconds until an open path on its way in comes down to `radius`; undefined on its way out. */
function openWait(o: Falling, radius: number): number | undefined {
  const e = o.eccentricity,
    mu = o.body?.mu ?? 0,
    out = Math.acos(Math.min(1, Math.max(-1, (o.p / o.radius - 1) / e))),
    at = Math.acos(Math.min(1, Math.max(-1, (o.p / radius - 1) / e)));
  if (o.vertical >= 0 || !(e > 1.000001)) return undefined;
  const mean = (nu: number) => {
    const h = 2 * Math.atanh(Math.sqrt((e - 1) / (e + 1)) * Math.tan(nu / 2));
    return e * Math.sinh(h) - h;
  };
  return (mean(out) - mean(at)) * Math.sqrt((o.p / (e * e - 1)) ** 3 / mu);
}
/** The next fast pass into the air of the body this orbit goes round; null when it stays above, or is in it. */
export function airEntry(o: Falling): AirEntry | null {
  const top = o.body?.atmosphereTop ?? 0;
  if (!o.body || !(top > 0) || o.altitude <= top || o.periapsis >= top) return null;
  const radius = o.body.radius + top,
    wait = o.energy < 0 ? radiusPassTimes(o, radius)?.descending : openWait(o, radius),
    speed = Math.sqrt(Math.max(0, 2 * (o.energy + o.body.mu / radius)));
  return wait === undefined || speed < HOT ? null : {wait, speed};
}
/** The stop before the air: once for each pass, as before a burn (burn-courtesy.ts). */
export class AirStop {
  private readonly made = new WeakMap<object, number>();
  /** Seconds that fast time may still pass; 0 when the stop is due, Infinity when none is ahead. */
  budget(f: {universalTime: number}, entry: AirEntry | null, lead = AIR_LEAD): number {
    if (!entry) return Infinity;
    const known = this.made.get(f);
    return known !== undefined && Math.abs(f.universalTime + entry.wait - known) < SAME_PASS
      ? Infinity
      : Math.max(0, entry.wait - lead);
  }
  /** The stop was made, or the craft came this near at 1×. */
  announce(f: {universalTime: number}, entry: AirEntry | null, lead = AIR_LEAD): void {
    if (entry && entry.wait <= lead + 1) this.made.set(f, f.universalTime + entry.wait);
  }
}
