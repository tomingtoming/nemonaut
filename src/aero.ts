import {foldedBox, isFolded} from './solar-wings.js';
import {wingLoads, type WingSectionState} from './wing-loads.js';
import {
  panelAspect,
  sectionSound,
  wingAspects,
  wingSurfaces,
  wingThickness,
  type AspectPart,
  type WingSurface
} from './wing-aspect.js';
import {deflected, wingSections} from './wing-section.js';
import * as T from 'three';
import type {Shaped} from './shape.js';
import {spec, type PartVector} from './catalog.js';
import {fuelMass, type FuelMap} from './resources.js';
import {partRotation, partPointToVessel} from './part-frame.js';
export {partRotation} from './part-frame.js';
/** Minimal part shape for pose helpers: catalogue type plus local position and Euler rotation. */
export interface AeroPart extends Shaped {
  p: PartVector;
  r: PartVector;
  solarOpen?: boolean;
}
export interface MassPart extends Pick<AeroPart, 'type' | 'shape'> {
  id: string;
  fuelLoad?: number;
}
export type ControlAxisName = 'pitch' | 'yaw' | 'roll';
export type ControlAxes = Record<ControlAxisName, boolean>;
export type ControlCommands = Partial<Record<ControlAxisName, number>>;
export interface ControlPart extends AeroPart {
  controlEnabled?: boolean;
  controlPitch?: boolean;
  controlYaw?: boolean;
  controlRoll?: boolean;
  controlLimit?: number;
}
export interface AeroAnalysis {
  area: number;
  chord: number;
  weight: number;
}
export interface NeutralPoint {
  center: T.Vector3;
  staticMargin: number;
}
export interface SurfaceForce {
  force: T.Vector3;
  alpha: number;
  cl: number;
  stalled: boolean;
}
export function partMass(
  p: MassPart,
  fuel: FuelMap | number = 1,
  ballast = 0,
  thermal: ReadonlyMap<string, {ablator?: number}> | null = null
): number {
  const d = spec(p);
  return (
    d.mass + fuelMass(p, fuel) + (d.ballast || 0) * ballast + (thermal?.get(p.id)?.ablator ?? d.ablator ?? 0)
  );
}
export function partCenter(p: AeroPart): T.Vector3 {
  const d = spec(p);
  // A folded solar wing is a pack at its root.
  return partPointToVessel(p, isFolded(p) ? foldedBox(p.type).center : d.massCenter || [0, 0, 0]);
}
/**
 * The middle of a part's box, for everything that measures out its extent. The catalogue's boxes stand about the
 * mass centre; a shaped part's box is its shape's, about its datum, and its mass centre may lie off the middle.
 */
export function boxCenter(p: AeroPart): T.Vector3 {
  return p.shape ? partPointToVessel(p, [0, 0, 0]) : partCenter(p);
}
export function aeroPoint(p: AeroPart): T.Vector3 {
  const d = spec(p);
  return partPointToVessel(p, d.ac || [0, 0, 0]);
}
/** Wing area of a craft: all surfaces, and weighted by how level they lie, with their mean chord. */
export function aeroAnalysis(parts: readonly AeroPart[]): AeroAnalysis {
  let weight = 0,
    chord = 0,
    area = 0;
  for (const p of parts) {
    const d = spec(p);
    if (!d.wing) continue;
    const normal = new T.Vector3(0, 0, 1).applyQuaternion(partRotation(p)),
      w = d.wing * normal.y ** 2;
    weight += w;
    chord += w * (d.chord || 1);
    area += d.wing;
  }
  chord /= weight || 1;
  return {area, chord, weight};
}
/** Airspeed (m/s) of the workshop's stability analysis: well below the transonic rise. */
const ANALYSIS_SPEED = 80;
/**
 * Longitudinal stability of a craft for the workshop readout. `center` is the neutral point: the point
 * along the craft about which the surfaces' pitching moment does not change with the angle of attack. It
 * is found as the flight does it, from the surfaces' forces (with the aspect ratios of their groups and the
 * downwash they put on each other) at two
 * angles of attack a little apart in sea-level air, so the tail's smaller lift slope and every surface's
 * own aerodynamic centre count. `body`, when given, adds the body's force and moment about the centre of
 * mass at a flow (body-drag.ts bodyDrag) for the same air: its lift and destabilising moment. `staticMargin` is its distance behind the centre of mass in chords of the
 * main wing (the widest level surface's chord): positive when the craft is stable, null without level
 * surfaces. About as costly as a few physics steps' wing loads, so it is not part of statistics(), which
 * every step reads.
 */
