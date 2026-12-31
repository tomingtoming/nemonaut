// How thick the air is about a craft: a share for the eye, from the ground of the world it is at to where its air ends, and
// a figure. Every four or five kilometres half of it is gone: on an even scale all of it would lie in the first fifth of the
// way up, so equal steps of the scale are equal shares of what is left. Pure.
import type {CelestialBody} from './bodies.js';
import {bodyAir} from './planet.js';

/** Tenfold steps from the ground (full) to nothing. */
export const DECADES = 5;
/** Pa against the pressure at the foot of that world, 0 to 1. */
export const airShare = (pressure: number, ground: number): number =>
  pressure > 0 && ground > 0 ? Math.min(1, Math.max(0, 1 + Math.log10(pressure / ground) / DECADES)) : 0;
/** A pressure (Pa) in hPa, as on a weather map: 「1013」, 「54.2」, 「0.61」. */
export function hectopascal(pressure: number): string {
  const p = pressure / 100;
  if (p < 0.01) return '0.01 未満';
  return p >= 1000 ? Math.round(p).toLocaleString('en-US') : p.toFixed(p >= 100 ? 0 : p >= 10 ? 1 : 2);
}
export interface AirReading {
  /** Pa; 0: none. */
  pressure: number;
  share: number;
  /** How hard it pushes on what flies through it (Pa), and where that stands on the same scale. */
  push: number;
  pushShare: number;
}
export function airReading(body: CelestialBody, height: number, speed: number): AirReading {
  const ground = bodyAir(body, 0).pressure,
    air = bodyAir(body, height),
    push = (air.density * speed * speed) / 2;
  return {
    pressure: air.pressure,
    share: airShare(air.pressure, ground),
    push,
    pushShare: airShare(push, ground)
  };
}
