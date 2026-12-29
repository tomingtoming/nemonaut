// What the player is out for. The game knows what happens to a craft; what was wanted only he knows: one builds a rocket for
// an orbit, another a missile that looks just like it. So a goal is an offer (「たとえば：宇宙へ」) until he takes it, and only
// what he has taken is measured, counted down and called reached. One at a time; it stays from flight to flight until it is
// reached or put away. Pure but for the small store.
import {storageKey} from './app-id.js';

/** Up into space; into an orbit; to a moon; farther over the ground than before; and those of an aircraft or a car (first-goals.ts). */
export const AIMS = ['space', 'orbit', 'moon', 'far', 'high', 'sea', 'coast'] as const;
export type Aim = (typeof AIMS)[number];
const KEY = storageKey('aim'),
  isAim = (v: unknown): v is Aim => AIMS.some(a => a === v);
/** undefined: not looked up yet. */
let now: Aim | null | undefined;
const AWAY = storageKey('aims-away');
/** What was offered and put away stays away, from flight to flight, until it is taken after all; read once. */
let passed: Set<Aim> | null = null;
function away(): Set<Aim> {
  if (!passed) {
    passed = new Set();
    try {
      const kept: unknown = JSON.parse(localStorage.getItem(AWAY) ?? '[]');
      if (Array.isArray(kept)) passed = new Set(kept.filter(isAim));
    } catch {
      // It may be offered once more.
    }
  }
  return passed;
}
function keepAway(): void {
  try {
    localStorage.setItem(AWAY, JSON.stringify([...away()]));
  } catch {
    // It holds for this visit.
  }
}
export function aim(): Aim | null {
  if (now === undefined) {
    now = null;
    try {
      const kept = localStorage.getItem(KEY);
      if (isAim(kept)) now = kept;
    } catch {
      // It is asked for once more.
    }
  }
  return now;
}
const listeners: (() => void)[] = [];
export function onAim(then: () => void): void {
  listeners.push(then);
}
export function takeAim(next: Aim | null): void {
  if (aim() === next) return;
  now = next;
  if (next && away().delete(next)) keepAway();
  try {
    if (next) localStorage.setItem(KEY, next);
    else localStorage.removeItem(KEY);
  } catch {
    // It holds for this visit.
  }
  for (const then of listeners) then();
}
/** It was reached: the next one is an offer again. */
export function reachedAim(which: readonly Aim[]): void {
  const taken = aim();
  if (taken && which.includes(taken)) takeAim(null);
}
export function putAway(which: Aim): void {
  if (aim() === which) takeAim(null);
  away().add(which);
  keepAway();
}
/** All of it once more: the guide was called for again. */
export function offerAgain(): void {
  away().clear();
  keepAway();
}
export const isAway = (which: Aim): boolean => away().has(which);
/** Whether the climb is for an orbit: only then is the way into one coached, and what is left to it counted. */
export const forOrbit = (taken: Aim | null | undefined): boolean =>
  taken === undefined || taken === 'orbit' || taken === 'moon';
/** Whether what is said is about something the player has taken. (Left out: nobody has asked, as in a practice.) */
export const isTaken = (taken: Aim | null | undefined, ...any: readonly Aim[]): boolean =>
  taken === undefined || (taken !== null && any.includes(taken));
