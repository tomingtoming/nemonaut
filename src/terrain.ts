// The ground of a body that is no smooth ball: how high it stands over the ball, and how it slopes. Only a body
// with a height function of its own has any (the red planet, azuki-ground.ts); of every other one the ground is
// the ball itself, and the answers here are 0 and null. Whoever means "over the ground" asks here (contact, legs,
// parachutes, landing pilots, the limits of time warp); air, orbits and maps go by the ball. Pure.
import * as T from 'three';
import {HIGHEST, PLAIN, groundHeight as azukiHeight, groundSlope as azukiSlope} from './azuki-ground.js';
import {OBORO_HIGHEST, OBORO_PLAIN, oboroHeight, oboroSlope} from './oboro-ground.js';
import {bodyState, referenceBody, type CelestialBody} from './celestial.js';
import {surfaceOrientation} from './surface-frame.js';
/**
 * Metres of ground over the ball in a unit direction of the body's own turning axes, never below 0; `slope`
 * takes its gradient along the ground there (metres a metre, three numbers).
 */
export type HeightField = (x: number, y: number, z: number, slope?: number[]) => number;
const fields = new Map<string, HeightField>([
  ['azuki', (x, y, z, slope) => (slope ? azukiSlope(x, y, z, slope) : azukiHeight(x, y, z))],
  ['oboro', (x, y, z, slope) => (slope ? oboroSlope(x, y, z, slope) : oboroHeight(x, y, z))]
]);
/** How well a hull holds on the ground: on a ball a level floor's 0.3; on real slopes rock and sand grip (26 degrees). */
export const GRIP = {ball: 0.3, relief: 0.5} as const;
/** Gives a body its ground (null: the ball again). */
export function shapeGround(id: string, field: HeightField | null): void {
  if (field) fields.set(id, field);
  else fields.delete(id);
}
const prints = new Map<HeightField, string>();
/**
 * A short mark of a body's ground, from its heights at places all over it: a save keeps the one a craft stood on, so
 * that a later game knows whether that ground has been reshaped. '' where the ground is the ball.
 */
export function groundPrint(id: string): string {
  const field = fields.get(id);
  if (!field) return '';
  let print = prints.get(field);
  if (print === undefined) {
    let hash = 0x811c9dc5;
    for (let i = 0; i < 400; i++) {
      // (Spread evenly over the ball; heights to a quarter of a metre.)
      const x = 1 - (2 * i + 1) / 400,
        round = Math.sqrt(1 - x * x),
        turn = i * 2.399963229728653;
      hash = Math.imul(
        hash ^ Math.round(4 * field(x, round * Math.cos(turn), round * Math.sin(turn))),
        0x01000193
      );
    }
    prints.set(field, (print = (hash >>> 0).toString(36)));
  }
  return print;
}
type Body = Pick<CelestialBody, 'id' | 'radius'>;
const slope = [0, 0, 0];
/** No ground of the body stands higher over the ball than this (m). */
export const highestGround = (body: Pick<CelestialBody, 'id'>): number =>
  !hasRelief(body) ? 0 : body.id === 'oboro' ? OBORO_HIGHEST : HIGHEST;
/** Where most of its ground lies over the ball (m). */
export const plainGround = (body: Pick<CelestialBody, 'id'>): number =>
  !hasRelief(body) ? 0 : body.id === 'oboro' ? OBORO_PLAIN : PLAIN;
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
/**
 * From the ground under a point: how high the land stands in a level direction (the tangent of the angle, from 3 to
 * 40 km off). For the choice of a view.
 */
export function skylineFrom(point: T.Vector3, time: number, body: Body): (level: T.Vector3) => number {
  const back = surfaceOrientation(time, body).invert(),
    from = point.clone().sub(bodyState(body, time).position).normalize().applyQuaternion(back),
    here = reliefAt(from, body),
    way = new T.Vector3(),
    at = new T.Vector3();
  return level => {
    way.copy(level).applyQuaternion(back);
    let most = -1;
    for (const far of [3000, 6000, 12000, 22000, 40000]) {
      at.copy(from)
        .addScaledVector(way, far / body.radius)
        .normalize();
      most = Math.max(most, (reliefAt(at, body) - here - far ** 2 / (2 * body.radius)) / far);
    }
    return most;
  };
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
