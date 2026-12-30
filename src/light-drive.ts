// A drive that pushes with light: what it is told by, and its figures. Pure.
import type {Shaped} from './shape.js';
import {spec} from './catalog.js';
/** Speed of light (m/s): what leaves the drive leaves with it. */
export const LIGHT = 299792458;
/** Whether this engine pushes with light: no other exhaust comes near its speed. */
export const pushesWithLight = (p: Shaped): boolean => (spec(p).isp ?? 0) > 1e6;
/** Whether a part holds or burns glowing grains, a supply of its own beside all ordinary propellant. */
export const usesGrains = (p: Shaped): boolean => {
  const d: object = spec(p);
  return 'grains' in d && !!d.grains;
};
/** W in the beam behind so much thrust (N): 300 GW per kN. */
export const beamPower = (thrust: number): number => thrust * LIGHT;
/**
 * W that stay in the craft for each N: the drive's face throws all but one part in thirty billion of its light out. A
 * burn lasts hours, and what the hull and some radiators give off in the dark has to carry it: 5 kW at 500 kN.
 */
export const LIGHT_WASTE = 0.01;
/** Above this (m) over home the light no longer burns the craft it pushes (light-burns.ts). */
export const LIGHT_FROM = 60000;
export const NOT_LOW = '光子ドライブは、空気の中や地面の近くでは自分の機体を焼きます';
/**
 * How full (0 to 1) what the craft flies on is: its grains while its light drive is lit, else its ordinary propellant. By
 * mass the grains are nothing beside that, and a craft with full tanks of them would read as empty.
 */
export function fuelLeft(f: {
  readonly parts: readonly (Shaped & {readonly id: string})[];
  readonly fuel: ReadonlyMap<string, number>;
  readonly active: ReadonlySet<string>;
  readonly fuelRatio: number;
}): number {
  if (!f.parts.some(p => usesGrains(p) && spec(p).fuel)) return f.fuelRatio;
  const grains =
      f.parts.some(p => f.active.has(p.id) && pushesWithLight(p)) ||
      !f.parts.some(p => spec(p).fuel && !usesGrains(p)),
    tanks = f.parts.filter(p => spec(p).fuel && usesGrains(p) === grains),
    holds = tanks.reduce((sum, p) => sum + (spec(p).fuel || 0), 0);
  return holds ? tanks.reduce((sum, p) => sum + (f.fuel.get(p.id) ?? 0), 0) / holds : 1;
}
