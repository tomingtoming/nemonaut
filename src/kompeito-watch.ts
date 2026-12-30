// Whether the flown craft has been in the thread of glowing grains (kompeito-band.ts), and whether it has brought some home.
// Grains that stick are part of what a part has been through (flown.ts): they stay with it when craft part or join, in a
// save, and until it is lost. Nothing goes back into the flight's physics.
import {bodyState} from './celestial.js';
import {OBORO} from './bodies.js';
import {centerOfMass} from './center-of-mass.js';
import type {Flight} from './core.js';
import {stickGrains} from './flown-watch.js';
import {readFlown} from './flown.js';
import {passOf} from './kompeito-band.js';
import {recoveryStatus} from './vessel-recovery.js';

/** Whether any of these parts carries grains. */
export const hasGrains = (parts: readonly {readonly paint?: string}[]): boolean =>
  parts.some(p => (readFlown(p.paint)?.grains ?? 0) > 0);
/** So near (in half widths) a craft flies through the last thin grains, and so far off the next pass is another one. */
const BESIDE = 3.5,
  AWAY = 7;
const looked = new WeakMap<Flight, {time: number; near: number; told: boolean}>();
/**
 * Call once a frame, however much time has gone by in it: 'stuck' when grains stick to a craft that had none, 'beside' when it
 * has gone past the thread without touching it, once for each pass.
 */
export function passBand(f: Flight): 'stuck' | 'beside' | null {
  const time = f.universalTime,
    last = looked.get(f) ?? {time, near: Infinity, told: false};
  if (time < last.time) Object.assign(last, {near: Infinity, told: false});
  const seconds = Math.max(0, time - last.time);
  last.time = time;
  looked.set(f, last);
  if (f.crashed || f.orbit?.bodyId !== OBORO.id) return null;
  const at = bodyState(OBORO, time),
    {deep, near, now} = passOf(
      centerOfMass(f).sub(at.position),
      f.vel.clone().sub(at.velocity),
      time,
      seconds
    );
  last.near = Math.min(last.near, near);
  if (deep > 0) {
    last.told = true;
    const first = !hasGrains(f.parts);
    for (const p of f.parts) stickGrains(p, 1 + Math.floor(8 * Math.min(1, deep)));
    return first ? 'stuck' : null;
  }
  // Told when it is on its way out again: before that it may still go in.
  const beside = !last.told && last.near < BESIDE && now > 1.15 * last.near && !hasGrains(f.parts);
  if (beside) last.told = true;
  if (now > AWAY) Object.assign(last, {near: Infinity, told: false});
  return beside ? 'beside' : null;
}
/** Grains have come home: a part that carries them rests on home's ground, or on its sea. */
export function grainsHome(f: Flight): boolean {
  if (!(f.landed || f.afloat) || f.orbit?.bodyId !== 'planet' || !hasGrains(f.parts)) return false;
  return recoveryStatus(f).recoverable;
}
