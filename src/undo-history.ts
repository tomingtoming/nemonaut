// The steps of one craft that can be undone and done again. One finished change is one step: a drag let go, a number
// entered, a button pressed. Only a series is one step together: presses of a held or repeated key on the same thing,
// one soon after the other. A state is the text of a draft; what was done between two is found by comparing (craft-change.ts).
// Pure.
import {craftChange, type CraftChange, type Draft} from './craft-change.js';

export interface UndoStep {
  raw: string;
  /** When the change that follows this state was made (ms). */
  at: number;
  /** What the presses of one series have in common; null: a change by itself. */
  series: unknown;
}
/** The most steps kept, and the longest pause (ms) within a series. */
export const MOST_STEPS = 60,
  SERIES_PAUSE = 3000;
const draftOf = (raw: string): Draft => JSON.parse(raw);
export class UndoHistory {
  private readonly past: UndoStep[] = [];
  private readonly future: UndoStep[] = [];
  private readonly known = new WeakMap<UndoStep, {to: string; change: CraftChange}>();
  get canUndo(): boolean {
    return this.past.length > 0;
  }
  get canRedo(): boolean {
    return this.future.length > 0;
  }
  /** To be called before a change, with the state as it is. */
  mark(raw: string, at: number, series: unknown = null): void {
    const last = this.past.at(-1);
    this.future.length = 0;
    if (last && series !== null && last.series === series && at - last.at < SERIES_PAUSE) {
      last.at = at;
      return;
    }
    // (A change that came to nothing leaves no step.)
    if (last?.raw === raw) this.past.pop();
    this.past.push({raw, at, series});
    if (this.past.length > MOST_STEPS) this.past.shift();
  }
  /** What was done from a step to the state after it. */
  private changeOf(step: UndoStep, to: string): CraftChange {
    const known = this.known.get(step);
    if (known?.to === to) return known.change;
    const change = craftChange(draftOf(step.raw), draftOf(to));
    this.known.set(step, {to, change});
    return change;
  }
  /** Drops steps that nothing is left of: tried and taken back. */
  private settle(now: string): void {
    while (this.past.at(-1)?.raw === now) this.past.pop();
  }
  /** Goes back; the state to be shown and what the last step taken back had done, null where there is none. */
  undo(now: string, steps = 1): {raw: string; text: string} | null {
    this.settle(now);
    let at = now,
      text: string | null = null;
    for (let i = 0; i < steps; i++) {
      const step = this.past.pop();
      if (!step) break;
      ({text} = this.changeOf(step, at));
      this.future.push({...step, raw: at});
      at = step.raw;
    }
    return text === null ? null : {raw: at, text};
  }
  redo(now: string): {raw: string; text: string} | null {
    const next = this.future.pop();
    if (!next) return null;
    // (A series that is done again is closed.)
    this.past.push({...next, raw: now, series: null});
    return {raw: next.raw, text: craftChange(draftOf(now), draftOf(next.raw)).text};
  }
  /** What can be undone, the last first, with the number of parts before and after. */
  list(now: string, most: number): {text: string; before: number; after: number}[] {
    this.settle(now);
    let to = now;
    return [...this.past]
      .reverse()
      .slice(0, most)
      .map(step => {
        const row = {
          text: this.changeOf(step, to).text,
          before: draftOf(step.raw).parts.length,
          after: draftOf(to).parts.length
        };
        to = step.raw;
        return row;
      });
  }
}
