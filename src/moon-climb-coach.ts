// The way up from the Moon in the words of the coach (climb-coach.ts), from the guidance the automatic ascent
// flies by (moon-climb-guide.ts). Remembers what the guidance worked out for one climb. No DOM.
import * as T from 'three';
import {MOON_CLIMB, IGNITION_NOW, type ClimbPhase, type Guided} from './climb-coach.js';
import {MOON} from './bodies.js';
import {bodyUp} from './celestial.js';
import type {Flight} from './core.js';
import {compassHeading} from './navigation.js';
import {meantOrbit, onMoon, type MeantOrbit} from './lunar-launch.js';
import {lunarLaunchSettings} from './lunar-launch-settings.js';
import {moonClimbGuide, type MoonClimbGuide} from './moon-climb-guide.js';
/** The share of the height aimed at, at the Moon 6 km, that the lowest point may stay under it. */
const ROUND_ENOUGH = 6 / 30,
  /** After the burn at the top: an orbit this high (m) with this little Δv (m/s) left to the circle. */
  safeLow = (moon: typeof MOON) => moon.guide.ascent.least,
  NEARLY = 9;
const DEG = 180 / Math.PI;
interface Climb {
  end: MoonClimbGuide['end'];
  orbit: MeantOrbit;
  orbitAt: number;
  at: number;
  burning: boolean;
  burnt: boolean;
  course: number;
  guided: Guided | null;
}
const climbs = new WeakMap<Flight, Climb>();
/** Forgets the climb: the craft stands on the ground again, or is in orbit. */
export const endMoonClimb = (f: Flight): void => void climbs.delete(f);
/** What the climb from the Moon wants now; null when it has no answer (no engine, no orbit from here). */
export function moonClimb(f: Flight, thrusting: boolean): Guided | null {
  const moon = onMoon(f) ?? MOON;
  let climb = climbs.get(f);
  if (climb && climb.at === f.universalTime) return climb.guided;
  try {
    const now = f.universalTime;
    if (!climb) {
      const orbit = meantOrbit(f, lunarLaunchSettings(f, moon));
      climb = {
        end: null,
        orbit,
        orbitAt: now,
        at: now,
        burning: false,
        burnt: false,
        course: orbit.heading,
        guided: null
      };
      climbs.set(f, climb);
    } else if (now - climb.orbitAt >= 1) {
      // Once it moves over the ground the plane is the one the pilot flies in.
      const orbit = meantOrbit(f, lunarLaunchSettings(f, moon));
      if (!Number.isFinite(orbit.heading) || f.landed) climb.orbit = orbit;
      climb.orbitAt = now;
    }
    climb.at = now;
    const g = moonClimbGuide(f, climb.orbit, climb.end, moon);
    if (!g) return (climb.guided = null);
    climb.end = g.end;
    const up = bodyUp(f.pos, now, moon),
      tilt = g.direction.angleTo(up) * DEG,
      heading = tilt > 1 ? compassHeading(g.direction, f.pos, now) : null;
    if (heading !== null) climb.course = heading;
    climb.burning = thrusting && (climb.burning || g.act === 'circularise');
    climb.burnt ||= climb.burning;
    const low = f.orbit?.periapsis ?? 0,
      due = g.act === 'circularise' || g.endsIn <= IGNITION_NOW,
      phase: ClimbPhase =
        g.act === 'rise'
          ? 'up'
          : g.act === 'climb'
            ? 'turn'
            : climb.burning
              ? 'insert'
              : thrusting
                ? 'cut'
                : due
                  ? 'light'
                  : 'coast',
      push = (f.telemetry.engineForce?.length() ?? 0) / f.stats.mass;
    return (climb.guided = {
      phase,
      // Late in the climb the guidance dips under the horizon to spend height it has too much of. A hand that
      // stays level there ends a little higher; it is never told to point at the ground.
      tilt: Math.min(90, tilt),
      course: Number.isFinite(climb.course) ? climb.course : MOON_CLIMB.course,
      ignitionIn:
        phase === 'coast' || phase === 'cut' ? (Number.isFinite(g.endsIn) ? g.endsIn : Infinity) : 0,
      left: g.deltaV,
      time: push > 0.1 ? g.deltaV / push : Infinity,
      // A few kilometres out of round is an orbit all the same: a hand need not chase the last of it.
      done:
        g.act === 'done' ||
        low >= climb.orbit.altitude - Math.min(6000, ROUND_ENOUGH * moon.guide.ascent.usual) ||
        (climb.burnt && !thrusting && low >= safeLow(moon) && g.deltaV < NEARLY)
    });
  } catch {
    if (climb) climb.guided = null;
    return null;
  }
}
