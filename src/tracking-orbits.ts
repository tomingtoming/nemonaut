import * as T from 'three';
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
