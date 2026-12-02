// Keeps the workshop camera above the hall floor: OrbitControls has no floor, so orbiting or panning
// could take the view under the deck. Applied after OrbitControls each frame, including its damping.
// No import-time side effects.
import type {Vector3} from 'three';
/** Lowest camera height above the floor plane, metres. */
export const WORKSHOP_CAMERA_CLEARANCE = 0.3;
/** Raises the orbit target to the floor and the camera to the clearance; returns whether anything moved. */
export function keepAboveFloor(camera: Vector3, target: Vector3, floor: number): boolean {
  let moved = false;
  if (target.y < floor) {
    camera.y += floor - target.y;
    target.y = floor;
    moved = true;
  }
  const lowest = floor + WORKSHOP_CAMERA_CLEARANCE;
  if (camera.y < lowest) {
    camera.y = lowest;
    moved = true;
  }
  return moved;
}
