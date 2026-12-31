// The one target of a craft may be a world in place of another craft. The core knows craft only (Flight.navigationTarget), and
// all that docks, meets or matches speeds reads that: so a world is held beside it, and never both at once. It belongs to the
// vessel and is saved with it (flight-save.ts). No DOM, no import-time side effects.
import * as T from 'three';
import {orbitingById, satelliteById, type OrbitingBody, type Satellite} from './bodies.js';
import {bodyState} from './celestial.js';
import {centerOfMass, type MassCenteredVessel} from './center-of-mass.js';

const targets = new WeakMap<object, OrbitingBody>();
export const worldTarget = (f: object | null | undefined): OrbitingBody | null =>
  (f && targets.get(f)) ?? null;
/** The same where it is a world to land on; null for home. */
export const moonTarget = (f: object | null | undefined): Satellite | null =>
  satelliteById(worldTarget(f)?.id);
/** Holds the world, or lets it go. Whoever has the player's choice also clears a craft that was the target (targetWorld). */
export function keepWorld(f: object, world: OrbitingBody | null): void {
  if (world) targets.set(f, world);
  else targets.delete(f);
}
/** From a flight record; throws on what no game wrote. */
export function restoreWorld(f: object, id: string | null | undefined): void {
  if (id == null) return;
  const world = orbitingById(id);
  if (!world) throw Error('保存された目標の天体が不正です');
  targets.set(f, world);
}
export interface WorldReading {
  world: OrbitingBody;
  /** From the craft to the ground (m), and how fast that grows less (m/s). */
  distance: number;
  closing: number;
  /** The speed against it (m/s). */
  speed: number;
  /** To its middle; a unit vector. */
  direction: T.Vector3;
}
/** What the instruments show of it; null without one. */
export function worldReading(
  f: MassCenteredVessel & {vel: T.Vector3; universalTime: number}
): WorldReading | null {
  const world = worldTarget(f);
  if (!world) return null;
  const there = bodyState(world, f.universalTime),
    offset = there.position.clone().sub(centerOfMass(f)),
    velocity = there.velocity.clone().sub(f.vel),
    far = offset.length();
  if (!(far > 0)) return null;
  const direction = offset.divideScalar(far);
  return {
    world,
    distance: Math.max(0, far - world.radius),
    closing: -velocity.dot(direction),
    speed: velocity.length(),
    direction
  };
}
