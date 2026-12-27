// What the tracking station says of each craft, in a player's words, and how its list is laid out: by body, from home
// outward, debris folded away. Pure: station-screen.ts shows it.
import {PRIMARY, bodyById} from './bodies.js';
import {bodiesFrom} from './map-round.js';
import {formatDuration} from './orbit-plan.js';
import {altitudeText} from './map-rows.js';
import type {CraftState} from './tracking.js';
import type {WorldTrackingRow} from './world-operations.js';

/** What the words need of a craft of the tracking list. */
export type StationRow = Pick<
  WorldTrackingRow,
  | 'id'
  | 'vesselName'
  | 'bodyId'
  | 'bodyName'
  | 'kind'
  | 'place'
  | 'altitude'
  | 'apoapsis'
  | 'periapsis'
  | 'arrival'
  | 'active'
  | 'crewed'
  | 'universalTime'
  | 'pendingBurns'
  | 'state'
  | 'holds'
>;
/** Each state with its word and its colour, the same in the list and on the map. */
export const STATES: Readonly<Record<CraftState, readonly [word: string, color: string]>> = {
  orbit: ['周回軌道', '#7de6ef'],
  landed: ['着地', '#a9dc8f'],
  afloat: ['着水', '#8fc4ff'],
  under: ['潜航中', '#8fc4ff'],
  flying: ['飛行中', '#ffd479'],
  falling: ['落ちていく', '#ff9d6b'],
  broken: ['こわれている', '#ff7d70']
};
/** A piece without a control part: nobody can fly it. */
export const isDebris = (r: Pick<StationRow, 'kind'>): boolean => r.kind === null;
export function kindWord(r: Pick<StationRow, 'kind' | 'state' | 'bodyId'>): string {
  switch (r.kind) {
    case null:
      return '破片';
    case 'jet':
    case 'transport':
      return '飛行機';
    case 'lander':
      return '着陸船';
    case 'rover':
      return '探査車';
    case 'ship':
      return '船';
    case 'submarine':
      return '潜水船';
    case 'rocket':
      return r.state === 'landed' && r.bodyId === PRIMARY.id ? 'ロケット' : '宇宙船';
  }
}
const km = (metres: number) => (metres / 1000).toFixed(0);
/** Where it is there: the named ground it stands on, how high it goes round, or how high it is. */
export function whereWords(
  r: Pick<StationRow, 'state' | 'place' | 'altitude' | 'apoapsis' | 'periapsis'>
): string {
  switch (r.state) {
    case 'landed':
    case 'broken':
      return r.place.replace(/ · $/, '');
    case 'afloat':
      return '';
    case 'under':
      return '深さ ' + Math.max(0, Math.round(-r.altitude)) + ' m';
    case 'orbit':
      return Math.abs(r.apoapsis - r.periapsis) < Math.max(2000, r.periapsis * 0.02) ||
        !Number.isFinite(r.apoapsis)
        ? '高度 ' + altitudeText(r.altitude)
        : '高度 ' + km(r.periapsis) + '–' + km(r.apoapsis) + ' km';
    default:
      return '高度 ' + altitudeText(r.altitude);
  }
}
/** A time to go at a glance: its largest unit alone, of days also the hours. */
export function roughly(seconds: number): string {
  if (seconds >= 48 * 3600) return formatDuration(seconds);
  if (seconds >= 3600) return Math.floor(seconds / 3600) + '時間';
  return seconds >= 60 ? Math.floor(seconds / 60) + '分' : Math.max(0, Math.floor(seconds)) + '秒';
}
/** What comes next for it: its burn, or the air or the ground it falls to; null when nothing does. */
export function nextEvent(
  r: Pick<StationRow, 'pendingBurns' | 'universalTime' | 'state' | 'arrival'>
): {text: string; late: boolean} | null {
  const burn = r.pendingBurns.at(0);
  if (burn)
    return burn.overdue
      ? {text: '噴射の予定時刻を過ぎた', late: true}
      : {text: '噴射まで ' + roughly(burn.time - r.universalTime), late: false};
  if (r.state !== 'falling' || !r.arrival) return null;
  return {
    text: (r.arrival.in === 'air' ? '大気まで ' : '地面まで ') + roughly(r.arrival.seconds),
    late: false
  };
}
/** Why it holds up fast time, in a few words; null when it does not. */
export function holdWords(r: Pick<StationRow, 'holds'>): string | null {
  if (!r.holds) return null;
  switch (r.holds.code) {
    case 'thrust':
      return 'エンジンかモーターが動いている';
    case 'thermal':
      return '熱くなりすぎている';
    case 'surface':
      return '大気か地面が近い';
    case 'maneuver':
      return '噴射の予定がすぐ';
    default:
      return r.holds.reason;
  }
}
/** Whether a craft answers to what was typed: its name, kind, body, place or state. */
export function answers(r: StationRow, query: string): boolean {
  const said = [r.vesselName, kindWord(r), r.bodyName, r.place, STATES[r.state][0]].join(' ').toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/)
    .every(word => said.includes(word));
}
export interface StationGroup<R extends StationRow> {
  bodyId: string;
  name: string;
  /** Craft that somebody can fly, or could before they broke: the one in control first. */
  craft: R[];
  debris: R[];
}
/** The craft by body, from home outward; only bodies that have some. */
export function groupRows<R extends StationRow>(rows: readonly R[], query = ''): StationGroup<R>[] {
  const shown = query.trim() ? rows.filter(r => answers(r, query.trim())) : rows;
  return bodiesFrom(PRIMARY.id).flatMap(bodyId => {
    const here = shown.filter(r => r.bodyId === bodyId);
    if (!here.length) return [];
    const craft = here.filter(r => !isDebris(r));
    return [
      {
        bodyId,
        name: bodyById(bodyId).name,
        craft: [...craft.filter(r => r.active), ...craft.filter(r => !r.active)],
        debris: here.filter(isDebris)
      }
    ];
  });
}
