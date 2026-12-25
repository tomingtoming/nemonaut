// How far along a skin a pull with the mouse means, and how far away from it. Pure.
import type {FlightPart} from './core.js';

export interface Flat {
  x: number;
  y: number;
}
const dot = (a: Flat, b: Flat) => a.x * b.x + a.y * b.y;
/**
 * A way on the screen (px) as metres along the body and round it; `length` and `round` are how a metre of each looks there
 * (px). What neither of them explains is left over: that is how far the hand has gone away from the skin.
 */
export function slideWay(by: Flat, length: Flat, round: Flat): {along: number; about: number; left: number} {
  // A way that is seen nearly end-on says nothing: it is held still by its weight here.
  const calm = 0.04 * Math.max(dot(length, length), dot(round, round), 1),
    a = dot(length, length) + calm,
    c = dot(round, round) + calm,
    m = dot(length, round),
    p = dot(by, length),
    q = dot(by, round),
    det = a * c - m * m,
    along = (p * c - q * m) / det,
    about = (q * a - p * m) / det;
  return {
    along,
    about,
    left: Math.hypot(by.x - along * length.x - about * round.x, by.y - along * length.y - about * round.y)
  };
}
/** Pixels from which a pull goes round the body as well, or along it; less than that is the hand's trembling. */
export const STILL = 9;
/** Steps of a slide (m), and with Shift. */
const STEP = {plain: 0.05, fine: 0.01};
/** A way as it counts: nothing while it is small, then in steps; `free`: as it is. */
export function steady(metres: number, px: number, {free, fine}: {free: boolean; fine: boolean}): number {
  if (free) return metres;
  if (Math.abs(metres) * px < STILL) return 0;
  const step = fine ? STEP.fine : STEP.plain;
  return Math.round(metres / step) * step;
}
/** Whether a pull on a part slides it: it stands on a skin, not in a joint, and it is no part of a wing's edge. */
export const slides = (p: FlightPart | undefined): boolean =>
  !!p?.parent && p.attachment?.mode === 'surface' && p.shape?.kind !== 'cut';
