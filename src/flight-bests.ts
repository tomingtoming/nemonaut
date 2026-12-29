// What the player's flights have come to: the one before and the best so far, set beside the figures of the next. Kept with
// the player and not with the world: a flight that is undone, or a world that is begun anew, takes nothing from it. By kind
// of craft: a plane's hop is no measure for a rocket. Flights in an orbit have other measures and are not counted.
import {storageKey} from './app-id.js';

export type Measure = 'distance' | 'height' | 'speed';
export type Figures = Partial<Record<Measure, number>>;
export type CraftKind = 'rocket' | 'aircraft' | 'other';
export interface Former {
  last: Figures;
  best: Figures;
  /** How many flights of this kind, one after the other, have ended far off in the ground without anything to slow them. */
  thrown: number;
}
const KEY = storageKey('bests'),
  KINDS: readonly CraftKind[] = ['rocket', 'aircraft', 'other'],
  MEASURES: readonly Measure[] = ['distance', 'height', 'speed'];
const none = (): Former => ({last: {}, best: {}, thrown: 0});
type Kept = Record<CraftKind, Former>;
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
function figures(v: unknown): Figures {
  const made: Figures = {};
  if (isObject(v))
    for (const m of MEASURES) {
      const n = v[m];
      if (typeof n === 'number' && Number.isFinite(n) && n >= 0) made[m] = n;
    }
  return made;
}
function read(storage: Pick<Storage, 'getItem'>): Kept {
  const kept: Kept = {rocket: none(), aircraft: none(), other: none()};
  try {
    const all: unknown = JSON.parse(storage.getItem(KEY) ?? '{}');
    if (isObject(all))
      for (const kind of KINDS) {
        const of = all[kind];
        if (isObject(of))
          kept[kind] = {
            last: figures(of.last),
            best: figures(of.best),
            thrown: typeof of.thrown === 'number' && of.thrown > 0 ? Math.floor(of.thrown) : 0
          };
      }
  } catch {
    // It begins anew.
  }
  return kept;
}
/** How far (m) each craft has come, by what it is to the air (reckoning.ts): the last few of them. */
const FAR_KEY = storageKey('bests-by-craft'),
  CRAFTS = 24;
/** (A craft in a word: the whole of it is a page.) */
const shortOf = (craft: string): string => {
  let a = 5381,
    b = 52711;
  for (let i = 0; i < craft.length; i++) {
    const c = craft.charCodeAt(i);
    a = (a * 33) ^ c;
    b = (b * 31) ^ c;
  }
  return (a >>> 0).toString(36) + (b >>> 0).toString(36);
};
function crafts(storage: Pick<Storage, 'getItem'>): [string, number][] {
  try {
    const all: unknown = JSON.parse(storage.getItem(FAR_KEY) ?? '[]');
    if (!Array.isArray(all)) return [];
    return all.flatMap((e: unknown): [string, number][] => {
      if (!Array.isArray(e)) return [];
      const [craft, far]: unknown[] = e;
      return typeof craft === 'string' && typeof far === 'number' && far > 0 ? [[craft, far]] : [];
    });
  } catch {
    return [];
  }
}
/** The farthest (m) that this very craft has come; 0 where it has not flown. */
export const farthestOf = (craft: string, storage: Pick<Storage, 'getItem'>): number =>
  crafts(storage).find(([c]) => c === shortOf(craft))?.[1] ?? 0;
export function keepFarthest(
  craft: string,
  far: number,
  storage: Pick<Storage, 'getItem' | 'setItem'>
): void {
  const best = Math.max(far, farthestOf(craft, storage)),
    short = shortOf(craft);
  try {
    storage.setItem(
      FAR_KEY,
      JSON.stringify([[short, best], ...crafts(storage).filter(([c]) => c !== short)].slice(0, CRAFTS))
    );
  } catch {
    // It stands on this card alone.
  }
}
export const formerFlights = (kind: CraftKind, storage: Pick<Storage, 'getItem'>): Former =>
  read(storage)[kind];
/** Adds a flight to what stood before it (`former`: read before the first card of this flight, so that none counts twice). */
export function keepFlight(
  kind: CraftKind,
  flown: Figures,
  thrown: boolean,
  former: Former,
  storage: Pick<Storage, 'getItem' | 'setItem'>
): void {
  const best: Figures = {...former.best};
  for (const m of MEASURES) {
    const n = flown[m];
    if (n !== undefined && Number.isFinite(n)) best[m] = Math.max(n, best[m] ?? 0);
  }
  try {
    storage.setItem(
      KEY,
      JSON.stringify({
        ...read(storage),
        [kind]: {last: flown, best, thrown: thrown ? former.thrown + 1 : 0}
      })
    );
  } catch {
    // It stands on this card alone.
  }
}
/** Less than this share more is the same again. */
const MORE = 1.01;
export const isBest = (measure: Measure, now: number, former: Former): boolean => {
  const best = former.best[measure];
  return best !== undefined && best > 0 && now > best * MORE;
};
/** So many such flights in a row, and the player is after distance: the pad offers him more of it. */
export const AFTER_DISTANCE = 1;
/** Whether the hall, the pad and the flight keep to distance: he has said so, or shot far the last time and wants nothing else. */
export const afterDistance = (aim: string | null, storage: Pick<Storage, 'getItem'>): boolean =>
  aim === 'far' || (!aim && formerFlights('rocket', storage).thrown >= AFTER_DISTANCE);
/** Hit so far off (m), it was thrown and has not merely fallen. */
export const THROWN = 2000;
