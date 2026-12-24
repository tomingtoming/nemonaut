// The moon that is set as the target: its orbit's plane is then what the planner matches, the map marks the
// crossings of and the launch waits for, as with a vessel's. Only a moon on a tilted orbit has a plane worth it.
// A vessel that is targeted takes its place. No import-time side effects.
import type {Satellite} from './bodies.js';
import {satelliteOrbit, type OrbitState} from './celestial.js';
let target: Satellite | null = null;
export const targetMoon = (): Satellite | null => target;
export function setTargetMoon(moon: Satellite | null): void {
  target = moon?.orbit.inclination ? moon : null;
}
/** Its orbit now, for a craft about the same body; null without one. */
export const targetMoonOrbit = (
  o: Pick<OrbitState, 'bodyId' | 'universalTime'>
): (OrbitState & {readonly moon: Satellite}) | null =>
  target && target.parent === o.bodyId ? {...satelliteOrbit(target, o.universalTime), moon: target} : null;
