// Taking many craft out of the world at once in the tracking station: which of them the quick picks mean, what
// happens to each, and what is asked before it does. Pure: tracking-recovery.ts shows it and does it.
import type {RetireMode} from './vessel-recovery.js';

/** What the choice reads of a craft (a row of the tracking list has it all). */
export interface CleanupRow {
  id: string | undefined;
  vesselName: string;
  controllable: boolean;
  active: boolean;
  crewed: boolean;
  landed: boolean;
  stable: boolean;
  recovery: {recoverable: boolean};
}
export type QuickPick = 'debris' | 'landed' | 'orbit' | 'all';
export const QUICK_PICKS: readonly (readonly [pick: QuickPick, label: string])[] = [
  ['debris', '破片だけ'],
  ['landed', '着陸した機体'],
  ['orbit', '軌道の機体'],
  ['all', '全部']
];
/** Marked in the list and named in the question: the craft in control and the crewed ones. */
export const guarded = (r: Pick<CleanupRow, 'active' | 'crewed'>): boolean => r.active || r.crewed;
/**
 * The craft a quick pick means. Debris is what nobody can fly: pieces without a control part, and wrecks. The
 * other two are whole craft, by where they are, crewed or not; none is in two of the three. The craft in control
 * is taken by 「全部」 alone.
 */
export function picked(rows: readonly CleanupRow[], pick: QuickPick): string[] {
  const down = (r: CleanupRow) => r.landed || r.recovery.recoverable,
    wanted = (r: CleanupRow) =>
      pick === 'all' ||
      (!r.active &&
        (pick === 'debris'
          ? !r.controllable
          : r.controllable && (pick === 'landed' ? down(r) : !down(r) && r.stable)));
  return rows.flatMap(r => (r.id !== undefined && wanted(r) ? [r.id] : []));
}
/** The choice after a press on row `at`: that row, or with Shift every row from the last one pressed to it. */
export function pressRow(
  chosen: ReadonlySet<string>,
  ids: readonly string[],
  at: number,
  on: boolean,
  from: number | null
): Set<string> {
  const next = new Set(chosen),
    [a, b] = from === null ? [at, at] : [Math.min(from, at), Math.max(from, at)];
  for (const id of ids.slice(a, b + 1)) {
    if (on) next.add(id);
    else next.delete(id);
  }
  return next;
}
export interface Cleanup {
  items: {id: string; mode: RetireMode}[];
  recovered: number;
  removed: number;
  /** The craft in control, if it is among them, and the crewed ones, by name. */
  active: string[];
  crewed: string[];
}
/** What is done with the chosen craft: each what its own button would do. */
export function cleanupOf(rows: readonly CleanupRow[], chosen: ReadonlySet<string>): Cleanup {
  const mine = rows.filter(r => r.id !== undefined && chosen.has(r.id)),
    items = mine.map((r): Cleanup['items'][number] => ({
      id: String(r.id),
      mode: r.recovery.recoverable ? 'recover' : 'terminate'
    })),
    recovered = items.filter(i => i.mode === 'recover').length;
  return {
    items,
    recovered,
    removed: items.length - recovered,
    active: mine.filter(r => r.active).map(r => r.vesselName),
    crewed: mine.filter(r => r.crewed && !r.active).map(r => r.vesselName)
  };
}
/** 「回収 3機・片づけ 12機」; only what there is. */
export const cleanupCounts = ({recovered, removed}: Pick<Cleanup, 'recovered' | 'removed'>): string =>
  [recovered ? '回収 ' + recovered + '機' : '', removed ? '片づけ ' + removed + '機' : '']
    .filter(Boolean)
    .join('・');
/** The question's title. */
export const cleanupQuestion = (plan: Pick<Cleanup, 'recovered' | 'removed'>): string =>
  plan.recovered && plan.removed
    ? cleanupCounts(plan) + '。よろしいですか？'
    : plan.recovered
      ? plan.recovered + '機を回収しますか？'
      : plan.removed + '機を片づけますか？';
/** What was done, for the line that offers to undo it. */
export const cleanupDone = (plan: Pick<Cleanup, 'recovered' | 'removed'>): string =>
  plan.recovered && plan.removed
    ? cleanupCounts(plan) + 'をすませました'
    : plan.recovered
      ? plan.recovered + '機を回収しました'
      : plan.removed + '機を片づけました';
/** So many are named in the question; of more it says how many there are. */
const NAMED = 5;
/** 「有人の機体：A、B」, or 「有人の機体 7機：A、B、C、D、E、ほか2機」. */
export function namesLine(label: string, names: readonly string[]): string {
  const more = names.length - NAMED;
  return more > 0
    ? label + ' ' + names.length + '機：' + names.slice(0, NAMED).join('、') + '、ほか' + more + '機'
    : label + '：' + names.join('、');
}