export function neutralPoint(
  parts: readonly AspectPart[],
  com: T.Vector3,
  body?: (flow: T.Vector3, density: number, soundSpeed: number) => {force: T.Vector3; moment: T.Vector3}
): NeutralPoint | null {
  const aspects = wingAspects(parts),
    surfaces = wingSurfaces(parts),
    // Flow along the craft at 1 and 3 degrees of attack.
    flows = [1, 3].map(degrees => {
      const alpha = T.MathUtils.degToRad(degrees);
      return new T.Vector3(0, -Math.sin(alpha), Math.cos(alpha)).multiplyScalar(ANALYSIS_SPEED);
    }),
    // Lift is across each flow, as the flight's is across its path.
    [upLow, upHigh] = flows.map(flow => new T.Vector3(0, flow.z, -flow.y).normalize()),
    center = new T.Vector3(),
    // The surfaces' forces at both flows, with the downwash between them.
    [lows, highs] = flows.map(flow =>
      craftSurfaceForces(parts, {velocity: flow, density: 1.225, soundSpeed: 340, aspects, surfaces})
    ),
    [bodyLow, bodyHigh] = flows.map(flow =>
      body ? body(flow, 1.225, 340) : {force: new T.Vector3(), moment: new T.Vector3()}
    );
  let weight = 0,
    chord = 0,
    lift = 0,
    moment = 0;
  for (const p of parts) {
    const d = spec(p);
    if (!d.wing) continue;
    const rotation = partRotation(p),
      normal = new T.Vector3(0, 0, 1).applyQuaternion(rotation),
      w = d.wing * normal.y ** 2,
      point = aeroPoint(p),
      arm = point.clone().sub(com),
      low = lows.get(p.id)?.force ?? new T.Vector3(),
      high = highs.get(p.id)?.force ?? new T.Vector3();
    center.addScaledVector(point, w);
    weight += w;
    if (normal.y ** 2 > 0.5) chord = Math.max(chord, d.chord || 1);
    lift += high.dot(upHigh) - low.dot(upLow);
    moment += arm.clone().cross(high).x - arm.clone().cross(low).x;
  }
  lift += bodyHigh.force.dot(upHigh) - bodyLow.force.dot(upLow);
  moment += bodyHigh.moment.x - bodyLow.moment.x;
  if (!weight || lift <= 0) return null;
  // A pitch-down moment (+x) growing with lift puts the neutral point behind the centre of mass.
  const behind = moment / lift;
  center.divideScalar(weight).setZ(com.z - behind);
  return {center, staticMargin: behind / (chord || 1)};
}
/**
 * How far (degrees) a flap of `type` stands at `position`: its setting at a whole stage, and between two
 * stages as it travels from one to the next (Flight.flapPosition).
 */
export function flapSetting(part: Shaped, position: number): number {
  const angles = spec(part).flapAngles;
  if (!angles || !(position > 0)) return 0;
  const stage = Math.min(Math.floor(position), angles.length),
    from = stage ? angles[stage - 1] : 0;
  return stage >= angles.length ? from : from + (angles[stage] - from) * (position - stage);
}
/** Positive local X rotation moves the trailing edge toward local -Z. Keep mirrored panels down together. */
export function flapDeflection(p: AeroPart, stage: number): number {
  const degrees = flapSetting(p, stage);
  if (!degrees) return 0;
  const normal = new T.Vector3(0, 0, 1).applyQuaternion(partRotation(p));
  return T.MathUtils.degToRad(normal.y < 0 ? -degrees : degrees);
}
/**
 * The forces on every wing part of a craft flying at `velocity` (the craft's frame, every part alike),
 * with the downwash the surfaces put on each other (engine/src/wing.rs wing_batch), by part id.
 * `deflection` turns a panel about its hinge; `sections` give flaps and spoilers.
 */
