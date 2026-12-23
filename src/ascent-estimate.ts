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
import {PLANET, atmosphere} from './planet.js';
import {turnPitch, type AscentOptions} from './ascent-options.js';
import type {BurnStage} from './burn-estimate.js';
import {PRIMARY_ROTATION_RATE} from './surface-frame.js';
export interface RaiseState {
  /** Distance from the planet's centre (m), climb rate and horizontal speed (m/s). */
  radius: number;
  vertical: number;
  horizontal: number;
  /** Thrust acceleration at full throttle now (m/s²) and the engines' exhaust speed (m/s). */
  acceleration: number;
  exhaust: number;
  /** The most acceleration the guidance commands (m/s²); absent: its own limit. */
  limit?: number;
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
      cap = Math.min(full, start.limit ?? ASCENT_ACCELERATION_LIMIT),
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
export interface AscentForecast {
  /** Whether the thrust the settings allow lifts the craft off the pad: 'hardly' when the air may take the rest. */
  lifts: 'yes' | 'hardly' | 'no';
  /** Δv (m/s) missing for the orbit at the least; 0 or less: this much is left over at the most. */
  missing: number;
}
/** What the thrust at sea level is of that in space, at the least of the engines there are. */
const SEA_LEVEL = 0.88;
/**
 * The climb from the pad flown ahead under these settings, in a plane and without air, and then the cheapest way
 * on to the orbit. It spends less than the real flight: what it finds missing is missing, what it finds left over
 * may still not do.
 */
export function ascentForecast(
  stages: readonly BurnStage[],
  options: AscentOptions,
  target: number
): AscentForecast {
  const {path, acceleration, throttle, dynamicPressure} = options,
    limit = acceleration.on ? acceleration.value * 9.81 : Infinity,
    share = throttle.on ? throttle.value / 100 : 1,
    top = path.on ? path.end * 1000 : 35000,
    turning = PRIMARY_ROTATION_RATE * ground,
    dt = 0.25;
  let r = ground,
    up = 0,
    along = turning,
    index = 0,
    spent = 0;
  const first = stages[0],
    weight = mu / r ** 2,
    pad = first ? first.acceleration * share : 0,
    lifts = Math.min(pad, limit) <= weight ? 'no' : pad * SEA_LEVEL <= weight ? 'hardly' : 'yes';
  if (lifts === 'no') return {lifts, missing: Infinity};
  for (let time = 0; time < LIMIT && r - ground < top && apoapsis(r, up, along) < target; time += dt) {
    const s = stages[index];
    if (!s) break;
    const full = s.acceleration * Math.exp(spent / s.exhaust),
      altitude = r - ground,
      pressure = (atmosphere(altitude).density * (up * up + (along - turning) ** 2)) / 2000,
      a = Math.min(
        full * share,
        limit,
        dynamicPressure.on ? full * Math.max(0.02, (1 - pressure / dynamicPressure.value) / 0.05) : Infinity
      ),
      pitch = turnPitch(altitude, path) * RAD;
    up += (a * Math.sin(pitch) - mu / (r * r) + (along * along) / r) * dt;
    along += (a * Math.cos(pitch) - (up * along) / r) * dt;
    r += up * dt;
    spent += a * dt;
    if (spent >= s.dv) {
      index++;
      spent = 0;
    }
    if (r < ground - 1) return {lifts, missing: Infinity};
  }
  const left = stages.slice(index).reduce((sum, s) => sum + s.dv, 0) - spent,
    end = ground + target,
    // By energy alone: to the orbit's speed at its height, or without the circularisation just up there.
    wanted = 2 * mu * (1 / r - 1 / end) + (options.circularize ? mu / end : 0);
  return {
    lifts,
    missing: Math.sqrt(Math.max(0, wanted)) - Math.hypot(up, along) - left
  };
}
