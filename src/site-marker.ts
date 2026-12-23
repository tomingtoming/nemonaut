import * as T from 'three';
import {PRIMARY, bodyState} from './celestial.js';
import {DELIVERY_SITE, deliverySitePosition, type DeliverySite} from './delivery-sites.js';
// A HUD beacon anchored three metres over the site; not a physical structure.
export function projectDeliverySite(
  camera: T.Camera,
  time: number,
  width: number,
  height: number,
  site: DeliverySite = DELIVERY_SITE
): {x: number; y: number} | null {
  return projectGround(camera, time, width, height, deliverySitePosition(time, site));
}
/** Where a point three metres over `ground` (a place on the planet) is in the picture; null when it is not. */
export function projectGround(
  camera: T.Camera,
  time: number,
  width: number,
  height: number,
  ground: T.Vector3
): {x: number; y: number} | null {
  if (!(width > 0 && height > 0)) return null;
  const center = bodyState(PRIMARY, time).position,
    point = ground.clone().addScaledVector(ground.clone().sub(center).normalize(), 3);
  const origin = camera.getWorldPosition(new T.Vector3()),
    direction = point.clone().sub(origin),
    length = direction.length();
  if (length < 1e-6) return null;
  const hit = new T.Ray(origin, direction.normalize()).intersectSphere(
    new T.Sphere(center, PRIMARY.radius),
    new T.Vector3()
  );
  if (hit && hit.distanceTo(origin) < length - 0.01) return null;
  // In front of the camera: its depth after the projection does not say so (the depth buffer is reversed).
  if (point.clone().applyMatrix4(camera.matrixWorldInverse).z >= 0) return null;
  const p = point.project(camera);
  if (Math.abs(p.x) > 0.96 || Math.abs(p.y) > 0.92) return null;
  return {x: ((p.x + 1) * width) / 2, y: ((1 - p.y) * height) / 2};
}
