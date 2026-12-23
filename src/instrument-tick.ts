// The common refresh of the instruments: the frame loop refreshes every readout in one go, four times a
// second and at the frame after a press, so two readouts of the same quantity never show different moments.
// What reads a clock or an autopilot outside the panels the loop calls itself registers here.
import {state} from './app-state.js';
const followers: (() => void)[] = [];
/** `refresh` runs with every refresh of the instruments in flight, after the panels. */
export function onInstrumentTick(refresh: () => void): void {
  followers.push(refresh);
}
export function instrumentTick(): void {
  for (const refresh of followers) guarded(refresh);
}
const reported = new Set<string>();
/** Runs one part of the refresh. A failure in it is reported once and stops neither the other
 * instruments nor the picture, which is drawn later in the same frame. */
export function guarded(refresh: () => void): void {
  try {
    refresh();
  } catch (error) {
    const key = error instanceof Error ? error.message : String(error);
    if (reported.has(key)) return;
    reported.add(key);
    console.error('計器の更新に失敗しました', error);
  }
}
/** Milliseconds between two refreshes. */
export const TICK = 250;
export const instrumentsDue = (now: number): boolean => now - state.infoTime > TICK;
/** Refreshes all instruments at the next frame. */
export function refreshInstruments(): void {
  state.infoTime = -Infinity;
}
