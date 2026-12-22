// The lowest point of an orbit against the top of the air: how near it is, for the colour of every periapsis
// readout, and the one line that says so when a burn flown by hand drives it there. Pure apart from what the
// last call saw: no DOM.
import type {OrbitState} from './celestial.js';
import type {Prompt} from './flight-prompt.js';
import {altitudeText} from './map-rows.js';
/** Below this height above the air (m) a periapsis is said to be close to it. */
export const AIR_MARGIN = 5000;
type Watched = Pick<OrbitState, 'periapsis' | 'altitude'> & {body: {atmosphereTop?: number}};
/**
 * 'inside': the craft is out of the air and its orbit dips into it; 'near': by less than the margin it does
 * not. '' for a body without air, on the way up, and for an arc that ends in the ground, which the readouts
 * mark themselves.
 */
export function airBelow(o: Watched, flying = true): '' | 'near' | 'inside' {
  const top = o.body.atmosphereTop ?? 0;
  if (!(top > 0) || o.periapsis < 0 || (flying && o.altitude <= top)) return '';
  return o.periapsis < top ? 'inside' : o.periapsis < top + AIR_MARGIN ? 'near' : '';
}
let seen: {craft: object; periapsis: number} | null = null,
  falling = false;
/** The warning while a burn flown by hand lowers the periapsis to the air; null otherwise, and where the plan wants it there. */
export function airPrompt(
  craft: object,
  o: Watched,
  burning: boolean,
  wanted: number | null,
  touch: boolean
): (Prompt & {level: 'warn'}) | null {
  // The sample before this one tells which way it goes; between two of the same moment the answer stands.
  if (seen?.craft !== craft || !burning) falling = false;
  else if (Math.abs(o.periapsis - seen.periapsis) > 0.5) falling = o.periapsis < seen.periapsis;
  seen = {craft, periapsis: o.periapsis};
  const top = o.body.atmosphereTop ?? 0;
  if (!burning || !falling || !airBelow(o) || (wanted !== null && wanted < top)) return null;
  return {
    key: touch ? '推力0' : 'X',
    text:
      '近点 ' +
      altitudeText(o.periapsis) +
      (o.periapsis < top ? '：大気の中です' : '：大気に近づいています') +
      '（大気の上端 ' +
      top / 1000 +
      ' km）。下げるつもりがなければ噴射を止める',
    level: 'warn'
  };
}
