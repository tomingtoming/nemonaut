// When an orbit about the Moon leads home cheaply. The way home begins by leaving the Moon against its own
// motion, so what counts is the angle between the plane of the orbit and the direction the Moon moves in. Flown
// through the search of lunar-return.ts for circles at 15, 30 and 100 km and planes from 0° to 180°: up to 15°
// a return costs at most some 25 m/s more than the cheapest, at 20° it is still found, from about 30° hardly any is.
// The plane stands still while the Moon goes round the planet: an equatorial orbit is always open, any other
// twice in a month. Pure.
import * as T from 'three';
import {ascentPlane, orbitInclination} from './ascent-plane.js';
import {MOON, SUN, orbitShape, type Satellite} from './bodies.js';
import {bodyState} from './celestial.js';
const DEG = 180 / Math.PI;
/** Degrees off up to which the way home is as good as the best, is found, and beyond which none is. */
export const {good: HOMEWARD_GOOD, open: HOMEWARD_OPEN, shut: HOMEWARD_SHUT} = MOON.guide.homeward;
/** Degrees between the plane with this normal and the Moon's motion at a time. */
export const homewardAngle = (normal: T.Vector3, time: number, moon: Satellite = MOON): number =>
  // From a planet the way home waits for its window, whatever the plane (planet-transfer.ts).
  moon.parent === SUN.id
    ? 0
    : Math.asin(
        Math.min(1, Math.abs(bodyState(moon, time).velocity.normalize().dot(normal)) / (normal.length() || 1))
      ) * DEG;
/** Seconds from `time` until the way home is open; 0 while it is. */
export function homewardIn(normal: T.Vector3, time: number, moon: Satellite = MOON): number {
  const {period} = orbitShape(moon),
    step = period / 1440;
  for (let wait = 0; wait < period / 2; wait += step)
    if (homewardAngle(normal, time + wait, moon) <= moon.guide.homeward.open) return wait;
  return Infinity;
}
/** An orbit through the launch site: its inclination, on the southward heading or the northward one. */
export interface LaunchPlane {
  inclination: number;
  south: boolean;
}
/** Degrees clockwise from north a craft starts in for that plane, from a site in the direction `up`; NaN where none passes. */
export function launchHeading(up: T.Vector3, {inclination, south}: LaunchPlane): number {
  const across = Math.hypot(up.y, up.z) / up.length(),
    east = Math.cos(inclination / DEG) / Math.max(1e-9, across);
  if (Math.abs(east) > 1 + 1e-8) return NaN;
  const angle = Math.asin(Math.max(-1, Math.min(1, east))) * DEG;
  return south ? 180 - angle : (angle + 360) % 360;
}
/** The plane a heading (degrees) leads into. */
export function headingPlane(up: T.Vector3, heading: number): LaunchPlane {
  const across = Math.hypot(up.y, up.z) / up.length();
  return {
    inclination: Math.acos(Math.max(-1, Math.min(1, across * Math.sin(heading / DEG)))) * DEG,
    south: Math.cos(heading / DEG) < -1e-9
  };
}
/** Degrees: the least inclination an orbit over this site can have. */
export const leastInclination = (up: T.Vector3): number =>
  Math.abs(Math.asin(Math.max(-1, Math.min(1, up.x / up.length())))) * DEG;
/**
 * The orbit over the site that makes the way home cheap at `time`: the one nearest to the equator, prograde before
 * retrograde, whose plane the Moon's motion lies in or close to; the site's least inclination where that is so
 * already.
 */
export function homewardPlane(up: T.Vector3, time: number, moon: Satellite = MOON): LaunchPlane {
  let best: {plane: LaunchPlane; cost: number} | null = null;
  // Eastwards first: of equals the first stays.
  for (let turn = 0; turn < 360; turn++) {
    const plane = headingPlane(up, (90 + turn) % 360),
      off = homewardAngle(ascentPlane(up, plane.inclination, plane.south), time, moon),
      cost = plane.inclination + Math.max(0, off - moon.guide.homeward.good) * 100;
    if (!best || cost < best.cost - 1e-6) best = {plane, cost};
  }
  return best?.plane ?? {inclination: leastInclination(up), south: false};
}
/** The plane the craft flies in now. */
export const flownPlane = (r: T.Vector3, v: T.Vector3): LaunchPlane => {
  const inclination = orbitInclination(r, v) ?? 0;
  return {inclination, south: v.x < 0};
};
