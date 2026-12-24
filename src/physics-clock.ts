import {bodyById, satelliteById} from './bodies.js';
import {named} from './body-names.js';
import {coastSurfaceMargin, type CoastMarginVessel} from './coast-flight.js';
import {groundHeight, highestGround} from './terrain.js';

export interface PhysicsClockFlight extends CoastMarginVessel {
  crashed?: boolean;
  landed?: boolean;
  universalTime: number;
  orbit?: Pick<import('./celestial.js').OrbitState, 'bodyId' | 'periapsis' | 'vertical' | 'altitude'> | null;
  maneuver?: {complete?: boolean; universalTime: number} | null;
  transferGuide?: {firstBurnTime: number | null; startTime: number} | null;
}
export interface PhysicsClockLimits {
  step?: number;
  maxSteps?: number;
}
export interface PhysicsClockAdvance {
  steps: number;
  advanced: number;
  limited: boolean;
  effectiveRate: number;
}
export type PhysicsClockStep = (step: number) => boolean | void;

/** What stops physical warp for a craft on the ground. */
export const LANDED = '着地';
/** What stops physical warp for a craft that is about to brake for a moon's ground. */
export const LUNAR_BRAKING = 'モナカ降下の減速準備';
// Frame scheduling only: simulated time advances exclusively through step().
// Overload discards wall-clock demand, never integrates a larger physics step.
// `burns` false: the caller deals with planned burns itself (burn-courtesy.ts, warp-refusal.ts).
export function physicalWarpStop(flight: PhysicsClockFlight, input = false, burns = true): string {
  if (input) return '操縦入力';
  if (flight.crashed) return '機体損傷';
  if (flight.landed) return LANDED;
  const orbit = flight.orbit;
  // Physical warp still integrates collisions, but must return control before
  // a lunar landing needs braking. Use the same speed/thrust margin as coast.
  if (
    orbit &&
    satelliteById(orbit.bodyId) &&
    orbit.vertical < -5 &&
    orbit.periapsis < 1000 + highestGround({id: orbit.bodyId}) &&
    orbit.altitude - groundHeight(flight.pos, flight.universalTime, bodyById(orbit.bodyId)) <=
      coastSurfaceMargin(flight, true)
  )
    return named(LUNAR_BRAKING, orbit.bodyId);
  if (!burns) return '';
  const node = flight.maneuver;
  if (node && !node.complete && node.universalTime - flight.universalTime <= 60) return '予定噴射の直前';
  const transfer = flight.transferGuide;
  if (transfer && transfer.firstBurnTime === null && transfer.startTime - flight.universalTime <= 15)
    return 'モナカ遷移噴射の直前';
  return '';
}
export class PhysicsClock {
  declare maxSteps: number;
  declare remainder: number;
  declare step: number;
  constructor({step = 1 / 120, maxSteps = 64}: PhysicsClockLimits = {}) {
    if (!Number.isFinite(step) || step <= 0 || !Number.isInteger(maxSteps) || maxSteps < 1)
      throw Error('Invalid physics clock limits');
    this.step = step;
    this.maxSteps = maxSteps;
    this.remainder = 0;
  }
  reset(): void {
    this.remainder = 0;
  }
  advance(elapsed: number, rate: number, step: PhysicsClockStep): PhysicsClockAdvance {
    if (
      !Number.isFinite(elapsed) ||
      elapsed < 0 ||
      !Number.isFinite(rate) ||
      rate < 1 ||
      typeof step !== 'function'
    )
      throw Error('Invalid physics clock input');
    const requested = this.remainder + elapsed * rate;
    if (!Number.isFinite(requested)) throw Error('Physics clock demand overflow');
    const count = Math.min(this.maxSteps, Math.floor((requested + this.step * 1e-9) / this.step));
    let completed = 0;
    for (; completed < count; completed++)
      if (step(this.step) === false) {
        completed++;
        break;
      }
    const advanced = completed * this.step,
      remaining = Math.max(0, requested - advanced);
    const limited = remaining >= this.step;
    // Keep substep precision, but do not bank a long catch-up after overload or stop.
    this.remainder = limited ? remaining % this.step : remaining;
    return {steps: completed, advanced, limited, effectiveRate: elapsed > 0 ? advanced / elapsed : 0};
  }
}
