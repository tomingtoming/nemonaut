// The workshop camera: its named views, and the room it stays in. Keeps it above the hall floor: OrbitControls has no floor, so orbiting or panning
// could take the view under the deck. Applied after OrbitControls each frame, including its damping.
// No import-time side effects.
import {Vector3, type Box3} from 'three';
/** Lowest camera height above the floor plane, metres. */
export const WORKSHOP_CAMERA_CLEARANCE = 0.3;
/**
 * How far (m) under the floor the point may lie that the view turns about: on an upright phone, whose lower half is
 * covered by panels, the craft stands in the free upper half that way. The camera itself stays above the floor.
 */
export const TARGET_DEPTH = 3;
/** Raises the orbit target to its depth and the camera to the clearance; returns whether anything moved. */
export function keepAboveFloor(camera: Vector3, target: Vector3, floor: number): boolean {
  let moved = false;
  const deepest = floor - TARGET_DEPTH;
  if (target.y < deepest) {
    camera.y += deepest - target.y;
    target.y = deepest;
    moved = true;
  }
  const lowest = floor + WORKSHOP_CAMERA_CLEARANCE;
  if (camera.y < lowest) {
    camera.y = lowest;
    moved = true;
  }
  return moved;
}

/** The camera keeps this far (m) from the walls, the columns before them, and the roof trusses. */
export const WALL_CLEARANCE = 1.4;
/**
 * Keeps the camera inside the hall: a target outside it comes in with the camera, and a camera outside it
 * comes nearer along its own line of sight, so the picture closes in and does not turn. Returns whether
 * anything moved.
 */
export function keepInHall(camera: Vector3, target: Vector3, hall: Box3, margin = WALL_CLEARANCE): boolean {
  if (hall.isEmpty()) return false;
  let moved = false,
    share = 1;
  for (const axis of ['x', 'y', 'z'] as const) {
    const low = hall.min[axis] + (axis === 'y' ? -TARGET_DEPTH : margin),
      high = hall.max[axis] - margin;
    if (!(low < high)) continue;
    const inside = Math.min(high, Math.max(low, target[axis]));
    if (inside !== target[axis]) {
      camera[axis] += inside - target[axis];
      target[axis] = inside;
      moved = true;
    }
    const reach = camera[axis] - target[axis];
    if (camera[axis] > high) share = Math.min(share, (high - target[axis]) / reach);
    if (camera[axis] < low && axis !== 'y') share = Math.min(share, (low - target[axis]) / reach);
  }
  if (share < 1) {
    camera.sub(target).multiplyScalar(Math.max(share, 0.02)).add(target);
    moved = true;
  }
  return moved;
}
export type NamedView = 'side' | 'top' | 'front' | 'hero' | 'below';
/** From the craft to the camera. The nose of an aircraft (+Z) looks to the left from the side and from above. */
const VIEWS: Record<NamedView, readonly [here: readonly number[], other: readonly number[]]> = {
  side: [
    [1, 0.02, 0],
    [-1, 0.02, 0]
  ],
  // A hair off the vertical: which way is up on the screen is then settled.
  top: [
    [0.002, 1, 0],
    [0, 1, 0.002]
  ],
  below: [
    [0.002, -1, 0],
    [0.6, -1, 0.75]
  ],
  front: [
    [0, 0.05, 1],
    [0, 0.05, -1]
  ],
  hero: [
    [1, 0.3, 1.25],
    [-1, 0.3, -1.25]
  ]
};
/** The direction of a named view; asked for again while the camera stands there, the one opposite. */
export function viewDirection(view: NamedView, now: Vector3): Vector3 {
  const [here, other] = VIEWS[view].map(v => new Vector3(...v).normalize());
  return now.clone().normalize().distanceTo(here) < 0.002 ? other : here;
}
/** The view the hall opens with: from the front right, a little above. */
export const OPENING_VIEW: readonly [number, number, number] = [1, 0.65, 1.3];
