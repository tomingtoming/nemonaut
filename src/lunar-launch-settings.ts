// The orbit the player asked the automatic ascent from the Moon for. Kept beside the vessel (the flight core has
// no field for it), saved with it as an optional field, and the altitude also for the flights to come: the
// inclination belongs to the place it is flown from.
import {storageKey} from './app-id.js';
export interface LunarLaunchSettings {
  /** Metres over the ground. */
  altitude: number;
  /** Degrees; null: the one that makes the way home cheap (homeward-window.ts). */
  inclination: number | null;
  /** Of the two headings with that inclination the one towards the south. */
  south: boolean;
}
/**
 * The least altitude clears the tallest hill the Moon is drawn with (1.64 km) by five times its height and the
 * tolerance of the ascent, and is where KSP's players stay clear of its Mun's mountains (7 km); time warp of 10×
 * and more needs 1 km. Above the greatest the way up is longer than half a day of coasting is worth.
 */
export const LAUNCH_ALTITUDE = {least: 10000, usual: 30000, most: 500000} as const;
const KEY = storageKey('moon-ascent-altitude'),
  asked = new WeakMap<object, LunarLaunchSettings>();
const validAltitude = (v: unknown): v is number =>
    typeof v === 'number' && v >= LAUNCH_ALTITUDE.least && v <= LAUNCH_ALTITUDE.most,
  validInclination = (v: unknown): v is number | null =>
    v === null || (typeof v === 'number' && v >= 0 && v <= 180);
let last: number | null = null;
function lastAltitude(): number {
  if (last === null)
    try {
      const kept = Number(localStorage.getItem(KEY) ?? NaN);
      if (validAltitude(kept)) last = kept;
    } catch {}
  return last ?? LAUNCH_ALTITUDE.usual;
}
export const lunarLaunchSettings = (f: object): LunarLaunchSettings =>
  asked.get(f) ?? {altitude: lastAltitude(), inclination: null, south: false};
/** The settings of a vessel somebody set, for its save; null for the usual ones. */
export const askedLunarLaunch = (f: object): LunarLaunchSettings | null => asked.get(f) ?? null;
/** Takes them over, checked; throws what is wrong with them. */
export function setLunarLaunch(f: object, settings: LunarLaunchSettings): LunarLaunchSettings {
  if (!validAltitude(settings.altitude))
    throw Error(
      '月では高度' +
        LAUNCH_ALTITUDE.least / 1000 +
        '〜' +
        LAUNCH_ALTITUDE.most / 1000 +
        ' kmで指定してください'
    );
  if (!validInclination(settings.inclination)) throw Error('傾斜角は0〜180°で指定してください');
  asked.set(f, settings);
  if (settings.altitude !== last) {
    last = settings.altitude;
    try {
      localStorage.setItem(KEY, String(last));
    } catch {}
  }
  return settings;
}
/** Reads them from a file: undefined when they are not what this game writes. */
export function savedLunarLaunch(value: unknown): LunarLaunchSettings | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const {altitude, inclination, south}: {[K in keyof LunarLaunchSettings]?: unknown} = value;
  return validAltitude(altitude) && validInclination(inclination) && typeof south === 'boolean'
    ? {altitude, inclination, south}
    : undefined;
}
export const restoreLunarLaunch = (f: object, settings: LunarLaunchSettings): void =>
  void asked.set(f, settings);
