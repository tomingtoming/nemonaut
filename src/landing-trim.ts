// Longitudinal trim for the approach: the steady speed, angle of attack, elevator and throttle on a
// 3° descent, searched over speed. An estimate, not an admission or safety guarantee.
import * as T from 'three';
import {PARTS} from './catalog.js';
import {partRotation, partCenter, aeroPoint, surfaceForce, controlDeflection} from './aero.js';
import {engineMaxThrust, fuelNetworks, thrustLapse, thrustMachFactor} from './resources.js';
import {bodyDrag, type BodyAerodynamics} from './body-drag.js';
import {wingAspects} from './wing-aspect.js';
import {AOA_LIMIT, mainWings, wingAngleOfAttack} from './aoa-protection.js';
import type {ControlPart} from './aero.js';
import type {ResourcePart, EngineSet} from './resources.js';
export interface LandingTrimFlight {
  bodyAerodynamics: BodyAerodynamics;
  parts: readonly (ControlPart & ResourcePart)[];
  stats: {mass: number; com: T.Vector3};
  fuel: ReadonlyMap<string, number>;
  active: EngineSet;
  /** Aspect ratio of each wing part's lifting surface, where the caller keeps it (wing-aspect.ts). */
  wingAspect?: ReadonlyMap<string, number>;
}
export interface TrimAir {
  density?: number;
  gravity?: number;
}
export interface TrimPoint extends TrimAir {
  speed: number;
  alpha: number;
  slope?: number;
}
export interface TrimForces {
  speed: number;
  alpha: number;
  pitchCommand: number;
  throttle: number;
  stalled: boolean;
  liftError: number;
  pitchTorque: number;
}
export interface LandingPlan extends TrimForces {
  minimumSample: number;
  density: number;
  gravity: number;
  mass: number;
}
const rad = Math.PI / 180;
export function planLandingTrim(
  f: LandingTrimFlight,
  {density = 1.225, gravity = 9.81}: TrimAir = {}
): LandingPlan | null {
  // Bounded diagnostic search with 20% elevator travel held in reserve by
  // landingTrim. The additional speed margin is a candidate for flight testing.
  // Start just under the craft's own stall (lift of its level surfaces at CL 1.18), on the 2 m/s grid:
  // the lowest speed with a trim is the craft's, not a fixed floor.
  let area = 0;
  for (const p of f.parts) {
    const wing = PARTS[p.type].wing;
    if (wing) area += wing * new T.Vector3(0, 0, 1).applyQuaternion(partRotation(p)).y ** 2;
  }
  const stall = Math.sqrt((2 * f.stats.mass * gravity) / (density * Math.max(area, 1e-6) * 1.18)),
    first = Math.min(160, Math.max(20, 2 * Math.floor((0.9 * stall) / 2)));
  for (let speed = first; speed <= 160; speed += 2) {
    if (!landingTrim(f, {speed, density, gravity})) continue;
    const selected = landingTrim(f, {speed: speed * 1.05, density, gravity});
    // The approach leaves the flare room under the angle-of-attack protection: its main wing flies at
    // most APPROACH_WING_ALPHA, about the 1.23 times the stall speed of an airliner's reference speed.
    if (selected && approachWingAlpha(f, selected.alpha) <= APPROACH_WING_ALPHA)
      return {...selected, minimumSample: speed, density, gravity, mass: f.stats.mass};
  }
  return null;
}
/** The highest angle of attack (rad) the approach plan lets the main wing fly at: 2° under the protection limit. */
export const APPROACH_WING_ALPHA = AOA_LIMIT - 2 * rad;
/** The main wing's angle of attack (rad) at the body angle of attack `alpha` (degrees) of a trim. */
function approachWingAlpha(f: LandingTrimFlight, alpha: number): number {
  const wings = mainWings(f.parts);
  if (!wings.length) return -Infinity;
  return wingAngleOfAttack(wings, new T.Vector3(0, -Math.sin(alpha * rad), Math.cos(alpha * rad)));
}
export function trimForces(
  f: LandingTrimFlight,
  {
    speed,
    alpha,
    pitchCommand,
    density = 1.225,
    gravity = 9.81,
    slope = -3
  }: TrimPoint & {pitchCommand: number}
): TrimForces {
  const flow = new T.Vector3(0, -Math.sin(alpha * rad), Math.cos(alpha * rad)),
    velocity = flow.clone().multiplyScalar(speed);
  const pitch = (alpha + slope) * rad,
    up = new T.Vector3(0, Math.cos(pitch), Math.sin(pitch));
  // The air-breathing engines that can fire, with their thrust at full throttle.
  const engines: {id: string; force: T.Vector3; torque: T.Vector3}[] = [];
  for (const group of fuelNetworks(f.parts).groups) {
    if (!group.tanks.some(p => (f.fuel.get(p.id) || 0) > 0)) continue;
    for (const p of group.engines) {
      if (PARTS[p.type].thrustMedium !== 'air' || !f.active.has(p.id)) continue;
      const engine = new T.Vector3(0, 1, 0)
        .applyQuaternion(partRotation(p))
        // A turbofan's thrust falls with Mach even on the approach (resources.ts thrustMachFactor): take it at
        // the speed of sound of air near the ground.
        .multiplyScalar(
          (engineMaxThrust(p) *
            thrustLapse(p.type, speed) *
            thrustMachFactor(p.type, speed / 340) *
            density) /
            1.225
        );
      engines.push({id: p.id, force: engine, torque: partCenter(p).sub(f.stats.com).cross(engine)});
    }
  }
  const thrust = engines.reduce((sum, e) => sum.add(e.force), new T.Vector3()),
    thrustTorque = engines.reduce((sum, e) => sum.add(e.torque), new T.Vector3()),
    available = thrust.dot(flow);
  // Approach speeds stay far below Mach 0.6, where drag does not depend on the Mach number: Mach 0
  // (an infinite speed of sound) is exact there. Firing engines have no base drag behind them: take
  // the drag with them firing, and idle if the approach then needs no thrust.
  const drag = (firing: boolean): T.Vector3 => {
    f.bodyAerodynamics.burning(new Map(firing ? engines.map(e => [e.id, 1]) : []));
    return bodyDrag(f.bodyAerodynamics, new T.Quaternion(), velocity, density, Infinity).force;
  };
  const balance = (force: T.Vector3): number =>
    available > 0 ? (f.stats.mass * gravity * Math.sin(slope * rad) - force.dot(flow)) / available : Infinity;
  const torque = new T.Vector3();
  let stalled = false;
  // The flight keeps its surfaces' aspect ratios; a bare part list is grouped here.
  const aspects = f.wingAspect ?? wingAspects(f.parts);
  const wings = new T.Vector3();
  for (const p of f.parts) {
    if (!PARTS[p.type].wing) continue;
    const a = surfaceForce(
      p,
      partRotation(p),
      velocity,
      density,
      Infinity,
      controlDeflection(p, f.stats.com, {pitch: pitchCommand}),
      aspects.get(p.id)
    );
    wings.add(a.force);
    torque.add(aeroPoint(p).sub(f.stats.com).cross(a.force));
    stalled ||= a.stalled;
  }
  let force = drag(true).add(wings),
    throttle = balance(force);
  if (!(throttle > 0)) {
    force = drag(false).add(wings);
    throttle = balance(force);
  }
  force.addScaledVector(thrust, throttle);
  torque.addScaledVector(thrustTorque, throttle);
  return {
    speed,
    alpha,
    pitchCommand,
    throttle,
    stalled,
    liftError: force.dot(up) - f.stats.mass * gravity,
    pitchTorque: torque.x
  };
}
function pitchTrim(f: LandingTrimFlight, options: TrimPoint): TrimForces | null {
  let lo = -0.8,
    hi = 0.8,
    left = trimForces(f, {...options, pitchCommand: lo}),
    right = trimForces(f, {...options, pitchCommand: hi});
  if (!Number.isFinite(left.pitchTorque) || left.pitchTorque * right.pitchTorque > 0) return null;
  for (let i = 0; i < 25; i++) {
    const mid = (lo + hi) / 2,
      value = trimForces(f, {...options, pitchCommand: mid});
    if (value.pitchTorque * left.pitchTorque > 0) {
      lo = mid;
      left = value;
    } else hi = mid;
  }
  return trimForces(f, {...options, pitchCommand: (lo + hi) / 2});
}
// A call without a speed has no trim: NaN makes every candidate non-finite, so the search returns null.
export function landingTrim(
  f: LandingTrimFlight,
  {speed = NaN, density = 1.225, gravity = 9.81, slope = -3}: TrimAir & {speed?: number; slope?: number} = {}
): TrimForces | null {
  let previous: TrimForces | null = null;
  for (let alpha = 0; alpha <= 12; alpha += 0.5) {
    const value = pitchTrim(f, {speed, alpha, density, gravity, slope});
    if (value && previous && value.liftError * previous.liftError <= 0) {
      let lo = previous.alpha,
        hi = alpha,
        result: TrimForces | null = value;
      for (let i = 0; i < 18; i++) {
        const mid = (lo + hi) / 2;
        result = pitchTrim(f, {speed, alpha: mid, density, gravity, slope});
        if (!result) return null;
        if (result.liftError * previous.liftError > 0) lo = mid;
        else hi = mid;
      }
      return !result.stalled && result.throttle >= 0 && result.throttle <= 1 ? result : null;
    }
    previous = value;
  }
  return null;
}
