// Where one could go with a craft that has just learnt to move: up, over the sea, down to the coast. One at a time, each
// until it was reached once, in whatever flight; offered, and a goal only for one who takes it (aims.ts). The bay lies south of the runway and of the pad (surface-frame.ts). Pure but for
// the small store at the end.
import {Vector3} from 'three';
import {storageKey} from './app-id.js';
import {PLANET} from './planet.js';
import type {Wish} from './wishes.js';

export type FirstGoal = 'high' | 'sea' | 'coast';
/** The height (m) that an aircraft climbs to first. */
export const HIGH = 1000;
/** A car has come to the coast within this distance (m) of it. */
const AT_COAST = 60;
/** From farther off (m) nobody is sent back for the sea. */
const FAR = 30000;
const south = (metres: number): Vector3 =>
  new Vector3(-Math.sin(metres / PLANET.radius), Math.cos(metres / PLANET.radius), 0);
/**
 * The one place each of them is about, as directions in the planet's frame: the open water of the bay south of the pad, and
 * the bank before it. (The nearest shore is another one with every bay and islet that is flown over.)
 */
export const GOAL_PLACE: Readonly<Record<'sea' | 'coast', Vector3>> = {sea: south(3500), coast: south(2000)};
export interface Whereabouts {
  altitude: number;
  /** Over water. */
  over: boolean;
  /** Metres to the shore from the land. */
  shore: number;
  /** Metres to the place of the goal over water, and of the one at the coast (GOAL_PLACE). */
  sea: number;
  coast: number;
}
/** What of it is reached right now. */
export function goalsNow(kind: 'aircraft' | 'car', at: Whereabouts): FirstGoal[] {
  if (kind === 'car') return at.over || at.shore < AT_COAST ? ['coast'] : [];
  return [...(at.altitude >= HIGH ? ['high' as const] : []), ...(at.over ? ['sea' as const] : [])];
}
/** One that could be next: what it is, and what is still left to it (said to one who has taken it). */
export interface Place {
  aim: FirstGoal;
  text: string;
  left: string;
}
/** The next of them; null: they are all done. */
export function firstGoal(
  kind: 'aircraft' | 'car',
  at: Whereabouts,
  done: ReadonlySet<FirstGoal>
): Place | null {
  if (kind === 'car')
    return done.has('coast') || at.coast > FAR ? null : {aim: 'coast', text: '南の海岸まで走る', left: ''};
  if (!done.has('high'))
    return {
      aim: 'high',
      text: '高度1000 mまで上がる',
      left: ' · あと ' + Math.max(0, Math.round((HIGH - at.altitude) / 10) * 10) + ' m'
    };
  return done.has('sea') || at.sea > FAR ? null : {aim: 'sea', text: '南の海の上まで飛ぶ', left: ''};
}
/** Where the goal is; null for one that is no place. */
export function goalPlace(kind: 'aircraft' | 'car', done: ReadonlySet<FirstGoal>): Vector3 | null {
  return kind === 'car' ? GOAL_PLACE.coast : done.has('high') ? GOAL_PLACE.sea : null;
}
/** For the result of a flight that has come home: what to try after it. */
export function goalAfter(done: ReadonlySet<FirstGoal>): Wish[] {
  return !done.has('high')
    ? [{wish: 'もっと高く飛びたいなら', how: '高度1000 mまで上がる', label: 'めざす', aim: 'high'}]
    : done.has('sea')
      ? []
      : [{wish: 'もっと遠くへ飛びたいなら', how: '南の海の上まで飛ぶ', label: 'めざす', aim: 'sea'}];
}
const KEY = storageKey('first-goals'),
  ALL: readonly FirstGoal[] = ['high', 'sea', 'coast'];
export function goalsDone(storage: Pick<Storage, 'getItem'>): Set<FirstGoal> {
  try {
    const kept: unknown = JSON.parse(storage.getItem(KEY) ?? '[]');
    return new Set(ALL.filter(g => Array.isArray(kept) && kept.includes(g)));
  } catch {
    return new Set();
  }
}
export function keepGoals(done: ReadonlySet<FirstGoal>, storage: Pick<Storage, 'setItem'>): void {
  try {
    storage.setItem(KEY, JSON.stringify([...done]));
  } catch {
    // It is asked for once more.
  }
}
