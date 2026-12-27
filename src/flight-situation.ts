// Where the craft is and what it does there, in one word for the clock's line (T+ …): a rover drives and a
// submarine dives, they do not fly. Pure: no DOM.
import type {Shaped} from './shape.js';
import {spec, type PartType} from './catalog.js';
import {greatestDepth, SUBMERGED, waterDepth} from './dive-record.js';
import {bodyAltitude} from './celestial.js';
import {centerOfMass} from './center-of-mass.js';
import {overWater} from './surface-frame.js';
import {standsIn} from './surface-point.js';
import type {Flight} from './core.js';
type Situated = Pick<Flight, 'pos' | 'q' | 'stats' | 'universalTime' | 'landed' | 'environment'> & {
  parts: readonly Shaped[];
  telemetry: {groundContact?: boolean; surfaceSpeed?: number; engineForce?: {lengthSq(): number}};
};
/** Metres over the water at which the middle of a craft that floats may stand. */
const AFLOAT = 5;
/** Under water, floating on it, or neither. */
export function inWater(f: Situated): 'under' | 'afloat' | null {
  if (waterDepth(f) > SUBMERGED) return 'under';
  const at = centerOfMass(f);
  return !f.landed &&
    !f.telemetry.groundContact &&
    bodyAltitude(at, f.universalTime) < AFLOAT &&
    overWater(at, f.universalTime) &&
    (f.telemetry.surfaceSpeed ?? 0) < 25
    ? 'afloat'
    : null;
}
/** The word, '' where the flight's own state says it. */
export function situation(f: Situated): string {
  const still = (f.telemetry.surfaceSpeed ?? 0) < 0.5;
  if ((f.landed || f.telemetry.groundContact) && still && (f.telemetry.engineForce?.lengthSq() ?? 0) > 1)
    return '噴射中 · まだ地上';
  if (f.landed) return standsIn(f) + '着地';
  const water = inWater(f);
  if (water) return water === 'under' ? '潜航中' : '水上';
  return f.telemetry.groundContact &&
    f.parts.some(p => spec(p).wheel) &&
    (f.telemetry.surfaceSpeed ?? 0) > 0.5
    ? '走行中'
    : '';
}
/** What stands behind the depth on the altimeter. */
export const depthTip = (f: object): string =>
  '海面から機体の重心までの深さ。この飛行の最大 ' +
  Math.round(greatestDepth(f)) +
  ' m。海底と水圧は再現していないので、深さの限界はありません';
