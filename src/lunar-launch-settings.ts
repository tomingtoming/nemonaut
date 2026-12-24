// The orbit the player asked the automatic ascent from a moon for. Kept beside the vessel (the flight core has
// no field for it), saved with it as an optional field, and the altitude also for the flights to come: the
// inclination belongs to the place it is flown from.
import {storageKey} from './app-id.js';
import {MOON, satelliteById, type CelestialBodyId, type Satellite} from './bodies.js';
import {named} from './body-names.js';
export interface LunarLaunchSettings {
  /** The moon it is meant for; absent for the first one, as in the files from before there was another. */
  body?: CelestialBodyId;
  /** Metres over the ground. */
  altitude: number;
  /** Degrees; null: the one that makes the way home cheap (homeward-window.ts). */
  inclination: number | null;
  /** Of the two headings with that inclination the one towards the south. */
  south: boolean;
}
const keyOf = (moon: Satellite): string => storageKey(moon.id + '-ascent-altitude'),
  moonOf = (settings: LunarLaunchSettings): Satellite => satelliteById(settings.body) ?? MOON,
  asked = new WeakMap<object, LunarLaunchSettings>();
const validAltitude = (v: unknown, {guide}: Satellite): v is number =>
    typeof v === 'number' && v >= guide.ascent.least && v <= guide.ascent.most,
  validInclination = (v: unknown): v is number | null =>
    v === null || (typeof v === 'number' && v >= 0 && v <= 180);
const last = new Map<string, number>();
function lastAltitude(moon: Satellite): number {
  if (!last.has(moon.id))
    try {
      const kept = Number(localStorage.getItem(keyOf(moon)) ?? NaN);
      if (validAltitude(kept, moon)) last.set(moon.id, kept);
    } catch {}
  return last.get(moon.id) ?? moon.guide.ascent.usual;
}
export function lunarLaunchSettings(f: object, moon: Satellite = MOON): LunarLaunchSettings {
  const own = asked.get(f);
  return own && moonOf(own).id === moon.id
    ? own
    : {
        ...(moon.id === MOON.id ? {} : {body: moon.id}),
        altitude: lastAltitude(moon),
        inclination: null,
        south: false
      };
}
/** The settings of a vessel somebody set, for its save; null for the usual ones. */
export const askedLunarLaunch = (f: object): LunarLaunchSettings | null => asked.get(f) ?? null;
/** Takes them over, checked; throws what is wrong with them. */
export function setLunarLaunch(f: object, settings: LunarLaunchSettings): LunarLaunchSettings {
  const moon = moonOf(settings),
    {least, most} = moon.guide.ascent;
  if (!validAltitude(settings.altitude, moon))
    throw Error(named('モナカでは高度', moon) + least / 1000 + '〜' + most / 1000 + ' kmで指定してください');
  if (!validInclination(settings.inclination)) throw Error('傾斜角は0〜180°で指定してください');
  asked.set(f, settings);
  if (settings.altitude !== last.get(moon.id)) {
    last.set(moon.id, settings.altitude);
    try {
      localStorage.setItem(keyOf(moon), String(settings.altitude));
    } catch {}
  }
  return settings;
}
/** Reads them from a file: undefined when they are not what this game writes. */
export function savedLunarLaunch(value: unknown): LunarLaunchSettings | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const {body, altitude, inclination, south}: {[K in keyof LunarLaunchSettings]?: unknown} = value,
    moon = body === undefined ? MOON : satelliteById(typeof body === 'string' ? body : null);
  return moon && validAltitude(altitude, moon) && validInclination(inclination) && typeof south === 'boolean'
    ? {...(moon.id === MOON.id ? {} : {body: moon.id}), altitude, inclination, south}
    : undefined;
}
export const restoreLunarLaunch = (f: object, settings: LunarLaunchSettings): void =>
  void asked.set(f, settings);
