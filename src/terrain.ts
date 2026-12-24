// The ground of a body that is no smooth ball: how high it stands over the ball, and how it slopes. Only a body
// with a height function of its own has any (the red planet, azuki-ground.ts); of every other one the ground is
// the ball itself, and the answers here are 0 and null. Whoever means "over the ground" asks here (contact, legs,
// parachutes, landing pilots, the limits of time warp); air, orbits and maps go by the ball. Pure.
import * as T from 'three';
import {HIGHEST, groundHeight as azukiHeight, groundSlope as azukiSlope} from './azuki-ground.js';
import {bodyState, referenceBody, type CelestialBody} from './celestial.js';
import {surfaceOrientation} from './surface-frame.js';
/**
 * Metres of ground over the ball in a unit direction of the body's own turning axes, never below 0; `slope`
 * takes its gradient along the ground there (metres a metre, three numbers).
 */
export type HeightField = (x: number, y: number, z: number, slope?: number[]) => number;
const fields = new Map<string, HeightField>([
  ['azuki', (x, y, z, slope) => (slope ? azukiSlope(x, y, z, slope) : azukiHeight(x, y, z))]
]);
/** How well a hull holds on the ground: on a ball a level floor's 0.3; on real slopes rock and sand grip (26 degrees). */
export const GRIP = {ball: 0.3, relief: 0.5} as const;
/** Gives a body its ground (null: the ball again). */
export function shapeGround(id: string, field: HeightField | null): void {
  if (field) fields.set(id, field);
  else fields.delete(id);
}
type Body = Pick<CelestialBody, 'id' | 'radius'>;
const slope = [0, 0, 0];
/** No ground of the body stands higher over the ball than this (m). */
export const highestGround = (body: Pick<CelestialBody, 'id'>): number => (hasRelief(body) ? HIGHEST : 0);
/** Whether a body has a ground of its own. */
export const hasRelief = (body: Pick<CelestialBody, 'id'>): boolean => fields.has(body.id);
/** Slopes (the tangent of) a craft lands on: up to here any place does, and beyond the other a chosen one is refused. */
const LEVEL = Math.tan((4 * Math.PI) / 180),
  STEEP = Math.tan((12 * Math.PI) / 180);
/** How steep the ground is in a direction of the body's own axes (metres a metre). */
export function steepness(unit: T.Vector3, body: Pick<CelestialBody, 'id'>): number {
  fields.get(body.id)?.(unit.x, unit.y, unit.z, slope);
  return hasRelief(body) ? Math.hypot(slope[0], slope[1], slope[2]) : 0;
}
/** Whether the ground there is too steep to land on. */
export const tooSteep = (unit: T.Vector3, body: Pick<CelestialBody, 'id'>): boolean =>
  steepness(unit, body) > STEEP;
/**
 * The place nearest to a direction (the body's own axes) that is level enough to land on, looked for in rings out to
 * `reach` metres; the most level one seen where none is. On a ball the place itself.
 */
export function levelNear(unit: T.Vector3, body: Body, reach = 4000): T.Vector3 {
  if (!hasRelief(body)) return unit;
  let best = unit,
    least = steepness(unit, body);
  if (least <= LEVEL) return unit;
  const east = new T.Vector3(1, 0, 0).cross(unit);
  if (east.lengthSq() < 1e-6) east.set(0, 0, 1);
  east.normalize();
  const north = unit.clone().cross(east);
  for (let r = 150; r <= reach; r *= 1.35)
    for (let k = 0; k < 16; k++) {
      const a = (k * Math.PI) / 8,
        at = unit
          .clone()
          .addScaledVector(east, (r * Math.cos(a)) / body.radius)
          .addScaledVector(north, (r * Math.sin(a)) / body.radius)
          .normalize(),
        steep = steepness(at, body);
      if (steep <= LEVEL) return at;
      if (steep < least) [best, least] = [at, steep];
    }
  return best;
}
/** The ground of a body in a direction of its own axes, metres over the ball. */
export function reliefAt(unit: T.Vector3, body: Pick<CelestialBody, 'id'>): number {
  return fields.get(body.id)?.(unit.x, unit.y, unit.z) ?? 0;
}
/** The ground under a point in space, metres over the ball. */
export function groundHeight(point: T.Vector3, time = 0, body: Body = referenceBody(point, time)): number {
  return groundUnder(point, time, body)?.height ?? 0;
}
export interface GroundUnder {
  /** Metres over the ball. */
  height: number;
  /** Straight away from the ground there, and straight up. */
  normal: T.Vector3;
  up: T.Vector3;
}
/** The ground under a point and its slope; null where the ground is the ball. */
export function groundUnder(
  point: T.Vector3,
  time = 0,
  body: Pick<CelestialBody, 'id'> = referenceBody(point, time)
): GroundUnder | null {
  const field = fields.get(body.id);
  if (!field) return null;
  const turn = surfaceOrientation(time, body),
    up = point.clone().sub(bodyState(body, time).position).normalize(),
    own = up.clone().applyQuaternion(turn.clone().invert()),
    height = field(own.x, own.y, own.z, slope),
    normal = own.set(slope[0], slope[1], slope[2]).applyQuaternion(turn).negate().add(up).normalize();
  return {height, normal, up};
}
