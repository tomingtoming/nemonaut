import * as T from 'three';
import {bodyById} from './bodies.js';
import {PRIMARY, bodyState, referenceBody} from './celestial.js';
import {coastField, coastWater} from './coast.js';

// Our orbital plane is YZ: +X is north, and east at the UT=0 launch
// meridian (+Y) is +Z. This is an axis convention, not a copied KSP frame.
export type SurfaceBody = Pick<import('./celestial.js').CelestialBody, 'id'>;
export interface FrozenSurfaceSubject {
  pos: T.Vector3;
  q: T.Quaternion;
  stats: {com: T.Vector3};
}
export interface FrozenSurfaceState {
  pos: T.Vector3;
  q: T.Quaternion;
  vel: T.Vector3;
  omega: T.Vector3;
  turn: T.Quaternion;
}
export const PRIMARY_ROTATION_PERIOD = PRIMARY.rotationPeriod;
export const PRIMARY_ROTATION_RATE = (2 * Math.PI) / PRIMARY_ROTATION_PERIOD;

export function surfaceAngularVelocity(body: SurfaceBody = PRIMARY): T.Vector3 {
  const period = bodyById(body.id).rotationPeriod;
  return new T.Vector3(period ? (2 * Math.PI) / period : 0, 0, 0);
}
export function surfaceOrientation(time = 0, body: SurfaceBody = PRIMARY): T.Quaternion {
  const period = bodyById(body.id).rotationPeriod;
  return new T.Quaternion().setFromAxisAngle(
    new T.Vector3(1, 0, 0),
    period ? (time % period) * ((2 * Math.PI) / period) : 0
  );
}
// Planet-fixed departures: runway 2 km north, sea launch 4 km south of the pad.
export function launchSiteOrientation(environment: string): T.Quaternion {
  return new T.Quaternion().setFromAxisAngle(
    new T.Vector3(0, 0, 1),
    (environment === 'runway' ? -2000 : environment === 'water' ? 4000 : 0) / PRIMARY.radius
  );
}
export function fixedToInertial(point: T.Vector3, time = 0, body: SurfaceBody = PRIMARY): T.Vector3 {
  return point.clone().applyQuaternion(surfaceOrientation(time, body)).add(bodyState(body, time).position);
}
export function inertialToFixed(
  point: T.Vector3,
  time = 0,
  body: SurfaceBody = referenceBody(point, time)
): T.Vector3 {
  return point
    .clone()
    .sub(bodyState(body, time).position)
    .applyQuaternion(surfaceOrientation(time, body).invert());
}
// The launch basin of coast.ts (the nearest shore is 2 km south of the launch pad): its centre and radius,
// for scenery that is laid out around it. Where water is, is decided by coast.ts alone.
export const seaCenter = new T.Vector3(
  -Math.sin(12000 / PRIMARY.radius),
  Math.cos(12000 / PRIMARY.radius),
  0
);
export const seaRadius = 10000;
export function overWater(
  point: T.Vector3,
  time: number,
  body: SurfaceBody = referenceBody(point, time)
): boolean {
  if (body.id !== 'planet') return false;
  const fixed = inertialToFixed(point, time, body),
    scale = 1 / fixed.length();
  return coastWater(fixed.x * scale, fixed.y * scale, fixed.z * scale);
}

const coastGradient = [0, 0, 0];
// Local tangent to the shore; positive distances and the direction point onto land. The distance is the
// coast field over its slope: exact at the shore, an estimate far from it.
export function shoreline(point: T.Vector3, time: number) {
  const up = inertialToFixed(point, time, PRIMARY).normalize(),
    field = coastField(up.x, up.y, up.z, coastGradient),
    slope = new T.Vector3(coastGradient[0], coastGradient[1], coastGradient[2]);
  slope.addScaledVector(up, -slope.dot(up));
  const steepness = Math.max(slope.length(), 1e-6);
  return {
    distance: (-field * PRIMARY.radius) / steepness,
    inland: slope.multiplyScalar(-1 / steepness).applyQuaternion(surfaceOrientation(time))
  };
}

// Rigidly co-rotating sea/ground/atmosphere. Wind is not assumed. A point
// above the surface uses its own radius, not the radius of the point below.
export function surfaceVelocity(
  point: T.Vector3,
  time = 0,
  body: SurfaceBody = referenceBody(point, time)
): T.Vector3 {
  const state = bodyState(body, time);
  return surfaceAngularVelocity(body).cross(point.clone().sub(state.position)).add(state.velocity);
}
export function surfaceRelativeVelocity(
  point: T.Vector3,
  velocity: T.Vector3,
  time = 0,
  body: SurfaceBody = referenceBody(point, time)
): T.Vector3 {
  return velocity.clone().sub(surfaceVelocity(point, time, body));
}
// Add to physical acceleration only inside a co-rotating contact solver.
// Never apply these terms to the existing inertial Kepler integrator.
export function rotatingFrameCorrection(
  point: T.Vector3,
  relativeVelocity: T.Vector3,
  time = 0,
  body: SurfaceBody = referenceBody(point, time)
): T.Vector3 {
  const omega = surfaceAngularVelocity(body),
    r = point.clone().sub(bodyState(body, time).position);
  return omega
    .clone()
    .cross(relativeVelocity)
    .multiplyScalar(-2)
    .sub(omega.clone().cross(omega.clone().cross(r)));
}

// Damaged vessels retain their body-fixed pose, including airborne wrecks.
// They are suspended records, not falling debris, until recovery/termination.
export function frozenSurfaceState(v: FrozenSurfaceSubject, time: number, dt: number): FrozenSurfaceState {
  const body = referenceBody(v.pos, time),
    turn = surfaceOrientation(dt, body);
  const pos = fixedToInertial(inertialToFixed(v.pos, time, body), time + dt, body);
  const q = v.q.clone().premultiply(turn).normalize();
  const com = pos.clone().add(v.stats.com.clone().applyQuaternion(q));
  return {pos, q, vel: surfaceVelocity(com, time + dt, body), omega: surfaceAngularVelocity(body), turn};
}
