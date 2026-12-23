// A place on the ground of a body as the player names it: latitude and longitude in the body's own rotating
// frame. North is +X; longitude 0 is the launch pad's meridian on the home planet and the same direction
// (+Y at any time, the Moon does not turn here) on the Moon, positive towards the east. Pure.
import * as T from 'three';
import {MOON, PRIMARY, type CelestialBody, type CelestialBodyId} from './celestial.js';
import {fixedToInertial, inertialToFixed} from './surface-frame.js';
export interface SurfacePoint {
  body: CelestialBodyId;
  /** Degrees, north positive. */
  latitude: number;
  /** Degrees from −180 to 180, east positive. */
  longitude: number;
}
const DEG = 180 / Math.PI;
export const bodyOf = (id: CelestialBodyId): CelestialBody => (id === 'moon' ? MOON : PRIMARY);
/** The unit vector of the point in the body's fixed frame. */
export function pointUnit(p: Pick<SurfacePoint, 'latitude' | 'longitude'>): T.Vector3 {
  const lat = p.latitude / DEG,
    lon = p.longitude / DEG;
  return new T.Vector3(Math.sin(lat), Math.cos(lat) * Math.cos(lon), Math.cos(lat) * Math.sin(lon));
}
export function pointFromUnit(body: CelestialBodyId, unit: T.Vector3): SurfacePoint {
  const u = unit.clone().normalize();
  return {
    body,
    latitude: Math.asin(T.MathUtils.clamp(u.x, -1, 1)) * DEG,
    longitude: Math.atan2(u.z, u.y) * DEG
  };
}
/** The point of the ground below an inertial position. */
export const pointBelow = (position: T.Vector3, time: number, body: CelestialBodyId): SurfacePoint =>
  pointFromUnit(body, inertialToFixed(position, time, bodyOf(body)));
/** Where the point is at `time`, `height` metres above the ground (inertial frame). */
export function pointPosition(p: SurfacePoint, time: number, height = 0): T.Vector3 {
  const body = bodyOf(p.body);
  return fixedToInertial(pointUnit(p).multiplyScalar(body.radius + height), time, body);
}
/** Metres along the ground between two points of one body. */
export const pointDistance = (a: SurfacePoint, b: SurfacePoint): number =>
  pointUnit(a).angleTo(pointUnit(b)) * bodyOf(a.body).radius;
/** '北緯 12.34° / 東経 56.78°'. */
export function pointText(p: Pick<SurfacePoint, 'latitude' | 'longitude'>): string {
  return (
    (p.latitude < 0 ? '南緯 ' : '北緯 ') +
    Math.abs(p.latitude).toFixed(2) +
    '° / ' +
    (p.longitude < 0 ? '西経 ' : '東経 ') +
    Math.abs(p.longitude).toFixed(2) +
    '°'
  );
}
/** The same, checked: numbers typed by the player or read from a file. Null when it is no place on a body. */
export function validPoint(value: unknown): SurfacePoint | null {
  if (!value || typeof value !== 'object') return null;
  const {body, latitude, longitude}: {[K in keyof SurfacePoint]?: unknown} = value;
  if (
    (body !== 'moon' && body !== 'planet') ||
    typeof latitude !== 'number' ||
    typeof longitude !== 'number' ||
    !(Math.abs(latitude) <= 90) ||
    !(Math.abs(longitude) <= 360)
  )
    return null;
  return {body, latitude, longitude: ((((longitude + 180) % 360) + 360) % 360) - 180};
}
