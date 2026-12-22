// How long the automatic ascent still burns to raise the apoapsis, for its readouts: the burn is flown
// ahead in a plane, with the pitch law of ascent-prototype.ts (insert, 'raise'), falling mass and gravity,
// without air. The apoapsis rises at a changing rate, slowly at first and quickly at the end: dividing what
// is missing by the present rate gave a countdown that stood still for most of a minute. Pure.
import {
  APOAPSIS_LEAD,
  ASCENT_ACCELERATION_LIMIT,
  INSERTION_ACCELERATION_FLOOR,
  INSERTION_TIME_CONSTANT,
  LEAD_GAIN,
  LEAD_RANGE,
  timeToApsis
} from './ascent-prototype.js';
import {PLANET} from './planet.js';
export interface RaiseState {
  /** Distance from the planet's centre (m), climb rate and horizontal speed (m/s). */
  radius: number;
  vertical: number;
  horizontal: number;
  /** Thrust acceleration at full throttle now (m/s²) and the engines' exhaust speed (m/s). */
  acceleration: number;
  exhaust: number;
}
const {mu, radius: ground} = PLANET,
  RAD = Math.PI / 180,
  STEP = 1,
  LIMIT = 900;
/** Apoapsis altitude (m) of the orbit through this state; Infinity when it is open. */
function apoapsis(r: number, up: number, along: number): number {
  const energy = (up * up + along * along) / 2 - mu / r;
  if (energy >= 0) return Infinity;
  const a = -mu / (2 * energy),
    h = r * along;
  return a * (1 + Math.sqrt(Math.max(0, 1 - (h * h) / (mu * a)))) - ground;
}
function lead(r: number, up: number, along: number): number {
  const energy = (up * up + along * along) / 2 - mu / r,
    a = -mu / (2 * energy),
    h = r * along;
  return timeToApsis(
    {radius: r, vertical: up, energy, eccentricity: Math.sqrt(Math.max(0, 1 - (h * h) / (mu * a)))},
    false
  );
}
/** Seconds until the apoapsis reaches `target` (m), NaN when the burn does not get there. */
export function raiseTime(start: RaiseState, target: number): number {
  let {radius: r, vertical: up, horizontal: along} = start,
    /** Speed change spent: the mass falls with it. */
    spent = 0,
    height = apoapsis(r, up, along);
  if (height >= target) return 0;
  const orbital = Math.sqrt(mu / (target + ground));
  for (let time = 0; time < LIMIT; time += STEP) {
    const full = start.acceleration * Math.exp(spent / start.exhaust),
      cap = Math.min(full, ASCENT_ACCELERATION_LIMIT),
      gu = apoapsis(r, up + 1, along) - height,
      gt = apoapsis(r, up, along + 1) - height,
      path = Math.atan2(up, along),
      deficit = Math.max(1, orbital - along),
      wanted = Math.min(APOAPSIS_LEAD[1], Math.max(APOAPSIS_LEAD[0], deficit / cap / 2)),
      needed = (target - height) / deficit / Math.hypot(gu, gt),
      steepest = Math.atan2(gu, gt),
      lowest = needed >= 1 ? steepest : steepest - Math.acos(Math.max(-1, needed)),
      held = Math.min(
        path + LEAD_RANGE[1] * RAD,
        Math.max(
          path - LEAD_RANGE[0] * RAD,
          path + LEAD_GAIN * RAD * (wanted - (up > 0 ? lead(r, up, along) : 0))
        )
      ),
      pitch = Math.min(Math.max(held, lowest), Math.PI / 2),
      slope = gt * Math.cos(pitch) + gu * Math.sin(pitch),
      share = slope > 0 ? (target - height) / slope / (cap * INSERTION_TIME_CONSTANT) : 1,
      a = Math.max(Math.min(INSERTION_ACCELERATION_FLOOR, cap), Math.min(1, share) * cap);
    if (slope > 0 && (target - height) / slope <= a * STEP) return time + (target - height) / slope / a;
    up += (a * Math.sin(pitch) - mu / (r * r) + (along * along) / r) * STEP;
    along += (a * Math.cos(pitch) - (up * along) / r) * STEP;
    r += up * STEP;
    spent += a * STEP;
    height = apoapsis(r, up, along);
    if (!Number.isFinite(height) || r < ground) return NaN;
    if (height >= target) return time + STEP;
  }
  return NaN;
}
