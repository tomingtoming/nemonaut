// A target on the ground that is out of reach: the refusal with its reason, and the nearest ground to the
// target that the craft can land on. Pure.
import type * as T from 'three';
import {pointDistance, pointFromUnit, pointUnit, type SurfacePoint} from './surface-point.js';
/** Why no landing at the target is possible; `near`: ground close to it that needs no turn of the orbit. */
export class LandingRefusal extends Error {
  constructor(
    message: string,
    readonly near?: T.Vector3
  ) {
    super(message);
  }
}
const TRIES = 6;
/**
 * The place nearest to `target` that `plans` accepts, on the way from the ground the refusal named to the
 * target; null when not even that can be reached.
 */
export function nearestReach(
  target: SurfacePoint,
  near: T.Vector3,
  plans: (place: SurfacePoint) => boolean
): {place: SurfacePoint; distance: number} | null {
  const to = pointUnit(target),
    from = near.clone().normalize(),
    at = (share: number) => pointFromUnit(target.body, from.clone().lerp(to, share)),
    found = (place: SurfacePoint) => ({place, distance: pointDistance(place, target)});
  if (!plans(at(0))) return null;
  let good = 0,
    bad = 1;
  for (let i = 0; i < TRIES; i++) {
    const mid = (good + bad) / 2;
    if (plans(at(mid))) good = mid;
    else bad = mid;
  }
  return found(at(good));
}
