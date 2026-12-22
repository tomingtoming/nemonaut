import {mapPointEpoch} from './maneuver.js';
import type {Vector3} from 'three';
import type {OrbitState} from './celestial.js';
export interface RelativeOrbitNode {
  label: 'AN' | 'DN';
  position: Vector3;
  epoch: number | null;
}
export interface RelativeOrbitPlane {
  inclination: number;
  nodes: RelativeOrbitNode[];
}
/**
 * The plane of orbit `o` against the plane with the unit normal `reference` (a target's orbit, or the
 * equator's north): the angle between them and the points where the orbit crosses it, each with the time
 * of its next pass. AN: going over to the side `reference` points to. No crossings for the same plane.
 */
export function planeCrossings(o: OrbitState, reference: Vector3): RelativeOrbitPlane | null {
  if (o.normal.lengthSq() < 0.5 || reference.lengthSq() < 0.5 || o.p < 1) return null;
  const dot = Math.max(-1, Math.min(1, o.normal.dot(reference))),
    inclination = (Math.acos(dot) * 180) / Math.PI,
    line = o.normal.clone().cross(reference);
  if (line.lengthSq() < 1e-10) return {inclination, nodes: []};
  line.normalize();
  const x = o.eccentricity > 1e-7 ? o.evec.clone().normalize() : o.r.clone().normalize(),
    y = o.normal.clone().cross(x),
    nodes: RelativeOrbitNode[] = [];
  for (const sign of [1, -1]) {
    const direction = line.clone().multiplyScalar(sign),
      cos = direction.dot(x),
      sin = direction.dot(y),
      den = 1 + o.eccentricity * cos,
      r = o.p / den;
    if (den <= 0 || r < o.body.radius || r > (o.body.sphereOfInfluence ?? Infinity)) continue;
    const velocity = x
        .clone()
        .multiplyScalar(-sin)
        .addScaledVector(y, o.eccentricity + cos),
      position = direction.multiplyScalar(r).add(o.center);
    let epoch: number | null = null;
    try {
      epoch = mapPointEpoch(o, position);
    } catch {}
    nodes.push({label: velocity.dot(reference) > 0 ? 'AN' : 'DN', position, epoch});
  }
  return {inclination, nodes};
}
export function relativeOrbitPlane(
  o: OrbitState,
  target: OrbitState | null | undefined
): RelativeOrbitPlane | null {
  return target && o.bodyId === target.bodyId ? planeCrossings(o, target.normal) : null;
}
