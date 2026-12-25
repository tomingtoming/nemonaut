// What was done between two states of the design, in words, for the undo and its list: found by comparing them, so that
// no edit has to say what it is. Pure.
import type {FlightPart} from './core.js';
import {partName} from './shape-names.js';

export type ChangeKind =
  'none' | 'other' | 'added' | 'removed' | 'moved' | 'shaped' | 'painted' | 'staged' | 'set';
export interface CraftChange {
  kind: ChangeKind;
  ids: string[];
  text: string;
}
export interface Draft {
  parts: readonly FlightPart[];
  aside?: unknown;
  name?: string;
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const sectionsOf = (p: FlightPart | undefined): number =>
  p?.shape?.kind === 'body' ? (p.shape.sections?.length ?? 0) : 0;
/** 「主翼」×2, 「主翼」ほか3 */
function named(parts: readonly FlightPart[]): string {
  // (A control surface comes and goes with its wing.)
  const own = parts.filter(p => p.shape?.kind !== 'cut'),
    list = own.length ? own : parts,
    names = [...new Set(list.map(p => partName(p)))];
  return (
    '「' +
    names[0] +
    '」' +
    (names.length > 1 ? ' ほか' + (list.length - 1) : list.length > 1 ? ' ×' + list.length : '')
  );
}
export function craftChange(before: Draft, after: Draft): CraftChange {
  const old = new Map(before.parts.map(p => [p.id, p])),
    now = new Map(after.parts.map(p => [p.id, p])),
    added = after.parts.filter(p => !old.has(p.id)),
    removed = before.parts.filter(p => !now.has(p.id)),
    ids = (list: readonly FlightPart[]) => list.map(p => p.id).sort();
  if (before.parts.length && removed.length === before.parts.length)
    return {kind: 'other', ids: [], text: after.parts.length ? '別の機体にかえた' : '機体を片づけた'};
  if (!same(before.aside, after.aside)) return {kind: 'other', ids: [], text: 'わきの部品を動かした'};
  const changed = (test: (a: FlightPart, b: FlightPart) => boolean) =>
      after.parts.filter(p => {
        const was = old.get(p.id);
        return was && test(was, p);
      }),
    shaped = changed((a, b) => b.shape?.kind !== 'cut' && !same(a.shape, b.shape)),
    // Hung elsewhere or stood elsewhere. What only came along with its parent is not named.
    moved = changed((a, b) => !same([a.p, a.r, a.parent], [b.p, b.r, b.parent])),
    along = new Set(moved.map(p => p.id)),
    leading = moved.filter(p => p.parent === null || !along.has(p.parent));
  if (removed.length && !added.length)
    return {kind: 'removed', ids: ids(removed), text: named(removed) + 'を外した'};
  if (added.length) return {kind: 'added', ids: ids(added), text: named(added) + 'を付けた'};
  if (shaped.length)
    return {
      // (A section put in or taken out is an idea of its own: the pulls after it are undone without it. Lane D)
      kind: shaped.some(q => sectionsOf(q) !== sectionsOf(old.get(q.id))) ? 'other' : 'shaped',
      ids: ids(shaped),
      text: named(shaped) + 'の形を変えた'
    };
  if (leading.length) return {kind: 'moved', ids: ids(leading), text: named(leading) + 'を動かした'};
  const painted = changed((a, b) => a.paint !== b.paint);
  if (painted.length)
    return {
      kind: 'painted',
      ids: ids(painted),
      text: painted.length === after.parts.length ? '機体を塗った' : named(painted) + 'を塗った'
    };
  const staged = changed((a, b) => a.stage !== b.stage);
  if (staged.length) return {kind: 'staged', ids: ids(staged), text: named(staged) + 'の段を変えた'};
  const set = changed((a, b) => !same(a, b));
  if (set.length) return {kind: 'set', ids: ids(set), text: named(set) + 'の設定を変えた'};
  return {
    kind: before.name === after.name ? 'none' : 'other',
    ids: [],
    text: before.name === after.name ? '変更なし' : '名前を変えた'
  };
}
/** Whether two changes in a row are one idea: the same thing done on to the same parts. */
export const oneIdea = (a: CraftChange, b: CraftChange): boolean =>
  a.kind === b.kind && ['moved', 'shaped', 'painted', 'set', 'staged'].includes(a.kind) && same(a.ids, b.ids);
