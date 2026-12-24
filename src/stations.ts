// Where round a body a part belongs: an intake at its sides, landing gear and a keel under it, side separators on the
// axes. While such a part is held these places attract it before the skin under the pointer does. Pure.
import * as T from 'three';
import {spec} from './catalog.js';
import type {Shaped} from './shape.js';

export interface Station {
  /** Degrees from the top of the body, toward the hall's +X (of a standing one: from +X, toward -Z). */
  angle: number;
  label: string;
}
export interface Stations {
  places: readonly Station[];
  /** The part has no other place: wherever on the body the pointer is, it goes to one of these. */
  always: boolean;
}
const SIDES: readonly Station[] = [
    {angle: 90, label: '真横'},
    {angle: -90, label: '真横'}
  ],
  BELLY: Station = {angle: 180, label: '腹の中央'},
  TOP: Station = {angle: 0, label: '背の中央'},
  /** Main gear stands a little out from the middle of the belly, and folds into it. */
  GEAR = 32,
  AXES: readonly Station[] = [0, 90, 180, -90].map(angle => ({angle, label: ((angle + 360) % 360) + '°'}));
/** The places of `held` round a body that lies along the hall or stands in it; null: anywhere. */
export function stationsOf(held: Shaped, lying: boolean): Stations | null {
  const d = spec(held),
    {type, shape} = held;
  const seat = type === 'radialDecoupler' || type === 'radialDecouplerPush';
  if (!lying) return seat ? {places: AXES, always: false} : null;
  if (type === 'intake' || (shape?.kind === 'body' && shape.intake)) return {places: SIDES, always: false};
  if (seat) return {places: [...SIDES, BELLY], always: false};
  if (type === 'keel') return {places: [BELLY], always: true};
  if (type === 'sail' || type === 'deckhouse') return {places: [TOP], always: true};
  // (A rover's driven wheels stand where they are put.)
  if (!d.wheel || d.poweredWheel || d.arm) return null;
  if (d.steer) return {places: [BELLY], always: true};
  return {
    places: [BELLY, {angle: 180 - GEAR, label: '腹の左右'}, {angle: GEAR - 180, label: '腹の左右'}],
    always: true
  };
}
/** The outward direction of a station round a body whose long axis is `axis`. */
export function stationWay(angle: number, axis: T.Vector3): T.Vector3 {
  const lying = Math.abs(axis.y) < 0.5,
    zero = (lying ? new T.Vector3(0, 1, 0) : new T.Vector3(1, 0, 0)).projectOnPlane(axis).normalize(),
    side = lying
      ? new T.Vector3(1, 0, 0).projectOnPlane(axis).normalize()
      : new T.Vector3(0, 0, -1).projectOnPlane(axis).normalize(),
    a = T.MathUtils.degToRad(angle);
  return zero.multiplyScalar(Math.cos(a)).addScaledVector(side, Math.sin(a));
}
/**
 * The station meant by a pointer on the skin: `out` is the way from the body's middle to the point hit, `near` the
 * angle (degrees) within which one attracts, `middle` that within which a part of a pair goes to the centre line.
 */
export function chooseStation(
  {places, always}: Stations,
  out: T.Vector3,
  axis: T.Vector3,
  near: number,
  middle: number
): Station | null {
  const away = (s: Station) => T.MathUtils.radToDeg(stationWay(s.angle, axis).angleTo(out)),
    sorted = [...places].sort((a, b) => away(a) - away(b));
  if (!always) return away(sorted[0]) <= near ? sorted[0] : null;
  // Which side is meant shows in the pointer's own side, from above as from below.
  const right = stationWay(90, axis),
    side = T.MathUtils.radToDeg(Math.asin(T.MathUtils.clamp(out.dot(right) / (out.length() || 1), -1, 1))),
    centre = places.find(s => s.angle % 180 === 0),
    pair = places.filter(s => s.angle % 180 !== 0);
  if (centre && (!pair.length || Math.abs(side) <= middle)) return centre;
  return pair.find(s => Math.sin(T.MathUtils.degToRad(s.angle)) * side > 0) ?? sorted[0];
}
