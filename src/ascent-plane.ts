// Orbital-plane geometry for the automatic ascent: the plane normal for a requested inclination
// at the launch point, and the inclination of a state vector. +X is celestial north.
import * as T from 'three';
const north = new T.Vector3(1, 0, 0);
/**
 * `southward` gives the other plane of that inclination through the point, the one a vessel flying
 * toward the equator's far side is in (in flight the plane nearer the current velocity is chosen).
 */
export function ascentPlane(up: T.Vector3, inclination: number, southward = false): T.Vector3 {
  if (!Number.isFinite(inclination) || inclination < 0 || inclination > 180)
    throw Error('Inclination outside 0–180 degrees');
  const east = north.clone().cross(up),
    cosLatitude = east.length();
  const eastward = Math.cos((inclination * Math.PI) / 180) / cosLatitude;
  if (!Number.isFinite(eastward) || Math.abs(eastward) > 1 + 1e-8)
    throw Error('この傾斜角の軌道は発射地点の緯度を通りません。傾斜角を緯度より大きくしてください');
  east.normalize();
  const poleward = up.clone().cross(east),
    e = T.MathUtils.clamp(eastward, -1, 1);
  const tangent = east
    .multiplyScalar(e)
    .addScaledVector(poleward, (southward ? -1 : 1) * Math.sqrt(Math.max(0, 1 - e * e)));
  return up.clone().cross(tangent).normalize();
}
/**
 * The plane of that inclination a vessel already flying joins: one through its position, the one of the
 * two its velocity is nearer to; and where none passes (it has drifted to a higher latitude than the
 * inclination, however little), the nearest one, into which the guidance then steers.
 */
export function joinedPlane(up: T.Vector3, velocity: T.Vector3, inclination: number): T.Vector3 {
  const across = Math.hypot(up.y, up.z),
    latitude = Math.atan2(up.x, across),
    tilt = (Math.min(inclination, 180 - inclination) * Math.PI) / 180;
  if (Math.abs(latitude) < tilt) {
    const normal = up.clone().cross(velocity),
      [a, b] = [false, true].map(south => ascentPlane(up, inclination, south));
    return normal.dot(b) > normal.dot(a) ? b : a;
  }
  // The normal leans away from the vessel by the inclination: the plane comes as near as it can.
  const lean = new T.Vector3(0, up.y, up.z).normalize().multiplyScalar(-Math.sign(latitude) * Math.sin(tilt));
  return north
    .clone()
    .multiplyScalar(Math.cos(tilt))
    .add(lean)
    .multiplyScalar(inclination > 90 ? -1 : 1)
    .normalize();
}
export function orbitInclination(radial: T.Vector3, velocity: T.Vector3): number | null {
  const h = radial.clone().cross(velocity);
  return h.lengthSq() > 1e-12 ? (Math.acos(T.MathUtils.clamp(h.normalize().x, -1, 1)) * 180) / Math.PI : null;
}
