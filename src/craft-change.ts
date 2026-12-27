// What was done between two states of the design, in words, for the undo and its list: found by comparing them, so that
// no edit has to say what it is. Pure.
import type {FlightPart} from './core.js';
import {playerName} from './player-name.js';
import {partName} from './shape-names.js';

export type ChangeKind =
  'none' | 'other' | 'added' | 'removed' | 'moved' | 'shaped' | 'painted' | 'staged' | 'set' | 'named';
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
/** 「主翼」×2, 「主翼」ほか3: so many altogether, counted as the shelf and the figures count them. */
function named(parts: readonly FlightPart[]): string {
  // (A control surface comes and goes with its wing: it is counted, not named.)
  const first = parts.find(p => p.shape?.kind !== 'cut') ?? parts[0],
    name = partName(first),
    more = parts.length - 1;
  return (
    '「' +
    name +
    '」' +
    (!more ? '' : parts.every(p => partName(p) === name) ? ' ×' + parts.length : ' ほか' + more)
  );
}
/** How many stand in the part's symmetric set, itself with them. */
const sizeIn = (parts: readonly FlightPart[], p: FlightPart | undefined): number =>
  p?.symmetryGroup ? parts.filter(q => q.symmetryGroup === p.symmetryGroup).length : 1;
export function craftChange(before: Draft, after: Draft): CraftChange {
  const old = new Map(before.parts.map(p => [p.id, p])),
    now = new Map(after.parts.map(p => [p.id, p])),
    added = after.parts.filter(p => !old.has(p.id)),
    removed = before.parts.filter(p => !now.has(p.id)),
    ids = (list: readonly FlightPart[]) => list.map(p => p.id).sort();
  if (before.parts.length && removed.length === before.parts.length)
    return {kind: 'other', ids: [], text: after.parts.length ? '別の機体にかえた' : '機体を片づけた'};
  // A part keeps its name when another takes its place.
  const swapped = after.parts.filter(p => (old.get(p.id)?.type ?? p.type) !== p.type);
  if (swapped.length)
    return {
      kind: 'other',
      ids: [],
      text: named(swapped.flatMap(p => old.get(p.id) ?? [])) + ' → ' + named(swapped) + ' に入れ替えた'
    };
  if (!same(before.aside, after.aside)) {
    const [was, is] = [before.aside, after.aside].map(a => (Array.isArray(a) ? a.length : 0));
    if (is > was && removed.length) return {kind: 'other', ids: [], text: named(removed) + 'をわきに置いた'};
    if (is < was && added.length)
      return {kind: 'other', ids: [], text: named(added) + 'をわきから付けなおした'};
  }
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
  // Another number for a set that stands: some of it stays, in a set of another size.
  if (added.length || removed.length) {
    const recount = after.parts.flatMap(p => {
      const was = old.get(p.id),
        [n0, n1] = [sizeIn(before.parts, was), sizeIn(after.parts, p)];
      return was && was.symmetryGroup !== p.symmetryGroup && n0 !== n1 && n1 > 1 ? [{p, n0, n1}] : [];
    });
    // (Its root: what hangs on it was counted anew along with it.)
    const first = recount.find(({p}) => !recount.some(r => r.p.id === p.parent));
    if (first && [...added, ...removed].some(p => p.type === first.p.type))
      return {
        kind: 'other',
        ids: [],
        text: '「' + partName(first.p) + '」の対称を ' + first.n0 + ' → ' + first.n1 + ' にした'
      };
  }
  if (removed.length && !added.length)
    return {kind: 'removed', ids: ids(removed), text: named(removed) + 'を外した'};
  if (added.length) return {kind: 'added', ids: ids(added), text: named(added) + 'を付けた'};
  if (shaped.length)
    return {
      kind: 'shaped',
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
  if (before.name === after.name) return {kind: 'none', ids: [], text: '変更なし'};
  return {
    kind: 'named',
    ids: [],
    text:
      '名前を「' + playerName(before.name ?? '') + '」から「' + playerName(after.name ?? '') + '」に変えた'
  };
}
