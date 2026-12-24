// The numbers of the orbit rows beside the navball (flight-readouts.ts): apoapsis and periapsis with the
// time to each, inclination, period, eccentricity. Pure: no DOM, no state.
import {orbitInclination} from './ascent-plane.js';
import {apsisPlan, formatDuration} from './orbit-plan.js';
import type {OrbitState} from './celestial.js';

/** Height with its unit: whole metres below 10 km, kilometres with one decimal from there. */
export function formatAltitude(metres: number): readonly [value: string, unit: string] {
  if (!Number.isFinite(metres)) return [metres > 0 ? '∞' : '—', ''];
  if (Math.abs(metres) < 9999.5) return [String(Math.round(metres) || 0), 'm'];
  // Between the planets: millions of kilometres.
  if (Math.abs(metres) >= 1e9) return [(metres / 1e9).toFixed(Math.abs(metres) < 1e10 ? 3 : 2), 'Gm'];
  return [(metres / 1000).toFixed(1), 'km'];
}
/** A distance between craft, everywhere it is read: tenths of a metre up to 1 km, metres up to 10 km, then km. */
export function formatDistance(metres: number): string {
  return Math.abs(metres) < 999.95 ? metres.toFixed(1) + ' m' : formatAltitude(metres).join(' ').trim();
}
/** A rounded number without a negative zero ("-0"). */
export function formatFixed(value: number, digits: number): string {
  const text = value.toFixed(digits);
  return Number(text) === 0 ? (0).toFixed(digits) : text;
}
type ImpactOrbit = Pick<OrbitState, 'energy' | 'eccentricity' | 'radius' | 'vertical' | 'periapsis'> & {
  body: {radius: number; mu: number};
};
/**
 * Seconds until a path that dips under the surface comes down to sea level: two-body, without drag and
 * terrain. Null for a path that stays above the surface.
 */
export function timeToSurface(o: ImpactOrbit): number | null {
  const {radius, mu} = o.body,
    e = o.eccentricity;
  if (o.periapsis >= 0 || o.energy >= 0 || e <= 0 || o.radius <= radius) return null;
  const a = -mu / (2 * o.energy),
    now = Math.atan2((o.radius * o.vertical) / (e * Math.sqrt(mu * a)), (1 - o.radius / a) / e),
    down = 2 * Math.PI - Math.acos(Math.max(-1, Math.min(1, (1 - radius / a) / e))),
    mean = (E: number) => E - e * Math.sin(E),
    turn = 2 * Math.PI,
    angle = (((mean(down) - mean(now)) % turn) + turn) % turn;
  return angle / Math.sqrt(mu / a ** 3);
}
export interface OrbitReadout {
  apoapsis: string;
  toApoapsis: string;
  periapsis: string;
  /** The fourth row counts to the surface instead of a periapsis that lies under it. */
  toSurface: boolean;
  toPeriapsis: string;
  inclination: string;
  period: string;
  eccentricity: string;
}
/**
 * The time to the ground as it is shown. Falling through air, the path without drag is only the least it can
 * take (and far too little under a parachute): it is given as that, and under an open parachute the present
 * rate of descent counts instead. `known`: the seconds the automatic landing reckons with, which say it best.
 */
export function groundTime(o: OrbitState, chute: 'open' | 'reefed' | '' = '', known?: number): string {
  if (known !== undefined) return '約' + formatDuration(known);
  const seconds = timeToSurface(o);
  if (seconds === null) return NONE;
  const air = o.vertical < 0 && o.radius - o.body.radius < (o.body.atmosphereTop ?? 0);
  if (!air) return formatDuration(seconds);
  const steady = (o.radius - o.body.radius) / -o.vertical;
  if (chute === 'open') return '約' + formatDuration(steady);
  return formatDuration(chute ? Math.max(seconds, steady) : seconds) + '以上';
}
const NONE = '—';
export function orbitReadout(
  o: OrbitState,
  onGround: boolean,
  chute: 'open' | 'reefed' | '' = '',
  touchdownIn?: number
): OrbitReadout {
  const plan = apsisPlan(o),
    height = (metres: number) => formatAltitude(metres).join(' ').trim(),
    time = (seconds: number | null | undefined) =>
      onGround || typeof seconds !== 'number' ? NONE : formatDuration(seconds),
    toSurface = o.periapsis < 0 && o.energy < 0,
    inclination = orbitInclination(o.r, o.relativeVelocity);
  return {
    apoapsis: height(o.energy < 0 ? o.apoapsis : Infinity),
    // Past the top of an arc that ends in the ground there is no next apoapsis to count to.
    toApoapsis: !onGround && toSurface && o.vertical <= 0 ? '通過' : time(plan.apoapsis?.time),
    periapsis: height(o.periapsis),
    toSurface: toSurface && !onGround,
    toPeriapsis: toSurface && !onGround ? groundTime(o, chute, touchdownIn) : time(plan.periapsis?.time),
    inclination: inclination === null ? NONE : formatFixed(inclination, 1) + '°',
    period: toSurface || o.energy >= 0 ? NONE : formatDuration(o.period),
    eccentricity: Number.isFinite(o.eccentricity) ? o.eccentricity.toFixed(4) : NONE
  };
}
