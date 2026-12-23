import * as T from 'three';
import {DELIVERY_SITE, deliverySitePosition, type DeliverySite} from './delivery-sites.js';
import {PRIMARY, bodyState} from './celestial.js';
// Match the map's orthographic view basis, with the site facing the viewer.
/** Orthographic map view angles (radians) that put a delivery site facing the viewer. */
export interface MapView {
  yaw: number;
  pitch: number;
}
export function deliveryMapView(time: number, site: DeliverySite = DELIVERY_SITE): MapView {
  const up = deliverySitePosition(time, site).sub(bodyState(PRIMARY, time).position).normalize();
  return {yaw: Math.atan2(-up.x, up.z), pitch: Math.asin(Math.max(-1, Math.min(1, up.y)))};
}

/** Sine of the least angle between the line of sight and an orbit's plane that shows it as an orbit. */
const OPEN_ENOUGH = Math.sin((22 * Math.PI) / 180),
  /** The angle it is opened to. */
  OPEN_TO = (38 * Math.PI) / 180;
const sight = (yaw: number, pitch: number) =>
  new T.Vector3(-Math.cos(pitch) * Math.sin(yaw), Math.sin(pitch), Math.cos(pitch) * Math.cos(yaw));
/**
 * The view that shows an orbit with this normal as an open ellipse: `view` where it already does, else
 * tilted to it from the side `yaw`, `pitch` look from.
 */
export function openOrbitView(
  normal: T.Vector3,
  view: Pick<MapView, 'yaw' | 'pitch'>,
  yaw: number,
  pitch: number
): Pick<MapView, 'yaw' | 'pitch'> {
  if (Math.abs(sight(view.yaw, view.pitch).dot(normal)) >= OPEN_ENOUGH) return view;
  const from = sight(yaw, pitch),
    side = from.dot(normal) < 0 ? -1 : 1,
    along = from.clone().projectOnPlane(normal);
  if (along.lengthSq() < 1e-6) return {yaw, pitch};
  const to = along
    .normalize()
    .multiplyScalar(Math.cos(OPEN_TO))
    .addScaledVector(normal, side * Math.sin(OPEN_TO));
  return {yaw: Math.atan2(-to.x, to.z), pitch: Math.asin(Math.max(-1, Math.min(1, to.y)))};
}
