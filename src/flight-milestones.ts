// What a flight has achieved so far, from what its craft does now: space, an orbit, the Moon's sphere, an orbit
// of the Moon, a landing there. For the words at the moment (flight-flow-ui.ts), the goal line and the result
// card; the records of the space centre are kept by exploration-history.ts and lunar-achievements.ts.
// Pure apart from the small store at the end, which carries a flight's list over a reload.
import {storageKey} from './app-id.js';
/** Space begins here on the home planet (its atmosphere ends). */
export const SPACE_ALTITUDE = 70000;

/** In the order of their weight: the last one reached names the flight. */
export const MILESTONES = ['space', 'orbit', 'moon-arrival', 'moon-orbit', 'moon-landing'] as const;
export type Milestone = (typeof MILESTONES)[number];
export interface MilestoneSample {
  bodyId: string;
  altitude: number;
  periapsis: number;
  apoapsis: number;
  /** Speed about the body (m/s): on the ground a landing counts once it stands. */
  surfaceSpeed: number;
  /** Height (m) at which the body's own pull ends; undefined for the home planet. */
  influence?: number;
  landed: boolean;
  crashed: boolean;
}
/** An orbit of the Moon clears its hills by this much (m). */
const MOON_CLEAR = 1000;
/** What this moment proves, in the order of MILESTONES. */
export function milestonesNow(s: MilestoneSample): Milestone[] {
  if (s.crashed) return [];
  if (s.bodyId !== 'moon')
    return s.landed || s.altitude < SPACE_ALTITUDE
      ? []
      : s.periapsis >= SPACE_ALTITUDE
        ? ['space', 'orbit']
        : ['space'];
  const reached: Milestone[] = ['space', 'moon-arrival'];
  if (s.landed) {
    if (s.surfaceSpeed < 1) reached.push('moon-landing');
  } else if (
    s.periapsis >= MOON_CLEAR &&
    Number.isFinite(s.apoapsis) &&
    s.apoapsis >= s.periapsis &&
    s.apoapsis < (s.influence ?? Infinity)
  )
    reached.push('moon-orbit');
  return reached;
}
/** The words at the moment it happens. */
export const MILESTONE_NEWS: Readonly<Record<Milestone, string>> = {
  space: '高度70 km：ここから宇宙です！',
  orbit: '軌道に乗りました！ 母星を回っています',
  'moon-arrival': '月に着きました！ ここから先は月の重力圏です',
  'moon-orbit': '月を回る軌道に乗りました！',
  'moon-landing': '月に着陸しました！'
};
/** The greatest of them; null for a flight inside the air. */
export function greatest(reached: ReadonlySet<Milestone>): Milestone | null {
  return MILESTONES.findLast(m => reached.has(m)) ?? null;
}
/** What the craft that came home has done, as one sentence. */
export function deedText(reached: ReadonlySet<Milestone>): string {
  const best = greatest(reached);
  return best === 'moon-landing'
    ? '月に着陸して、ぶじに帰ってきました！'
    : best === 'moon-orbit'
      ? '月を回って、ぶじに帰ってきました！'
      : best === 'moon-arrival'
        ? '月のそばまで行って、ぶじに帰ってきました！'
        : best === 'orbit'
          ? '軌道に乗って、ぶじに帰ってきました！'
          : best === 'space'
            ? '宇宙からぶじに帰ってきました！'
            : 'ぶじに帰ってきました！';
}

const KEY = storageKey('flight-milestones'),
  /** Entries kept: some five for each of the last forty flights. */
  KEPT = 200;
type Kept = [vesselId: string, time: number, reached: string[]];
function readKept(storage: Pick<Storage, 'getItem'>): Kept[] {
  try {
    const value: unknown = JSON.parse(storage.getItem(KEY) ?? '[]');
    return Array.isArray(value)
      ? value.filter(
          (e): e is Kept =>
            Array.isArray(e) &&
            typeof e[0] === 'string' &&
            typeof e[1] === 'number' &&
            Array.isArray(e[2]) &&
            e[2].every(m => typeof m === 'string')
        )
      : [];
  } catch {
    return [];
  }
}
/** What was kept for a vessel, unless it lies ahead of `now` (the flight was taken back to an earlier save). */
export function recallMilestones(
  vesselId: string,
  now: number,
  storage: Pick<Storage, 'getItem'>
): Milestone[] {
  const reached = readKept(storage).flatMap(e => (e[0] === vesselId && e[1] <= now + 1 ? e[2] : []));
  return MILESTONES.filter(m => reached.includes(m));
}
/** The same with the universal time at which each was first reached, in the order of MILESTONES. */
export function milestoneTimes(
  vesselId: string,
  now: number,
  storage: Pick<Storage, 'getItem'>
): [Milestone, number][] {
  const kept = readKept(storage).filter(e => e[0] === vesselId && e[1] <= now + 1);
  return MILESTONES.flatMap((m): [Milestone, number][] => {
    const times = kept.filter(e => e[2].includes(m)).map(e => e[1]);
    return times.length ? [[m, Math.min(...times)]] : [];
  });
}
/** Keeps one milestone, with the universal time of it, among those of the last flights. */
export function keepMilestone(
  vesselId: string,
  time: number,
  reached: Milestone,
  storage: Pick<Storage, 'getItem' | 'setItem'>
): void {
  try {
    storage.setItem(KEY, JSON.stringify([...readKept(storage), [vesselId, time, [reached]]].slice(-KEPT)));
  } catch {
    // A full store only costs the words after a reload.
  }
}
