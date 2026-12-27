// How a saved version differs from the one saved before it under the same name, in a few words for the list: parts more and
// fewer, and where there are as many, that some have another size or place. Pure.
import type {FlightPart} from './core.js';
import {partName} from './shape-names.js';

/** Kinds that are told; of more there is only the number. */
const TOLD = 3;
function count(parts: readonly FlightPart[]): Map<string, number> {
  const found = new Map<string, number>();
  for (const p of parts) found.set(partName(p), (found.get(partName(p)) ?? 0) + 1);
  return found;
}
/** A part without what changes from one saving to the next: its name in the tree, its group. */
const bare = ({type, shape, p, r}: FlightPart, where: boolean): string =>
  JSON.stringify([type, shape ?? null, ...(where ? [...p, ...r].map(v => Math.round(v * 1000)) : [])]);
/** How many parts of one craft have no equal in the other. */
function unlike(a: readonly FlightPart[], b: readonly FlightPart[], where: boolean): number {
  const left = b.map(p => bare(p, where));
  return a.filter(p => {
    const at = left.indexOf(bare(p, where));
    if (at < 0) return true;
    left.splice(at, 1);
    return false;
  }).length;
}
export function versionWords(before: readonly FlightPart[], now: readonly FlightPart[]): string {
  const [was, is] = [count(before), count(now)],
    changed = [...new Set([...is.keys(), ...was.keys()])]
      .map(name => ({name, by: (is.get(name) ?? 0) - (was.get(name) ?? 0)}))
      .filter(c => c.by)
      .sort((a, b) => b.by - a.by);
  if (changed.length)
    return (
      changed
        .slice(0, TOLD)
        .map(({name, by}) => (by > 0 ? '＋' : '−') + name + (Math.abs(by) > 1 ? ' ×' + Math.abs(by) : ''))
        .join('、') + (changed.length > TOLD ? ' ほか' : '')
    );
  const shaped = unlike(now, before, false);
  if (shaped) return '大きさや形がちがう：' + shaped + '部品';
  const placed = unlike(now, before, true);
  return placed ? '位置や向きがちがう：' + placed + '部品' : '部品と形は同じ';
}
