// The world as it was some moments before glowing grains went off (grain-blast.ts), so that what they took comes back: kept
// in memory while a craft with grains is about, and written beside the saves the moment something is lost, before the next
// save of the game can lay itself over it. Pure; storage and records are passed in.
import {storageKey} from './app-id.js';
import type {SavedFlight} from './flight-save.js';
import {MAX_QUICK_SAVE_LENGTH} from './game-storage.js';
import {readSave, saveText} from './paint-save.js';

export const BEFORE_KEY = storageKey('before-blast-v1');
/** Milliseconds of real time between two looks, and how many are kept: the oldest is a minute old, time enough to do otherwise. */
const EVERY = 15000,
  KEPT = 5;
export interface Before {
  record: SavedFlight;
  /** The craft that were lost: by id, by name, and how many pieces without one. */
  ids: string[];
  lost: string[];
  others: number;
}
export class LooksBack {
  private looks: {at: number; of: object; record: SavedFlight}[] = [];
  /** Whether it is time for another look at the flight `of`, `now` in ms. */
  due(of: object, now: number): boolean {
    const last = this.looks.at(-1);
    return !last || last.of !== of || now - last.at >= EVERY;
  }
  keep(of: object, now: number, record: SavedFlight): void {
    this.looks = [...this.looks.filter(l => l.of === of), {at: now, of, record}].slice(-KEPT);
  }
  /** The oldest that is kept; null when nothing was. */
  before(of: object): SavedFlight | null {
    return this.looks.find(l => l.of === of)?.record ?? null;
  }
}
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
/** Throws when the storage has no room. */
export function keepBefore(storage: Store, before: Before): void {
  const text = saveText(before);
  if (text.length > MAX_QUICK_SAVE_LENGTH) throw Error('保存データが大きすぎます');
  storage.setItem(BEFORE_KEY, text);
}
export function readBefore(storage: Store): Before | null {
  try {
    const text = storage.getItem(BEFORE_KEY);
    if (!text) return null;
    const value: Partial<Before> | null = readSave(text);
    return value?.record && Array.isArray(value.lost) && Array.isArray(value.ids)
      ? {
          record: value.record,
          ids: value.ids.filter(id => typeof id === 'string'),
          lost: value.lost.filter(n => typeof n === 'string').map(n => n.slice(0, 80)),
          others: Number(value.others) || 0
        }
      : null;
  } catch {
    return null;
  }
}
export function forgetBefore(storage: Store): void {
  try {
    storage.removeItem(BEFORE_KEY);
  } catch {
    // It is offered once more.
  }
}
/** Whether something is still missing among the craft that are there now: any way back may have brought it already. */
export const stillLost = (
  before: Pick<Before, 'ids'>,
  there: readonly {vesselId?: string; crashed?: boolean; state?: {crashed: boolean}}[]
): boolean => before.ids.some(id => !there.some(v => v.vesselId === id && !v.crashed && !v.state?.crashed));
/** What was lost, by name: two or three of them, and the number of the rest. */
export function lostWords({lost, others}: Pick<Before, 'lost' | 'others'>): string {
  const named = lost.slice(0, 3),
    rest = lost.length - named.length;
  return (
    named.map(n => '「' + n + '」').join('') +
    (rest ? ' ほか' + rest + '機' : '') +
    (others ? (named.length ? '、' : '') + '切り離した部品 ×' + others : '')
  );
}
