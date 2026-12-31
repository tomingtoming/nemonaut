// By hand under light: how long until a craft that runs at a world has to turn over and brake, so as not to shoot past it.
// Reckoned along the straight way between the two, with all the thrust its drives have. Pure.
import {circlingBodies, SUN, type OrbitingBody} from './bodies.js';
import {bodyState} from './celestial.js';
import {centerOfMass} from './center-of-mass.js';
import {turnSeconds} from './chain-flight.js';
import type {Flight} from './core.js';
import {worldTarget} from './world-target.js';
import {pushesWithLight} from './light-drive.js';
import {engineMaxThrust} from './resources.js';

/** Slower than this (m/s) against a world it is ordinary flying. */
const FAST = 5000;
/** The world a player goes to counts as run at when it lies this near (rad) ahead; any other when the way leads into its sphere. */
const AHEAD = 0.1;
export interface Turnover {
  body: OrbitingBody;
  /** Seconds until the last moment to begin the turn; negative: past it. */
  left: number;
  /** All the thrust there is no longer stops it there. */
  past: boolean;
  /** The way leads into the world itself. */
  hits: boolean;
}
const worlds: readonly OrbitingBody[] = circlingBodies(SUN).flatMap(p => [p, ...circlingBodies(p)]);
/** Null while it runs at nothing, or brakes well enough already. */
export function turnover(f: Flight): Turnover | null {
  const thrust = f.parts.filter(pushesWithLight).reduce((sum, p) => sum + engineMaxThrust(p), 0);
  if (!thrust || f.landed || f.crashed) return null;
  const at = centerOfMass(f),
    most = thrust / f.stats.mass,
    turn = Math.max(30, turnSeconds(f)),
    goal = worldTarget(f);
  let found: Turnover | null = null,
    nearest = Infinity;
  for (const body of worlds) {
    const there = bodyState(body, f.universalTime),
      off = there.position.clone().sub(at),
      // (To where one would stop beside it.)
      far = off.length() - 3 * body.radius,
      speed = f.vel.clone().sub(there.velocity),
      closing = speed.dot(off) / off.length();
    if (closing < FAST || far <= 0) continue;
    const angle = speed.angleTo(off),
      aside = off.length() * Math.sin(angle);
    if (body.id === goal?.id ? angle > AHEAD : aside > Math.max(body.sphereOfInfluence, 10 * body.radius))
      continue;
    if (body.id !== goal?.id && far > nearest) continue;
    const pushing = (f.telemetry.engineForce?.dot(off) ?? 0) / off.length() / f.stats.mass,
      needs = closing ** 2 / (2 * far);
    if (pushing < 0 && -pushing > 0.8 * needs) continue;
    // After t more seconds as now, `turn` without thrust, and then all of it: v²/2a + v·turn + way so far = far.
    const now = Math.max(0, pushing),
      v = closing,
      a = (now * now) / (2 * most) + now / 2,
      b = (v * now) / most + now * turn + v,
      c = (v * v) / (2 * most) + v * turn - far,
      left = a > 1e-9 ? (-b + Math.sqrt(Math.max(0, b * b - 4 * a * c))) / (2 * a) : -c / b;
    found = {
      ...{body, left, past: needs > most * 1.02},
      hits: aside < body.radius + body.atmosphereTop
    };
    nearest = body.id === goal?.id ? -1 : far;
    if (body.id === goal?.id) break;
  }
  return found;
}
/** Seconds before it at which it is told, and at which fast time stops once. */
export const TOLD = 600,
  STOPS = 60;
/** What the player is told; null while there is time. */
export function turnoverWords(t: Turnover | null, until: (seconds: number) => string): string | null {
  if (!t || t.left > TOLD) return null;
  const {name} = t.body;
  if (t.past)
    return (
      name +
      (t.hits
        ? 'の手前ではもう止まれません。ぶつかる道すじです。横へ噴いてよける'
        : 'の手前ではもう止まれません。通りすぎます')
    );
  return t.left > 0
    ? name + 'の手前で止まるには、うしろ向きになって減速を始めるまで あと ' + until(t.left)
    : name + 'の手前で止まるには、いますぐうしろ向きになって、光子ドライブを全開に';
}
/** The one stop of fast time before it, as before a burn (burn-courtesy.ts). */
export class TurnoverStop {
  private readonly made = new WeakMap<object, string>();
  /** Seconds that fast time may still pass. */
  budget(f: object, t: Turnover | null): number {
    if (!t) this.made.delete(f);
    return !t || this.made.get(f) === t.body.id ? Infinity : Math.max(0, t.left - STOPS);
  }
  announce(f: object, t: Turnover | null): void {
    if (t && t.left <= STOPS + 1) this.made.set(f, t.body.id);
  }
}
