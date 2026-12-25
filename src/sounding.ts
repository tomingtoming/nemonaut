// What an observing probe does in the air of another planet by itself: it measures pressure and temperature level by
// level on the way down, looks round from the ground and reads the air there again and again, and sends all of it
// home while it works. How much gets home is a matter of how long it lives. Stepped with the other observations
// (observation.ts). Pure.
import * as T from 'three';
import {storageKey} from './app-id.js';
import {hasAir, satelliteById, type CelestialBody} from './bodies.js';
import {bodyState, referenceBody} from './celestial.js';
export const SOUNDING = {
  /** Metres between two levels that are measured. */
  level: 5000,
  /** Views of the look round, and the seconds between two. */
  views: 8,
  viewEvery: 1,
  /** Seconds between two readings of the air on the ground. */
  readEvery: 300,
  /** Seconds it takes to send one reading and one view. */
  reading: 8,
  view: 120
} as const;
/** Counts only ever go up; a save holds these numbers. */
export interface Sounding {
  bodyId: string;
  /** Height over the datum (m) where measuring began, and the lowest since. */
  from: number;
  lowest: number;
  /** Seconds it has worked on the ground. */
  stood: number;
  /** Seconds spent on sending readings, and views. */
  readings: number;
  views: number;
  /** Pictures that are really taken (survey-camera.ts): no other can be sent. Left out where nobody draws them. */
  shots?: number;
}
export interface SoundingReport {
  /** Levels measured on the way down; readings with those of the ground. */
  levels: number;
  readings: number;
  readingsHome: number;
  /** Views whose time has come, and those of them that are taken. */
  viewsDue: number;
  viewsTaken: number;
  viewsHome: number;
  /** The view on its way (0..1); 0 while none is. */
  sending: number;
}
export function soundingReport(s: Sounding): SoundingReport {
  const levels = Math.max(0, Math.ceil(s.from / SOUNDING.level) - Math.ceil(s.lowest / SOUNDING.level)),
    readings = levels + (s.stood > 0 ? 1 + Math.floor(s.stood / SOUNDING.readEvery) : 0),
    viewsDue = Math.min(SOUNDING.views, Math.floor(s.stood / SOUNDING.viewEvery)),
    viewsTaken = Math.min(viewsDue, s.shots ?? SOUNDING.views),
    viewsHome = Math.floor(s.views / SOUNDING.view);
  return {
    levels,
    readings,
    readingsHome: Math.min(readings, Math.floor(s.readings / SOUNDING.reading)),
    viewsDue,
    viewsTaken,
    viewsHome,
    sending: s.views / SOUNDING.view - viewsHome
  };
}
/** The planet with air, not home, that a craft is in the air of; null elsewhere. */
export function soundedAir(position: T.Vector3, time: number): {body: CelestialBody; height: number} | null {
  const body = referenceBody(position, time);
  if (body.id === 'planet' || !hasAir(body)) return null;
  const height = position.distanceTo(bodyState(body, time).position) - body.radius;
  return height < body.atmosphereTop ? {body, height} : null;
}
/** One step of `dt` seconds at a height; `power` is the share of the electricity it gets. */
export function soundingStep(
  s: Sounding | undefined,
  bodyId: string,
  height: number,
  landed: boolean,
  power: number,
  dt: number
): Sounding {
  const next =
    s?.bodyId === bodyId ? s : {bodyId, from: height, lowest: height, stood: 0, readings: 0, views: 0};
  if (!(power > 0)) return next;
  next.lowest = Math.min(next.lowest, height);
  if (landed) next.stood = Math.min(1e12, next.stood + dt);
  const {readings, viewsTaken} = soundingReport(next),
    // The readings are small and go first.
    small = Math.min(dt * power, Math.max(0, readings * SOUNDING.reading - next.readings));
  next.readings += small;
  next.views += Math.min(dt * power - small, Math.max(0, viewsTaken * SOUNDING.view - next.views));
  return next;
}
/** The record in a save, checked; throws nothing and says null for one that is not sound. */
export function readSounding(value: unknown): Sounding | null {
  if (!value || typeof value !== 'object') return null;
  const at = (key: string): unknown => Reflect.get(value, key),
    number = (key: string, low: number, high: number): number => {
      const n = at(key);
      return typeof n === 'number' && n >= low && n <= high ? n : NaN;
    },
    bodyId = at('bodyId'),
    body = typeof bodyId === 'string' ? satelliteById(bodyId) : null;
  if (!body || !hasAir(body)) return null;
  const s = {
    bodyId: body.id,
    from: number('from', -2e4, body.atmosphereTop),
    lowest: number('lowest', -2e4, body.atmosphereTop),
    stood: number('stood', 0, 1e12),
    readings: number('readings', 0, 1e12),
    views: number('views', 0, SOUNDING.views * SOUNDING.view)
  };
  if (Object.values(s).some(n => Number.isNaN(n)) || s.lowest > s.from) return null;
  if (at('shots') === undefined) return s;
  const shots = number('shots', 0, SOUNDING.views);
  return Number.isInteger(shots) ? {...s, shots} : null;
}

const KEY = storageKey('longest-work');
function kept(storage: Pick<Storage, 'getItem'>): Record<string, number> {
  try {
    const value: unknown = JSON.parse(storage.getItem(KEY) ?? '{}');
    return value && typeof value === 'object'
      ? Object.fromEntries(
          Object.entries(value).filter(
            (e): e is [string, number] => typeof e[1] === 'number' && Number.isFinite(e[1]) && e[1] > 0
          )
        )
      : {};
  } catch {
    return {};
  }
}
/** The longest a probe has worked on the ground of a body before this one (s); 0 for none. */
export const longestWork = (bodyId: string, storage: Pick<Storage, 'getItem'>): number =>
  kept(storage)[bodyId] ?? 0;
/** Keeps the time of a probe that has stopped, where it is the longest. */
export function keepWork(bodyId: string, stood: number, storage: Pick<Storage, 'getItem' | 'setItem'>): void {
  const all = kept(storage);
  if (!(stood > (all[bodyId] ?? 0))) return;
  try {
    storage.setItem(KEY, JSON.stringify({...all, [bodyId]: stood}));
  } catch {
    // A full store only costs the comparison.
  }
}
