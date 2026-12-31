// What a craft that has been to the band of glowing grains and back is worth: parts that push with light, make electricity
// or belong to such a ship. Whether they have been earned is kept beside the game, for good. Pure; storage is passed in.
import {storageKey} from './app-id.js';
import {PARTS} from './catalog.js';

/** Parts that nobody is told of before they are earned. */
export const HIDDEN_PARTS: ReadonlySet<string> = new Set(
  Object.entries(PARTS).flatMap(([type, {hidden}]) => (hidden === 'earned' ? [type] : []))
);
/** (A generator lives on grains as well, but pushes nothing.) */
const GRAINS: ReadonlySet<string> = new Set(
  Object.entries(PARTS).flatMap(([type, {grains, generator}]) => (grains && !generator ? [type] : []))
);
export const KOMPEITO_KEY = storageKey('kompeito');
/** 'new': the hall has not been seen since; 'shelf': it has, and the parts are marked there; '1': nothing new any more. */
type Kept = 'new' | 'shelf' | '1' | null;
function kept(storage: Pick<Storage, 'getItem'>): Kept {
  try {
    const value = storage.getItem(KOMPEITO_KEY);
    return value === 'new' || value === 'shelf' || value === '1' ? value : null;
  } catch {
    return null;
  }
}
function write(storage: Pick<Storage, 'setItem'>, value: 'new' | 'shelf' | '1'): void {
  try {
    storage.setItem(KOMPEITO_KEY, value);
  } catch {
    // It has to be fetched again, or is told once more.
  }
}
export const hasKompeito = (storage: Pick<Storage, 'getItem'>): boolean => kept(storage) !== null;
export function keepKompeito(storage: Pick<Storage, 'getItem' | 'setItem'>): void {
  if (kept(storage) === null) write(storage, 'new');
}
/** Whether that is still news: until the first flight after the hall was seen, or until one of the parts was taken. */
export const kompeitoNews = (storage: Pick<Storage, 'getItem'>): boolean =>
  ['new', 'shelf'].includes(kept(storage) ?? '');
/** Nobody has been in the hall since. */
export const unseenOnShelf = (storage: Pick<Storage, 'getItem'>): boolean => kept(storage) === 'new';
/** The shelf with the marked parts has been seen. */
export function seenOnShelf(storage: Pick<Storage, 'getItem' | 'setItem'>): void {
  if (kept(storage) === 'new') write(storage, 'shelf');
}
/** One of them was taken in the hand, or (`flight`) another flight has begun after they were seen. */
export function endNews(storage: Pick<Storage, 'getItem' | 'setItem'>, flight = false): void {
  const now = kept(storage);
  if (now === 'shelf' || (now === 'new' && !flight)) write(storage, '1');
}
/** Whether any of these parts pushes with light or feeds what does: such a craft is reckoned apart from the others. */
export const carriesLight = (parts: readonly {readonly type: string}[]): boolean =>
  parts.some(p => GRAINS.has(p.type));
