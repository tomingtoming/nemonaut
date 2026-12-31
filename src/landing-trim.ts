// Longitudinal trim for the approach: the steady speed, angle of attack, elevator and throttle on a
// 3° descent, searched over speed. An estimate, not an admission or safety guarantee.
import * as T from 'three';
import {spec} from './catalog.js';
import {partRotation, partCenter, aeroPoint, craftSurfaceForces, controlDeflection} from './aero.js';
import {isElectric, motorThrust} from './electric-motor.js';
import {engineMaxThrust, fuelNetworks, thrustLapse, thrustMachFactor} from './resources.js';
import {bodyDrag, type BodyAerodynamics} from './body-drag.js';
import {wingAspects, type WingSurface} from './wing-aspect.js';
import {AOA_LIMIT, mainWings, wingAngleOfAttack} from './aoa-protection.js';
import {wingSections, deflected, sectionCamberLift} from './wing-section.js';
import {
  hasStabilizerTrim,
  stabilizerDeflection,
  tailAngleOfAttack,
  APPROACH_TAIL_ALPHA,
  STABILIZER_NOSE_UP,
  STABILIZER_NOSE_DOWN,
  trimmedBy
} from './stabilizer-trim.js';
import type {WingSectionState} from './wing-loads.js';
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
  /** Lifting surface of each wing part for the downwash between them, where the caller keeps it. */
  wingSurface?: ReadonlyMap<string, WingSurface>;
}
export interface TrimAir {
  density?: number;
  gravity?: number;
  /** The flap setting (F stage) the trim flies: the landing setting for a landing plan. */
  flapStage?: number;
}
/** The sections of `parts` with the flaps at `stage` and the spoilers in. */
function stageSections(
  parts: LandingTrimFlight['parts'],
  stage: number,
  aspects?: ReadonlyMap<string, number>
): Map<string, WingSectionState> {
  return wingSections(parts, p => spec(p).flapAngles?.[stage - 1] ?? 0, 0, aspects);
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
  /** The trimmable stabilizer's incidence (degrees) the trim flies at; absent on a craft without one. */
  stabilizer?: number;
  throttle: number;
  stalled: boolean;
  liftError: number;
  pitchTorque: number;
}
export interface LandingPlan extends TrimForces {
  /** The flap setting the plan was trimmed with, which the approach flies; absent, flaps up. */
  flapStage?: number;
  /** The glide path (degrees down) of a craft that glides too well for 3°; absent, 3°. */
  slope?: number;
  minimumSample: number;
  density: number;
  gravity: number;
  mass: number;
}
const rad = Math.PI / 180;
/**
 * The approach trim of the craft. Without a `flapStage` it is the slowest of the flap settings that trims:
 * a flap's lift is only of use while the elevators can hold the moment it brings. `slope`: the glide path, degrees down.
 */
