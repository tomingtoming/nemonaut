// The trimmable horizontal stabilizer (THS) of an airliner: a property of the tail (`trimmable` on a
// stabilizer part), not a part of its own. The stabilizer's incidence is a trim state, slow to move, and
// the elevators hinged on it work on top of it. Its incidence is in degrees, the leading edge up positive
// (more tail lift: nose down), from +2° to -12° as on the A320 and 737 class (about 13° of travel, at about
// half a degree a second; from memory).
import type {Shaped} from './shape.js';
import * as T from 'three';
import {spec, type PartVector} from './catalog.js';
import {
  partRotation,
  controlDeflection,
  craftSurfaceForces,
  SURFACE_STALL_ANGLE,
  type ControlPart
} from './aero.js';
import {wingAngleOfAttack} from './aoa-protection.js';
import type {WingSurface} from './wing-aspect.js';
import type {WingSectionState} from './wing-loads.js';

/**
 * The THS travel (degrees of incidence, leading edge up positive) and its rate (degrees a second). 4° nose
 * down, as the A320's (+4/-13.5, from memory): with the Colossus' full-size tail (tail volume about 0.8) the
 * full-fuel approach on flaps 3 trims near +2.
 */
export const STABILIZER_NOSE_DOWN = 4;
export const STABILIZER_NOSE_UP = -12;
export const STABILIZER_RATE = 0.5;
/**
 * The pitch command below which the automatic trim leaves the stabilizer where it is, and the time (s) in
 * which it moves the stabilizer to carry the elevators' share: slow beside the attitude loops it unloads.
 */
const AUTO_DEADBAND = 0.02;
const AUTO_TIME = 2;
const DEGREE = Math.PI / 180;

export interface TailPart extends Shaped {
  id: string;
  parent?: string | null;
  r: PartVector;
}
const normalUp = (p: TailPart) => new T.Vector3(0, 0, 1).applyQuaternion(partRotation(p)).y;
/** A trimmable stabilizer lying level: the horizontal tail. A fin of the same part does not trim. */
export function trimmableStabilizer(p: TailPart): boolean {
  return !!spec(p).trimmable && Math.abs(normalUp(p)) > 0.7;
}
/** The trimmable stabilizer a part turns with: the stabilizer itself, or the one an elevator hangs on. */
export function trimmedBy(p: TailPart, byId: ReadonlyMap<string, TailPart>): TailPart | null {
  if (trimmableStabilizer(p)) return p;
  const parent = p.parent ? byId.get(p.parent) : undefined;
  return spec(p).controlAxis && parent && trimmableStabilizer(parent) ? parent : null;
}
export function hasStabilizerTrim(parts: readonly TailPart[]): boolean {
  return parts.some(trimmableStabilizer);
}
/**
 * How far (rad, in the panel's own deflection sense) the stabilizer's incidence of `degrees` turns the
 * panel `p`: the stabilizer and the elevators on it turn together; any other panel not at all.
 */
export function stabilizerDeflection(
  p: TailPart,
  byId: ReadonlyMap<string, TailPart>,
  degrees: number
): number {
  if (!degrees || !trimmedBy(p, byId)) return 0;
  return (normalUp(p) < 0 ? -degrees : degrees) * DEGREE;
}
/**
 * The stabilizer incidence (degrees) that carries the tail load of the pitch command `pitch` on the
 * elevators: an elevator deflected δ lifts as its stabilizer and it turned together by δ times the
 * elevator's share of their area.
 */
export function stabilizerEquivalent(
  parts: readonly (TailPart & ControlPart)[],
  com: T.Vector3,
  pitch: number
): number {
  if (!pitch) return 0;
  const byId = new Map(parts.map(p => [p.id, p]));
  let sum = 0,
    count = 0;
  for (const p of parts) {
    const stabilizer = trimmedBy(p, byId);
    if (!stabilizer || stabilizer === p) continue;
    const deflection = controlDeflection(p, com, {pitch});
    if (!deflection) continue;
    const elevator = spec(p).wing ?? 0,
      share = elevator / (elevator + (spec(stabilizer).wing ?? 0) || 1);
    sum += ((normalUp(p) < 0 ? -deflection : deflection) * share) / DEGREE;
    count++;
  }
  return count ? sum / count : 0;
}
export function clampStabilizer(degrees: number): number {
  return T.MathUtils.clamp(degrees, STABILIZER_NOSE_UP, STABILIZER_NOSE_DOWN);
}
/**
 * The automatic trim's next setting: the stabilizer moves to take the elevators' steady load (`pitch`, the
 * pitch command they fly), at most at its rate, so the elevators come back towards neutral.
 */
