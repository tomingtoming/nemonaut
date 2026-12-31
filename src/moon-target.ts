// A moon that is the target (world-target.ts) has an orbit's plane worth matching where it is a tilted one: the planner
// matches it, the map marks its crossings and the launch waits for it, as with a vessel's. No import-time side effects.
import type {Satellite} from './bodies.js';
import {satelliteOrbit, type OrbitState} from './celestial.js';
import {moonTarget} from './world-target.js';
/** Its orbit now, for a craft about the same body; null without one. */
export const targetMoonOrbit = (
  f: object | null | undefined,
  o: Pick<OrbitState, 'bodyId' | 'universalTime'>
): (OrbitState & {readonly moon: Satellite}) | null => {
  const moon = moonTarget(f);
  return moon?.orbit.inclination && moon.parent === o.bodyId
    ? {...satelliteOrbit(moon, o.universalTime), moon}
    : null;
};
