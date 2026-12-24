// High-lift and spoiler state of the wing sections (wing-loads.ts WingSectionState). A slotted or Fowler
// flap (a part with `fowler`) is a lifting panel of its own behind the wing, like an aileron; deployed, it
// does not turn its panel into the flow (a panel at the wing's angle plus 35° would stall) but cambers the
// section it belongs to: itself over its whole span and the wing panel it hangs on over the span it covers.
// Spoilers are a property of the wing panel (`spoilers`): deployed, they spoil part of its lift and add drag.
import * as T from 'three';
import type {Shaped} from './shape.js';
import {spec, type PartVector} from './catalog.js';
import {partRotation} from './part-frame.js';
import {liftSlopeShare, panelAspect, wingAspects, type AspectPart} from './wing-aspect.js';
import type {WingSectionState} from './wing-loads.js';

const DEGREE = Math.PI / 180;
/** The share of a panel's lift fully deployed spoilers spoil, and the drag coefficient they add. */
export const SPOILER_LIFT_DUMP = 0.7;
export const SPOILER_DRAG = 0.1;

export type SectionPart = AspectPart;
/** Angle of attack at which every section stalls (engine/src/wing.rs), and the most a stubby wing adds to it. */
const SURFACE_STALL = 15 * DEGREE,
  /** Lift slope of every section, per radian. */
  SURFACE_SLOPE = 4.5,
  /** Load (Pa) a shaped surface's jack holds by the deflection alone: full travel to about 180 m/s at sea level. */
  JACK_LOAD = 40000,
  /** The same for the cables of a light aircraft (shape.ts light). */
  CABLE_LOAD = 5300,
  LATER_STALL = 12 * DEGREE;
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
  part: Shaped,
  angle: number
): {camber: number; stallShift: number; extraDrag: number} {
  const d = spec(part),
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
 * stands; `spoilers` (0 to 1) how far the spoilers are out; `aspects` the parts' aspect ratios (wing-aspect.ts)
 * where the caller keeps them. Stock parts left clean are not listed.
 */
export function wingSections(
  parts: readonly SectionPart[],
  flapAngle: (p: SectionPart) => number,
  spoilers = 0,
  aspects?: ReadonlyMap<string, number>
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
    const d = spec(p);
    if (!d.fowler || !d.wing) continue;
    const i = fowlerIncrement(p, flapAngle(p));
    if (!i.camber && !i.stallShift && !i.extraDrag) continue;
    add(p, 1, i);
    const wing = p.parent ? byId.get(p.parent) : undefined;
    if (wing && spec(wing).wing) add(wing, Math.min(1, d.size[0] / spec(wing).size[0]), i);
  }
  // A cambered wing lifts at no angle of attack, as a flap set for good.
  for (const p of parts) {
    const {camberLift} = spec(p);
    if (!camberLift) continue;
    const s = sections.get(p.id) ?? {...CLEAN};
    s.camber += camberLift;
    sections.set(p.id, s);
  }
  // A stubby or swept wing lifts less for its angle, and stalls the later.
  const shaped = parts.filter(p => spec(p).wing && p.shape);
  if (shaped.length) {
    const own = aspects ?? wingAspects(parts);
    for (const p of shaped) {
      const share = liftSlopeShare(p, own.get(p.id) ?? panelAspect(p));
      if (share === 1) continue;
      const s = sections.get(p.id) ?? {...CLEAN};
      s.liftShare *= share;
      s.stallShift += Math.min(LATER_STALL, SURFACE_STALL * (1 / share - 1));
      // The engine moves the stall on the side the camber lifts to: that of a wing turned over is below.
      s.camber ||= side(p) * 1e-9;
      sections.set(p.id, s);
    }
  }
  if (spoilers > 0)
    for (const p of parts) {
      if (!spec(p).spoilers) continue;
      const s = sections.get(p.id) ?? {...CLEAN};
      s.liftShare *= 1 - SPOILER_LIFT_DUMP * spoilers;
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
/**
 * How a shaped control surface at `angle` (rad) meets the flow: not as a panel turned on its own, which would stall
 * at a third of its travel behind a wing at a high angle of attack, but as the camber of the section it is cut from.
 * It lifts as much for its angle, about mid-chord (sectionCamberLift), and lets go when the section does. Every other
 * surface is turned. `pressure`: the dynamic pressure (Pa) it works against, none known when absent.
 */
export function deflected(
  p: Shaped,
  angle: number,
  section: WingSectionState | undefined,
  pressure = 0
): {angle: number; section: WingSectionState | undefined} {
  if (!angle || !p.shape || p.shape.kind === 'body') return {angle, section};
  const moved = p.shape.kind === 'cut' || (p.shape.kind === 'wing' && p.shape.moves === 'all');
  if (!moved) return {angle, section};
  // The jack gives way where the air presses harder than it can: at speed the surface moves less.
  const light = p.shape.kind === 'cut' ? p.shape.panel.light : p.shape.kind === 'wing' && p.shape.light,
    most = pressure > 0 ? (light ? CABLE_LOAD : JACK_LOAD) / (pressure * SURFACE_SLOPE) : Infinity,
    turn = Math.max(-most, Math.min(most, angle));
  if (p.shape.kind !== 'cut') return {angle: turn, section};
  const s = section ?? CLEAN;
  return {angle: 0, section: {...s, camber: s.camber + SURFACE_SLOPE * turn}};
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