export function autoStabilizerTarget(
  parts: readonly (TailPart & ControlPart)[],
  com: T.Vector3,
  stabilizer: number,
  pitch: number,
  dt: number
): number {
  if (Math.abs(pitch) < AUTO_DEADBAND) return stabilizer;
  const carried = stabilizerEquivalent(parts, com, pitch);
  return clampStabilizer(
    stabilizer + T.MathUtils.clamp(carried / AUTO_TIME, -STABILIZER_RATE, STABILIZER_RATE) * dt
  );
}
/**
 * The steadiest a lifting tail may fly on the approach: 4° under the stall, for the flare's pull and the
 * elevators' push. A tail that carries load upward (a wing standing ahead of the centre of mass) nears its
 * stall as the craft slows, and the elevators hinged on it stall with it.
 */
export const APPROACH_TAIL_ALPHA = SURFACE_STALL_ANGLE - 4 * DEGREE;
/**
 * The surfaces of the craft as its flight keeps them, for the wake at the tail: their aspect ratios, their
 * lifting surfaces and the flap sections of the wing (absent: the parts' own, flaps up).
 */
export interface TailWake {
  aspects?: ReadonlyMap<string, number>;
  surfaces?: ReadonlyMap<string, WingSurface>;
  sections?: ReadonlyMap<string, WingSectionState>;
}
/**
 * The downwash (rad) the craft's other surfaces put on each panel a trimmable stabilizer turns, in the
 * body-frame airflow `flow`: how much less angle of attack, lifting upward, the panel meets than in the
 * free stream (aero.ts craftSurfaceForces, the wake model the flight flies with). Behind a lifting wing it
 * takes about half the rise of the craft's angle of attack off the tail's.
 */
export function tailDownwash(
  parts: readonly (TailPart & ControlPart)[],
  flow: T.Vector3,
  {aspects, surfaces, sections}: TailWake = {}
): Map<string, number> {
  const byId = new Map(parts.map(p => [p.id, p])),
    wash = new Map<string, number>(),
    tail = parts.filter(p => trimmedBy(p, byId));
  if (!tail.length || !(flow.lengthSq() > 0)) return wash;
  const air = {velocity: flow, density: 1.225, soundSpeed: Infinity, aspects, sections},
    wake = craftSurfaceForces(parts, {...air, ...(surfaces ? {surfaces} : {})}),
    free = craftSurfaceForces(parts, {...air, surfaces: new Map()});
  for (const p of tail) {
    const inWake = wake.get(p.id)?.alpha,
      inFree = free.get(p.id)?.alpha;
    if (inWake === undefined || inFree === undefined) continue;
    wash.set(p.id, (normalUp(p) < 0 ? -1 : 1) * (inFree - inWake));
  }
  return wash;
}
/**
 * The largest angle of attack (rad, either sign) among the panels a trimmable stabilizer turns, at the body
 * angle of attack `alpha` (degrees), the stabilizer at `stabilizer` and the elevators at `pitchCommand`,
 * in the downwash of the wing (`wake`: the craft's surfaces as its flight keeps them).
 */
export function tailAngleOfAttack(
  parts: readonly (TailPart & ControlPart)[],
  com: T.Vector3,
  alpha: number,
  stabilizer: number,
  pitchCommand: number,
  wake: TailWake = {}
): number {
  const byId = new Map(parts.map(p => [p.id, p])),
    flow = new T.Vector3(0, -Math.sin(alpha * DEGREE), Math.cos(alpha * DEGREE)),
    wash = tailDownwash(parts, flow.clone().multiplyScalar(60), wake);
  let highest = 0;
  for (const p of parts) {
    if (!trimmedBy(p, byId)) continue;
    // A shaped elevator cambers its tail and does not meet the flow at its own angle (wing-section.ts deflected).
    const deflection =
      (p.shape?.kind === 'cut' ? 0 : controlDeflection(p, com, {pitch: pitchCommand})) +
      stabilizerDeflection(p, byId, stabilizer);
    highest = Math.max(
      highest,
      Math.abs(
        wingAngleOfAttack([p], flow) - (wash.get(p.id) ?? 0) + (normalUp(p) < 0 ? -deflection : deflection)
      )
    );
  }
  return highest;
}
/** The tail's own protection: like the wing's (aoa-protection.ts), 3° under the stall, eased over 2°. */
const TAIL_LIMIT = SURFACE_STALL_ANGLE - 3 * DEGREE,
  TAIL_BAND = 2 * DEGREE,
  TAIL_LEAD = 0.8;