export function craftSurfaceForces<P extends AspectPart>(
  parts: readonly P[],
  {
    velocity,
    density,
    soundSpeed,
    deflection = () => 0,
    aspects = wingAspects(parts),
    surfaces = wingSurfaces(parts),
    sections = wingSections(parts, () => 0, 0, aspects)
  }: {
    velocity: T.Vector3;
    density: number;
    soundSpeed: number;
    deflection?: (p: P) => number;
    aspects?: ReadonlyMap<string, number>;
    surfaces?: ReadonlyMap<string, WingSurface>;
    sections?: ReadonlyMap<string, WingSectionState>;
  }
): Map<string, SurfaceForce> {
  const wings = parts.filter(p => spec(p).wing),
    loads = wingLoads(
      wings.map(p => {
        const wake = surfaces.get(p.id);
        return {
          orientation: partRotation(p),
          velocity,
          medium: density,
          ...deflected(p, deflection(p), sections.get(p.id), (density * velocity.lengthSq()) / 2),
          area: spec(p).wing ?? 0,
          aspect: aspects.get(p.id) ?? panelAspect(p),
          soundSpeed: sectionSound(p, soundSpeed),
          thickness: wingThickness(p),
          surface: wake && {...wake, point: aeroPoint(p)}
        };
      })
    );
  return new Map(wings.map((p, i) => [p.id, loads[i]]));
}
/** `soundSpeed` (m/s) is that of the fluid (planet.ts atmosphere(); Infinity in water). */
export function surfaceForce(
  p: Pick<AeroPart, 'type' | 'shape'>,
  orientation: T.Quaternion,
  velocity: T.Vector3,
  density: number,
  soundSpeed: number,
  deflection = 0,
  /** Aspect ratio of the surface the part belongs to; on its own, the part as a half wing. */
  aspect?: number,
  /** High-lift and spoiler state of the section (wing-section.ts); clean when absent. */
  section?: WingSectionState
): SurfaceForce {
  const area = spec(p).wing;
  const [result] = wingLoads([
    {
      orientation,
      velocity,
      medium: density,
      angle: deflection,
      area: area ?? NaN,
      aspect: aspect ?? (area === undefined ? NaN : panelAspect(p)),
      soundSpeed: sectionSound(p, soundSpeed),
      thickness: area === undefined ? NaN : wingThickness(p),
      section
    }
  ]);
  if (area === undefined && Number.isNaN(result.force.x)) throw Error('翼面積のない部品です');
  return result;
}
/** Lift slope per radian of the surfaces below the stall (cl = 4.5·alpha in surfaceForce). */
export const SURFACE_LIFT_SLOPE = 4.5;
/** Angle of attack (rad) at which a surface stalls: its lift peaks there (engine/src/wing.rs). */
export const SURFACE_STALL_ANGLE = (15 * Math.PI) / 180;
/**
 * Factor (0..1] on the force of one of `surfaces` lifting surfaces for a physics step of `dt` (s), so
 * that the step stays stable when the fluid is dense. Near zero angle of attack the force
 * of a surface with `area` (m²) at `speed` (m/s) through a fluid of `density` changes with the flow
 * across it like a damper of about density·speed·area·(lift slope / 2 + flat-plate drag 1.2) N per
 * m/s. An explicit step overshoots such a damper once dt·k/m exceeds 1, where 1/m is the craft's
 * `inverseEffectiveMass` (1/m + (r×n)·I⁻¹(r×n)) at the surface across its plane: the cross flow would
 * reverse within one step and the craft would flutter with growing speed. Real fluid forces cannot
 * reverse the flow within a step, so the force is scaled down to the critically damped step, shared
 * among all surfaces. Ordinary surfaces in air and in water stay far below this (factor exactly 1);
 * it acts on light parts with large surfaces moving fast through water, such as a broken-off wing.
 */
export function surfaceForceScale(
  density: number,
  speed: number,
  area: number,
  inverseEffectiveMass: number,
  dt: number,
  surfaces = 1
): number {
  const stiffness = density * speed * area * (SURFACE_LIFT_SLOPE / 2 + 1.2),
    ratio = dt * inverseEffectiveMass * stiffness * Math.max(1, surfaces);
  return ratio > 1 ? 1 / ratio : 1;
}
export function controlAxes(p: ControlPart): ControlAxes {
  const axis = spec(p).controlAxis;
  return {
    pitch: p.controlPitch ?? (axis === 'auto' || axis === 'pitch'),
    yaw: p.controlYaw ?? (axis === 'auto' || axis === 'yaw'),
    roll: p.controlRoll ?? (axis === 'auto' || axis === 'roll')
  };
}
export function controlDeflection(p: ControlPart, com: T.Vector3, commands: ControlCommands): number {
  const d = spec(p);
  if (!d.controlAxis || p.controlEnabled === false) return 0;
  const n = new T.Vector3(0, 0, 1).applyQuaternion(partRotation(p)),
    moment = aeroPoint(p).sub(com).cross(n),
    axes = controlAxes(p);
  // Normalize only the enabled moment components. Single-axis defaults retain
  // their original full travel; mixed axes share the same bounded travel.
  const leverage = moment.length();
  moment.set(axes.pitch ? moment.x : 0, axes.yaw ? moment.y : 0, axes.roll ? moment.z : 0);
  if (moment.length() < Math.max(1e-9, leverage * 1e-8)) return 0;
  moment.normalize();
  const intent = new T.Vector3(commands.pitch || 0, commands.yaw || 0, commands.roll || 0);
  return (
    (T.MathUtils.clamp(moment.dot(intent), -1, 1) *
      (d.maxDeflection || (d.controlAxis === 'auto' ? 18 : 25)) *
      (p.controlLimit ?? 1) *
      Math.PI) /
    180
  );
}
