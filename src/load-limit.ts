// The load limiter of the flight controls: how far a pull may go before a shaped wing is overloaded. (What a design
// bears and when it takes off, before it is flown: craft-figures.ts.) Pure.
import {spec} from './catalog.js';
import {AOA_LIMIT} from './aoa-protection.js';
import {SURFACE_LIFT_SLOPE} from './aero.js';
import type {SectionPart, wingSections} from './wing-section.js';

/** Share of what a shaped wing bears that the flight controls let a pull reach while SAS flies. */
const LOAD_SHARE = 0.75;
/**
 * The highest angle of attack (rad) a pull may reach in air of dynamic pressure `pressure` (Pa) so that no shaped wing
 * is loaded beyond LOAD_SHARE of what breaks it: a load limiter beside the stall protection. Stock wings are not
 * watched.
 */
export function loadLimit(
  wings: readonly SectionPart[],
  pressure: number,
  sections: ReturnType<typeof wingSections>
): number {
  let limit = AOA_LIMIT;
  for (const p of wings) {
    const bears = p.shape && spec(p).breakPressure;
    if (!bears || !(pressure > 0)) continue;
    const s = sections.get(p.id),
      camber = Math.abs(s?.camber ?? 0);
    limit = Math.min(
      limit,
      Math.max(0.02, ((LOAD_SHARE * bears) / pressure / (s?.liftShare ?? 1) - camber) / SURFACE_LIFT_SLOPE)
    );
  }
  return limit;
}
