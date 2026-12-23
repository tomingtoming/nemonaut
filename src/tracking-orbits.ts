import * as T from 'three';
import {PLANET, center} from './planet.js';
import {bodyOrbitState} from './celestial.js';

// Osculating two-body conics, in common planet-centered coordinates (meters).
// Curves are geometry, not predictions of drag, propulsion or collision response.
export type OrbitSegment = [T.Vector3Tuple, T.Vector3Tuple];
export interface OrbitSegmentOptions {
  stopped?: boolean;
  limit?: number;
  samples?: number;
  time?: number;
}
export function orbitSegments(
  position: T.Vector3,
  velocity: T.Vector3,
  {stopped = false, limit = 12 * PLANET.radius, samples = 720, time = 0}: OrbitSegmentOptions = {}
): OrbitSegment[] {
  if (stopped) return [];
  const orbit = bodyOrbitState(position, velocity, time),
    body = orbit.body,
    r = orbit.r,
    normal = r.clone().cross(orbit.relativeVelocity),
    offset = orbit.center.clone().sub(center);
  limit = Math.min(limit, body.sphereOfInfluence ?? Infinity);
  if (!Number.isFinite(orbit.p) || orbit.p < 1 || normal.lengthSq() < 1) return [];
  normal.normalize();
  const x = orbit.eccentricity > 1e-7 ? orbit.evec.clone().normalize() : r.clone().normalize(),
    y = normal.clone().cross(x).normalize();
  const e = orbit.eccentricity,
    extent = e < 1 ? Math.PI : Math.acos(-1 / e) - 1e-5,
    segments: OrbitSegment[] = [];
  let previous: T.Vector3 | null = null;
  for (let i = 0; i <= samples; i++) {
    const angle = -extent + (2 * extent * i) / samples,
      denominator = 1 + e * Math.cos(angle),
      radius = orbit.p / denominator;
    const point =
      denominator > 0 && radius >= body.radius && radius <= limit
        ? x
            .clone()
            .multiplyScalar(radius * Math.cos(angle))
            .addScaledVector(y, radius * Math.sin(angle))
        : null;
    if (point && previous) {
      const delta = point.clone().sub(previous),
        t = T.MathUtils.clamp(-previous.dot(delta) / delta.lengthSq(), 0, 1),
        nearest = previous.clone().addScaledVector(delta, t);
      if (nearest.length() >= body.radius)
        segments.push([previous.clone().add(offset).toArray(), point.clone().add(offset).toArray()]);
    }
    previous = point;
  }
  return segments;
}
/**
 * A point as the maps show it: screen right, up and toward the viewer. The globe stands on its axis: north
 * (+x of the world) is up, `pitch` is the latitude the viewer looks from (90 degrees: straight above the
 * north pole) and `yaw` turns the view about the axis; at 0, 0 the launch site's side (+y) faces the viewer
 * and east (+z) is on the right.
 */
export function projectTrackingPoint(point: readonly number[], yaw: number, pitch: number): T.Vector3Tuple {
  const [y, z, x] = point,
    xx = Math.cos(yaw) * x + Math.sin(yaw) * z,
    zz = -Math.sin(yaw) * x + Math.cos(yaw) * z;
  return [xx, Math.cos(pitch) * y - Math.sin(pitch) * zz, Math.sin(pitch) * y + Math.cos(pitch) * zz];
}
