// High-lift and spoiler state of the wing sections (wing-loads.ts WingSectionState). A slotted or Fowler
// flap (a part with `fowler`) is a lifting panel of its own behind the wing, like an aileron; deployed, it
// does not turn its panel into the flow (a panel at the wing's angle plus 35° would stall) but cambers the
// section it belongs to: itself over its whole span and the wing panel it hangs on over the span it covers.
// Spoilers are a property of the wing panel (`spoilers`): deployed, they spoil part of its lift and add drag.
import * as T from 'three';
import {PARTS, type PartVector} from './catalog.js';
import {partRotation} from './part-frame.js';
import type {WingSectionState} from './wing-loads.js';

const DEGREE = Math.PI / 180;
/** The share of a panel's lift fully deployed spoilers spoil, and the drag coefficient they add. */
export const SPOILER_LIFT_DUMP = 0.7;
export const SPOILER_DRAG = 0.1;

export interface SectionPart {
  id: string;
  type: string;
  parent?: string | null;
  r: PartVector;
}
const CLEAN: WingSectionState = {camber: 0, stallShift: 0, extraDrag: 0, liftShare: 1};

/** A flap's effect at `angle` degrees down: linear between its settings, from none when retracted. */
function interpolate(angles: readonly number[], values: readonly number[], angle: number): number {
  let lastAngle = 0,
    lastValue = 0;
  for (let i = 0; i < angles.length; i++) {
    if (angle <= angles[i])
      return lastValue + ((values[i] - lastValue) * (angle - lastAngle)) / (angles[i] - lastAngle);
    lastAngle = angles[i];
    lastValue = values[i];
  }
  return lastValue;
}
/** The flap's section increments (camber, stall shift in rad, extra drag) at `angle` degrees down. */
export function fowlerIncrement(
  type: string,
  angle: number
): {camber: number; stallShift: number; extraDrag: number} {
  const d = PARTS[type],
    fowler = d.fowler,
    angles = d.flapAngles;
  if (!fowler || !angles || !(angle > 0)) return {camber: 0, stallShift: 0, extraDrag: 0};
  return {
    camber: interpolate(angles, fowler.camber, angle),
    stallShift: interpolate(angles, fowler.stall, angle) * DEGREE,
    extraDrag: interpolate(angles, fowler.drag, angle)
  };
}
/**
 * The section state of every lifting part. `flapAngle(p)` is how far (degrees, positive down) a flap part
 * stands; `spoilers` (0 to 1) how far the spoilers are out. Parts left clean are not listed.
 */
export function wingSections(
  parts: readonly SectionPart[],
  flapAngle: (p: SectionPart) => number,
  spoilers = 0
): Map<string, WingSectionState> {
  const sections = new Map<string, WingSectionState>();
  const byId = new Map(parts.map(p => [p.id, p]));
  // Lift up is +camber on a panel whose normal points up, -camber on one turned over.
  const side = (p: SectionPart) => (new T.Vector3(0, 0, 1).applyQuaternion(partRotation(p)).y < 0 ? -1 : 1);
  const add = (p: SectionPart, share: number, i: {camber: number; stallShift: number; extraDrag: number}) => {
    const s = sections.get(p.id) ?? {...CLEAN};
    s.camber += share * i.camber * side(p);
    s.stallShift += share * i.stallShift;
    s.extraDrag += share * i.extraDrag;
    sections.set(p.id, s);
  };
  for (const p of parts) {
    const d = PARTS[p.type];
    if (!d.fowler || !d.wing) continue;
    const i = fowlerIncrement(p.type, flapAngle(p));
    if (!i.camber && !i.stallShift && !i.extraDrag) continue;
    add(p, 1, i);
    const wing = p.parent ? byId.get(p.parent) : undefined;
    if (wing && PARTS[wing.type].wing) add(wing, Math.min(1, d.size[0] / PARTS[wing.type].size[0]), i);
  }
  if (spoilers > 0)
    for (const p of parts) {
      if (!PARTS[p.type].spoilers) continue;
      const s = sections.get(p.id) ?? {...CLEAN};
      s.liftShare = 1 - SPOILER_LIFT_DUMP * spoilers;
      s.extraDrag += SPOILER_DRAG * spoilers;
      sections.set(p.id, s);
    }
  return sections;
}
/**
 * The lift a cambered section adds: by thin-aerofoil theory it acts about mid-chord, a quarter chord behind
 * the panel's aerodynamic centre, a pitching moment coefficient of -0.25 × camber. `orientation` is the
 * panel's attitude and `velocity` its motion through the fluid of `density`, both in one frame.
 */
export function sectionCamberLift(
  section: WingSectionState,
  density: number,
  area: number,
  orientation: T.Quaternion,
  velocity: T.Vector3
): T.Vector3 {
  const span = new T.Vector3(1, 0, 0).applyQuaternion(orientation),
    normal = new T.Vector3(0, 0, 1).applyQuaternion(orientation),
    flow = velocity.clone().addScaledVector(span, -velocity.dot(span)),
    speed = flow.length();
  if (!section.camber || speed < 0.05) return new T.Vector3();
  const direction = flow.divideScalar(speed),
    lift = normal.addScaledVector(direction, -normal.dot(direction));
  if (lift.lengthSq() < 1e-12) return new T.Vector3();
  return lift
    .normalize()
    .multiplyScalar(section.camber * section.liftShare * 0.5 * density * speed * speed * area);
}
export type SpoilerMode = 'retracted' | 'armed' | 'extended';
/** Throttle at or below which the ground spoilers deploy: the thrust levers at idle. */
export const SPOILER_IDLE = 0.05;
/**
 * How far the spoilers stand for `mode`: armed or extended, they deploy fully with the wheels on the ground
 * and the throttle at idle (lift dump); extended in flight they stand half out as speedbrakes.
 */
export function spoilerTarget(mode: SpoilerMode, onGround: boolean, throttle: number): number {
  if (mode === 'retracted') return 0;
  if (onGround && throttle <= SPOILER_IDLE) return 1;
  return mode === 'extended' ? 0.5 : 0;
}
