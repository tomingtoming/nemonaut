// What the automatic return will take, before it is asked for: how long it flies, and whether an electric craft gets there
// before its electricity ends, or any craft before the Sun is down. An estimate: level flight and the glide down at the forces
// of the approach plan (landing-trim.ts), the panels as they lie now under a Sun that moves on. Pure: no DOM.
import {bodyAltitude, bodyGravity, bodyUp, sunward} from './celestial.js';
import {spec} from './catalog.js';
import {isElectric, motorThrust, RESERVE} from './electric-motor.js';
import {generatorOf} from './grain-power.js';
import {trimForces} from './landing-trim.js';
import {atmosphere} from './planet.js';
import {powerTotals} from './power.js';
import {usesTankPropellant} from './resources.js';
import {fixedToInertial, inertialToFixed} from './surface-frame.js';
import {ReturnPilot, returnReadiness} from './runway-return-pilot.js';
import type {Flight} from './core.js';
export interface HomeForecast {
  /** Seconds of flight to the runway. */
  seconds: number;
  /** '' or what is in the way of it. */
  warning: string;
}
/** Seconds between two points at which electricity and Sun are looked at. */
const STEP = 15,
  /** The share of what level flight takes on which it still gets home. */
  ENOUGH = 0.7;
export const aboutMinutes = (seconds: number): string => '約' + Math.max(1, Math.round(seconds / 60)) + '分';
/** Nothing but electricity drives it. */
const onElectricity = (f: Flight): boolean =>
  f.parts.some(p => isElectric(p)) && f.parts.every(p => !usesTankPropellant(p));
/** What the motors draw (EC/s) at `speed` on a path of `slope` degrees, the elevators at neutral: close enough, and soon done. */
function drawAt(f: Flight, speed: number, slope: number): number {
  const {density, soundSpeed} = atmosphere(bodyAltitude(f.pos, f.universalTime)),
    gravity = bodyGravity(f.pos, f.universalTime).length(),
    at = (alpha: number) => trimForces(f, {speed, alpha, pitchCommand: 0, density, gravity, slope});
  let low = -6,
    high = 12;
  for (let i = 0; i < 9; i++) {
    const middle = (low + high) / 2;
    if (at(middle).liftError < 0) low = middle;
    else high = middle;
  }
  const throttle = Math.min(1, Math.max(0, at(high).throttle));
  return f.parts
    .filter(p => isElectric(p) && f.active.has(p.id))
    .reduce((sum, p) => sum + motorThrust(p, throttle, {density, airspeed: speed, soundSpeed}).draw, 0);
}
/** Null where the return cannot be asked for now. */
export function homeForecast(f: Flight, speed: number, end: '09' | '27'): HomeForecast | null {
  if (returnReadiness(f, speed, end)) return null;
  const pilot = new ReturnPilot(f, {speed, end}),
    seconds = pilot.timeLeft();
  if (seconds === null || !Number.isFinite(seconds)) return null;
  const now = f.universalTime,
    place = inertialToFixed(f.pos, now),
    /** The sine of the Sun's height over the horizon after `t` seconds. */
    height = (t: number): number => {
      const at = fixedToInertial(place, now + t);
      return bodyUp(at, now + t).dot(sunward(at, now + t));
    },
    high = height(0);
  if (onElectricity(f) && !generatorOf(f)) {
    const {stored, capacity} = powerTotals(f.parts, f.charge),
      {slope} = pilot.shape,
      rated = f.parts.reduce((sum, p) => sum + (spec(p).solarPower ?? 0), 0),
      made = f.telemetry.power?.generation ?? 0,
      // Level, then down to the height of the circuit, then the final approach, a fifth slower.
      fall = Math.tan((slope * Math.PI) / 180) * pilot.speed,
      final = pilot.shape.height / (0.8 * fall),
      down = final + Math.max(0, bodyAltitude(f.pos, now) - pilot.shape.height) / fall,
      level = drawAt(f, pilot.speed, 0),
      gliding = drawAt(f, pilot.speed, -slope),
      landing = drawAt(f, 0.8 * pilot.speed, -slope);
    let left = stored - RESERVE * capacity;
    for (let t = 0; t < seconds; t += STEP) {
      const sun = rated && high > 0.05 ? Math.min(rated, (made * Math.max(0, height(t))) / high) : 0;
      const need = t < seconds - down ? level : t < seconds - final ? gliding : landing;
      left = Math.min((1 - RESERVE) * capacity, left + (sun - need) * STEP);
      // (A little short of it a craft on sunlight flies on, and gives up some height for it.)
      if (left <= 0 && sun < ENOUGH * need)
        return {seconds, warning: `着く前に電気が切れそうです（${aboutMinutes(t)}後）`};
      left = Math.max(0, left);
    }
  }
  if (high > 0)
    for (let t = STEP; t < seconds; t += STEP)
      if (height(t) <= 0) return {seconds, warning: `着く前に日が沈みます（${aboutMinutes(t)}後）`};
  return {seconds, warning: ''};
}
/** The same in a few words: 「約9分」, 「約30分 · 着く前に日が沈みます（約20分後）」. */
export const forecastText = ({seconds, warning}: HomeForecast): string =>
  aboutMinutes(seconds) + (warning && ' · ' + warning);
