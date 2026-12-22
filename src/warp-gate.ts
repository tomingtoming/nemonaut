// What the time warp controls share: why a level is refused at this moment (asked by every stepper and by
// the warp keys before they step), and the news line under the warp: a refusal or a forced return to 1×
// stays readable for some seconds, whatever the state line has to say meanwhile. The frame loop sets the
// gate and writes the line. No DOM of its own.
import {warpKeyIndex, type WarpKey} from './flight-keyboard.js';
/** How long (ms) news stays on the line. */
export const WARP_NEWS = 8000;
/** How long (ms) a reason that no longer applies may still be read. */
const LIFTED = 2500;
type Gate = (level: number) => string;
let gate: Gate = () => '',
  news: {text: () => string; until: number} | null = null;
export function setWarpGate(refusedAt: Gate): void {
  gate = refusedAt;
}
/** Why this level cannot be selected now, '' when it can. */
export const warpRefusedAt = (level: number): string => gate(level);
/** Puts `text` on the line for a while (`hold`: until the next change of the warp). '' ends the news. */
export function announceWarp(text: string | (() => string), hold = false): void {
  news =
    text === ''
      ? null
      : {
          text: typeof text === 'string' ? () => text : text,
          until: hold ? Infinity : performance.now() + WARP_NEWS
        };
}
/** The news now, '' when there is none. */
export function warpNews(): string {
  if (news && performance.now() > news.until) news = null;
  return news?.text() ?? '';
}
/** `prefix` and why `level` is refused, counting on while it is and keeping the last reason for a moment after (a released key). */
export function announceRefusal(prefix: string, level: number): void {
  let reason = warpRefusedAt(level),
    heldAt = performance.now();
  if (!reason) return;
  announceWarp(() => {
    const now = warpRefusedAt(level);
    if (now) {
      reason = now;
      heldAt = performance.now();
    }
    return now || performance.now() - heldAt < LIFTED ? prefix + reason : '';
  });
}
/** Why one step faster is refused now; '' when it is allowed or there is no faster level. */
export function fasterRefused(list: HTMLSelectElement): string {
  const next = list.options.item(list.selectedIndex + 1);
  return next && !list.disabled ? warpRefusedAt(Number(next.value)) : '';
}
/** One step of the warp list by a warp key or a stepper. A refused step leaves the warp as it is and says why. */
export function stepWarp(list: HTMLSelectElement, code: WarpKey, repeat = false): void {
  if (list.disabled) return;
  const next = warpKeyIndex(code, list.selectedIndex, list.options.length);
  if (next > list.selectedIndex) {
    const level = Number(list.options[next].value);
    if (warpRefusedAt(level)) {
      announceRefusal('加速できません · ', level);
      return;
    }
  }
  // Reported also when the list is already there (`/` at 1×): the player has spoken for this warp, and
  // automatic time warp leaves it alone for the rest of the wait (auto-warp.ts).
  if (next === list.selectedIndex && repeat) return;
  list.selectedIndex = next;
  list.dispatchEvent(new Event('change', {bubbles: true}));
}
const titles = new WeakMap<HTMLButtonElement, string>();
/**
 * The state of a stepper's two buttons. The faster one stays clickable when its step is refused (a click
 * then says why on the line) but looks and reads as disabled, with the reason as its title.
 */
export function showStepper(
  list: HTMLSelectElement,
  slower: HTMLButtonElement,
  faster: HTMLButtonElement
): void {
  const first = list.disabled || list.selectedIndex <= 0,
    last = list.disabled || list.selectedIndex >= list.options.length - 1,
    why = last ? '' : fasterRefused(list);
  if (slower.disabled !== first) slower.disabled = first;
  if (faster.disabled !== last) faster.disabled = last;
  if (!titles.has(faster)) titles.set(faster, faster.title);
  const title = why || (titles.get(faster) ?? '');
  if (faster.dataset.why === why) return;
  faster.dataset.why = why;
  faster.title = title;
  if (why) faster.setAttribute('aria-disabled', 'true');
  else faster.removeAttribute('aria-disabled');
}