/**
 * The pitch command limited for a trimmed tail, in the body-frame airflow `flow` and at the nose-up pitch
 * rate `rate` (rad/s), the tail's angles of attack taken in the wing's downwash (`wake`, as tailDownwash).
 * On a tail that lifts, a rising angle of attack nears the tail's stall (the downwash takes about half of
 * the rise off), past which its restoring moment is gone and the nose keeps rising: as the stabilizer's
 * predicted angle of attack nears the stall the nose-up authority
 * eases to none and then pushes, as the wing's protection does. And no elevator on it is driven past its own
 * stall (1° under), where pushing harder would lift less: on a lifting tail a nose-down elevator stalls it
 * first. A tail the airflow has already stalled is left to the stabilizer's protection. `commands` holds the other axes, which some elevators mix in.
 */
export function protectTail(
  parts: readonly (TailPart & ControlPart)[],
  com: T.Vector3,
  flow: T.Vector3,
  stabilizer: number,
  commands: {pitch?: number; yaw?: number; roll?: number},
  rate = 0,
  wake: TailWake = {}
): number {
  const command = commands.pitch ?? 0,
    byId = new Map(parts.map(p => [p.id, p])),
    elevatorLimit = SURFACE_STALL_ANGLE - DEGREE,
    wash = tailDownwash(parts, flow, wake);
  let low = -1,
    high = 1,
    up = 1,
    down = 1;
  for (const p of parts) {
    if (!trimmedBy(p, byId)) continue;
    const sign = normalUp(p) < 0 ? -1 : 1,
      attack =
        wingAngleOfAttack([p], flow) -
        (wash.get(p.id) ?? 0) +
        sign * stabilizerDeflection(p, byId, stabilizer);
    if (trimmableStabilizer(p)) {
      // The angles of attack here lift upward for either face up: a nose-up rate raises them all.
      const predicted = attack + rate * TAIL_LEAD;
      up = Math.min(up, T.MathUtils.clamp((TAIL_LIMIT - predicted) / TAIL_BAND, -1, 1));
      down = Math.min(down, T.MathUtils.clamp((TAIL_LIMIT + predicted) / TAIL_BAND, -1, 1));
    }
    const per = sign * controlDeflection(p, com, {pitch: 1});
    // A shaped elevator does not stall by its own travel: nothing to hold back.
    if (!per || p.shape?.kind === 'cut') continue;
    const rest = attack + sign * controlDeflection(p, com, {...commands, pitch: 0});
    // A tail stalled by the craft's own angle of attack is the stabilizer's protection's to recover.
    if (Math.abs(rest) >= elevatorLimit) continue;
    const a = (-elevatorLimit - rest) / per,
      b = (elevatorLimit - rest) / per;
    low = Math.max(low, Math.min(a, b));
    high = Math.min(high, Math.max(a, b));
  }
  // Elevators that disagree: the command between them.
  if (low > high) low = high = T.MathUtils.clamp((low + high) / 2, -1, 1);
  // Where the tail's protection asks for more than the elevators can give, they give their best.
  return T.MathUtils.clamp(T.MathUtils.clamp(command, -up, down), low, high);
}
/** The pitch command whose elevators carry the load of `degrees` of stabilizer incidence (0 without a THS). */
export function stabilizerCommand(
  parts: readonly (TailPart & ControlPart)[],
  com: T.Vector3,
  degrees: number
): number {
  const unit = stabilizerEquivalent(parts, com, 1);
  return unit ? T.MathUtils.clamp(degrees / unit, -1, 1) : 0;
}
/** The flight state the autopilots trim. */
export interface TrimmedFlight {
  parts: readonly (TailPart & ControlPart)[];
  stats: {com: T.Vector3};
  telemetry: {groundContact?: boolean};
  stabilizer: number;
  stabilizerTarget: number;
}
/**
 * An aircraft autopilot's trim: in the air it moves the stabilizer to take the steady load of the pitch
 * command `pitch` it flies, as an airliner's autopilot trims; on the ground it leaves the stabilizer alone.
 */
export function autopilotTrim(f: TrimmedFlight, pitch: number, dt: number): void {
  if (f.telemetry.groundContact || !hasStabilizerTrim(f.parts)) return;
  f.stabilizerTarget = autoStabilizerTarget(f.parts, f.stats.com, f.stabilizer, pitch, dt);
}