export function planLandingTrim(
  f: LandingTrimFlight,
  {density = 1.225, gravity = 9.81, flapStage, slope = 3}: TrimAir & {slope?: number} = {}
): LandingPlan | null {
  if (slope < 3) return planGlider(f, density, gravity, slope);
  if (flapStage !== undefined) return planAtStage(f, density, gravity, flapStage, Infinity);
  let best = planAtStage(f, density, gravity, 0, Infinity);
  const settings = f.parts.find(p => spec(p).fowler);
  const stages = settings ? (spec(settings).flapAngles?.length ?? 0) : 0;
  for (let stage = stages; stage >= 1; stage--) {
    const plan = planAtStage(f, density, gravity, stage, best?.speed ?? Infinity);
    if (plan && (!best || plan.speed < best.speed)) best = plan;
  }
  return best;
}
/** The approach of a glider: a fifth over the slowest speed it trims at, with a little power in hand to steer the path by. */
function planGlider(
  f: LandingTrimFlight,
  density: number,
  gravity: number,
  slope: number
): LandingPlan | null {
  for (let speed = 8; speed <= 40; speed += speed < 20 ? 0.5 : 2) {
    if (!landingTrim(f, {speed, density, gravity, slope: -slope})) continue;
    const selected = landingTrim(f, {speed: speed * 1.2, density, gravity, slope: -slope});
    if (selected)
      return {
        ...selected,
        flapStage: 0,
        slope,
        minimumSample: speed,
        density,
        gravity,
        mass: f.stats.mass
      };
  }
  return null;
}
/** The approach trim at one flap setting, from the craft's stall speed up to `below` (m/s). */
function planAtStage(
  f: LandingTrimFlight,
  density: number,
  gravity: number,
  flapStage: number,
  below: number
): LandingPlan | null {
  // Bounded diagnostic search with 20% elevator travel held in reserve by
  // landingTrim. The additional speed margin is a candidate for flight testing.
  // Start just under the craft's own stall (lift of its level surfaces at CL 1.18), on the 2 m/s grid:
  // the lowest speed with a trim is the craft's, not a fixed floor.
  // Flapped sections lift up to 4.5 × their earlier stall angle plus their camber.
  // A trimmed tail (the trimmable stabilizer and its elevators) holds the pitch and lifts nothing to speak
  // of: counted in, the Colossus' full-size tail put the first speed 10 % under the stall and the search
  // through untrimmable speeds took 5 s, longer than the return planning's snapshot stays current.
  const sections = stageSections(f.parts, flapStage),
    byId = new Map(f.parts.map(p => [p.id, p]));
  let area = 0,
    lift = 0;
  for (const p of f.parts) {
    const wing = spec(p).wing;
    if (!wing || trimmedBy(p, byId)) continue;
    const w = wing * new T.Vector3(0, 0, 1).applyQuaternion(partRotation(p)).y ** 2,
      s = sections.get(p.id);
    area += w;
    lift += w * (s ? 4.5 * (15 * rad + s.stallShift) + Math.abs(s.camber) : 1.18);
  }
  const stall = Math.sqrt(
      (2 * f.stats.mass * gravity) / (density * (sections.size ? lift || 1e-6 : Math.max(area, 1e-6) * 1.18))
    ),
    first = Math.min(160, Math.max(20, 2 * Math.floor((0.9 * stall) / 2)));
  // The flaps stall the main wing earlier: the approach keeps its margin under the flapped stall.
  const ceiling =
    APPROACH_WING_ALPHA + Math.min(0, ...mainWings(f.parts).map(p => sections.get(p.id)?.stallShift ?? 0));
  for (let speed = first; speed <= 160 && speed * 1.05 < below; speed += 2) {
    if (!landingTrim(f, {speed, density, gravity, flapStage})) continue;
    const selected = landingTrim(f, {speed: speed * 1.05, density, gravity, flapStage});
    // The approach leaves the flare room under the angle-of-attack protection: its main wing flies at
    // most APPROACH_WING_ALPHA, about the 1.23 times the stall speed of an airliner's reference speed.
    // A lifting tail keeps its own margin under the stall (stabilizer-trim.ts).
    if (
      selected &&
      approachWingAlpha(f, selected.alpha) <= ceiling &&
      (!hasStabilizerTrim(f.parts) ||
        tailAngleOfAttack(
          f.parts,
          f.stats.com,
          selected.alpha,
          selected.stabilizer ?? 0,
          selected.pitchCommand,
          {aspects: f.wingAspect, surfaces: f.wingSurface, sections}
        ) <= APPROACH_TAIL_ALPHA)
    )
      return {...selected, flapStage, minimumSample: speed, density, gravity, mass: f.stats.mass};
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
    slope = -3,
    flapStage = 0,
    stabilizer = 0
  }: TrimPoint & {pitchCommand: number; stabilizer?: number}
): TrimForces {
  const flow = new T.Vector3(0, -Math.sin(alpha * rad), Math.cos(alpha * rad)),
    velocity = flow.clone().multiplyScalar(speed);
  const pitch = (alpha + slope) * rad,
    up = new T.Vector3(0, Math.cos(pitch), Math.sin(pitch));
  // The air-breathing engines that can fire, with their thrust at full throttle.
  const engines: {id: string; force: T.Vector3; torque: T.Vector3}[] = [];
  for (const group of fuelNetworks(f.parts).groups) {
    const fed = group.tanks.some(p => (f.fuel.get(p.id) || 0) > 0);
    for (const p of [...(fed ? group.engines : []), ...group.parts.filter(isElectric)]) {
      if (spec(p).thrustMedium !== 'air' || !f.active.has(p.id)) continue;
      const engine = new T.Vector3(0, 1, 0)
        .applyQuaternion(partRotation(p))
        // A turbofan's thrust falls with Mach even on the approach (resources.ts thrustMachFactor): take it at
        // the speed of sound of air near the ground.
        .multiplyScalar(
          isElectric(p)
            ? motorThrust(p, 1, {density, airspeed: speed, soundSpeed: 340}).thrust
            : (engineMaxThrust(p) *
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
  // The body's normal forces also turn it: keep their moment about the centre of mass.
  const drag = (firing: boolean): {force: T.Vector3; moment: T.Vector3} => {
    f.bodyAerodynamics.burning(new Map(firing ? engines.map(e => [e.id, 1]) : []));
    return bodyDrag(f.bodyAerodynamics, new T.Quaternion(), velocity, density, Infinity, f.stats.com);
  };
  const balance = (force: T.Vector3): number =>
    available > 0 ? (f.stats.mass * gravity * Math.sin(slope * rad) - force.dot(flow)) / available : Infinity;
  const torque = new T.Vector3();
  let stalled = false;
  // The flight keeps its surfaces' aspect ratios; a bare part list is grouped here.
  const aspects = f.wingAspect ?? wingAspects(f.parts);
  const sections = stageSections(f.parts, flapStage, aspects);
  const wings = new T.Vector3(),
    byId = new Map(f.parts.map(p => [p.id, p]));
  const deflection = (p: (typeof f.parts)[number]) =>
    controlDeflection(p, f.stats.com, {pitch: pitchCommand}) + stabilizerDeflection(p, byId, stabilizer);
  // The surfaces' forces with the downwash between them, as the flight has them.
  const forces = craftSurfaceForces(f.parts, {
    velocity,
    density,
    soundSpeed: Infinity,
    deflection,
    aspects,
    surfaces: f.wingSurface,
    sections
  });
  for (const p of f.parts) {
    const d = spec(p),
      a = forces.get(p.id);
    // craftSurfaceForces gives every wing part its force.
    if (!d.wing || !a) continue;
    const rotation = partRotation(p),
      {section} = deflected(p, deflection(p), sections.get(p.id), (density * velocity.lengthSq()) / 2);
    wings.add(a.force);
    torque.add(aeroPoint(p).sub(f.stats.com).cross(a.force));
    // A cambered section's added lift acts a quarter chord behind the panel's aerodynamic centre.
    if (section?.camber)
      torque.add(
        new T.Vector3(0, -0.25 * (d.chord || 1), 0)
          .applyQuaternion(rotation)
          .cross(sectionCamberLift(section, density, d.wing, rotation, velocity))
      );
    stalled ||= a.stalled;
  }
  let body = drag(true),
    force = body.force.add(wings),
    throttle = balance(force);
  if (!(throttle > 0)) {
    body = drag(false);
    force = body.force.add(wings);
    throttle = balance(force);
  }
  torque.add(body.moment);
  force.addScaledVector(thrust, throttle);
  torque.addScaledVector(thrustTorque, throttle);
  return {
    speed,
    alpha,
    pitchCommand,
    ...(stabilizer ? {stabilizer} : {}),
    throttle,
    stalled,
    liftError: force.dot(up) - f.stats.mass * gravity,
    pitchTorque: torque.x
  };
}
/**
 * The stabilizer incidence (degrees) that trims the pitch with the elevators at neutral, at one speed and
 * angle of attack; past its travel, the end nearer the trim (`trimmed` false). Null where the moment is
 * not finite.
 */
function stabilizerTrim(
  f: LandingTrimFlight,
  options: TrimPoint & {flapStage?: number}
): {stabilizer: number; trimmed: boolean} | null {
  const torque = (incidence: number) =>
    trimForces(f, {...options, pitchCommand: 0, stabilizer: incidence}).pitchTorque;
  let lo = STABILIZER_NOSE_UP,
    hi = STABILIZER_NOSE_DOWN,
    left = torque(lo);
  const right = torque(hi);
  if (!Number.isFinite(left) || !Number.isFinite(right)) return null;
  if (left * right > 0) return {stabilizer: Math.abs(left) < Math.abs(right) ? lo : hi, trimmed: false};
  // The moment is nearly linear in the incidence: false position (Illinois) brackets the trim in a few
  // steps where halving the travel took 26 for the full-size tail's moment slope.
  let high = right,
    side = 0;
  for (let i = 0; i < 40 && hi - lo > 1e-7; i++) {
    const mid = (lo * high - hi * left) / (high - left),
      value = torque(mid);
    if (Math.abs(value) < 0.01) return {stabilizer: mid, trimmed: true};
    if (value * left > 0) {
      lo = mid;
      left = value;
      if (side === -1) high /= 2;
      side = -1;
    } else {
      hi = mid;
      high = value;
      if (side === 1) left /= 2;
      side = 1;
    }
  }
  return {stabilizer: (lo * high - hi * left) / (high - left), trimmed: true};
}
/**
 * The take-off setting of the trimmable stabilizer (degrees; 0 without one): the incidence that holds the
 * craft at the rotation attitude `alpha` (degrees) at its lift-off speed (the speed its wing lifts its weight
 * at 12°, as the take-off autopilot rotates), the elevators at neutral, so they are free to rotate and the
 * climb starts trimmed.
 */
export function takeoffStabilizer(
  f: LandingTrimFlight,
  {density = 1.225, gravity = 9.81, flapStage = 0, alpha = 8}: TrimAir & {alpha?: number} = {}
): number {
  if (!hasStabilizerTrim(f.parts)) return 0;
  // The engines the craft takes off on: every air-breathing engine, lit or not yet.
  f = {
    ...f,
    active: new Set(f.parts.filter(p => spec(p).thrustMedium === 'air').map(p => p.id))
  };
  let area = 0;
  for (const p of f.parts) {
    const wing = spec(p).wing;
    if (wing) area += wing * new T.Vector3(0, 0, 1).applyQuaternion(partRotation(p)).y ** 2;
  }
  const speed = Math.sqrt((2 * f.stats.mass * gravity) / (density * Math.max(area, 1e-6) * 4.5 * 12 * rad));
  return stabilizerTrim(f, {speed, alpha, density, gravity, slope: 0, flapStage})?.stabilizer ?? 0;
}
/**
 * The pitch trim at one speed and angle of attack. A craft with a trimmable stabilizer trims with it, the
 * elevators at neutral; past the stabilizer's travel it stays at the end nearer the trim and the elevators
 * take the rest. Either way the elevators keep 20 % of their travel in reserve.
 */
function pitchTrim(f: LandingTrimFlight, options: TrimPoint & {flapStage?: number}): TrimForces | null {
  let stabilizer = 0;
  if (hasStabilizerTrim(f.parts)) {
    const trim = stabilizerTrim(f, options);
    if (!trim) return null;
    if (trim.trimmed) return trimForces(f, {...options, pitchCommand: 0, stabilizer: trim.stabilizer});
    stabilizer = trim.stabilizer;
  }
  let lo = -0.8,
    hi = 0.8,
    left = trimForces(f, {...options, pitchCommand: lo, stabilizer}),
    right = trimForces(f, {...options, pitchCommand: hi, stabilizer});
  if (!Number.isFinite(left.pitchTorque) || left.pitchTorque * right.pitchTorque > 0) return null;
  for (let i = 0; i < 25; i++) {
    const mid = (lo + hi) / 2,
      value = trimForces(f, {...options, pitchCommand: mid, stabilizer});
    if (value.pitchTorque * left.pitchTorque > 0) {
      lo = mid;
      left = value;
    } else hi = mid;
  }
  return trimForces(f, {...options, pitchCommand: (lo + hi) / 2, stabilizer});
}
// A call without a speed has no trim: NaN makes every candidate non-finite, so the search returns null.
export function landingTrim(
  f: LandingTrimFlight,
  {
    speed = NaN,
    density = 1.225,
    gravity = 9.81,
    slope = -3,
    flapStage = 0
  }: TrimAir & {speed?: number; slope?: number} = {}
): TrimForces | null {
  // A trimmable stabilizer trims, but the approach is flown on the elevators: none, no trim.
  if (!f.parts.some(p => Math.abs(controlDeflection(p, f.stats.com, {pitch: 1})) > 1e-6)) return null;
  let previous: TrimForces | null = null;
  for (let alpha = 0; alpha <= 12; alpha += 0.5) {
    const value = pitchTrim(f, {speed, alpha, density, gravity, slope, flapStage});
    if (value && previous && value.liftError * previous.liftError <= 0) {
      let lo = previous.alpha,
        hi = alpha,
        result: TrimForces | null = value;
      for (let i = 0; i < 18; i++) {
        const mid = (lo + hi) / 2;
        result = pitchTrim(f, {speed, alpha: mid, density, gravity, slope, flapStage});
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
