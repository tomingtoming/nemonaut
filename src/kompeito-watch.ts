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
/**
 * In half widths: within the first grains stick to a craft (there it is in the midst of what one sees), within the second it
 * flies through the last thin ones, and beyond the third the next pass is another one.
 */
const TOUCH = 0.8,
  BESIDE = 3.5,
  AWAY = 7;
const looked = new WeakMap<Flight, {time: number; told: boolean}>();
/**
 * Call once a frame, however much time has gone by in it: 'stuck' when grains stick to a craft that had none, 'beside' when it
 * comes near the thread without touching it yet, once for each pass.
 */
export function passBand(f: Flight): 'stuck' | 'beside' | null {
  const time = f.universalTime,
    last = looked.get(f) ?? {time, told: false};
  if (time < last.time) last.told = false;
  const seconds = Math.max(0, time - last.time);
  last.time = time;
  looked.set(f, last);
  if (f.crashed || f.orbit?.bodyId !== OBORO.id) return null;
  const at = bodyState(OBORO, time),
    {near, now} = passOf(centerOfMass(f).sub(at.position), f.vel.clone().sub(at.velocity), time, seconds);
  const deep = 1 - near / TOUCH;
  if (deep > 0) {
    last.told = true;
    const first = !hasGrains(f.parts);
    for (const p of f.parts) stickGrains(p, 1 + Math.floor(8 * Math.min(1, deep)));
    return first ? 'stuck' : null;
  }
  // Told as soon as the first ones drift past: waiting for the way out it said nothing to one who then steered in.
  const beside = !last.told && near < BESIDE && !hasGrains(f.parts);
  if (beside) last.told = true;
  if (now > AWAY) last.told = false;
  return beside ? 'beside' : null;
}
/** Grains have come home: a part that carries them rests on home's ground, or on its sea. */
export function grainsHome(f: Flight): boolean {
  if (!(f.landed || f.afloat) || f.orbit?.bodyId !== 'planet' || !hasGrains(f.parts)) return false;
  return recoveryStatus(f).recoverable;
}
