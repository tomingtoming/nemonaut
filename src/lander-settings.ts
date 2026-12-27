// What the player asked of the automatic landing: the target on the ground and the touchdown speed. Kept
// beside the vessel (the flight core has no field for it), saved with it as an optional field, and the
// touchdown speed also for the flights to come.
import type {Vector3} from 'three';
import {storageKey} from './app-id.js';
import {referenceBody} from './celestial.js';
import {validPoint, type SurfacePoint} from './surface-point.js';
export interface LandingSettings {
  /** The target; null: land somewhere near. */
  target: SurfacePoint | null;
  /** Touchdown speed (m/s) of a powered landing. */
  touchdown: number;
}
export const TOUCHDOWN = {least: 0.3, usual: 0.7, most: 3} as const;
const KEY = storageKey('landing-speed'),
  asked = new WeakMap<object, LandingSettings>();
const validSpeed = (v: unknown): v is number =>
  typeof v === 'number' && v >= TOUCHDOWN.least && v <= TOUCHDOWN.most;
let last: number | null = null;
function lastSpeed(): number {
  if (last === null)
    try {
      const kept = Number(localStorage.getItem(KEY) ?? NaN);
      if (validSpeed(kept)) last = kept;
    } catch {}
  return last ?? TOUCHDOWN.usual;
}
export const landingSettings = (f: object): LandingSettings =>
  asked.get(f) ?? {target: null, touchdown: lastSpeed()};
/**
 * The same as they hold where the craft is now: a target at another body (one it has left again, or one it has yet to
 * reach) is none here, and stands again when the craft is there.
 */
export function landingHere(f: {pos: Vector3; universalTime: number}): LandingSettings {
  const settings = landingSettings(f),
    {target} = settings;
  return target && target.body !== referenceBody(f.pos, f.universalTime).id
    ? {...settings, target: null}
    : settings;
}
/** The settings of a vessel somebody set, for its save; null for the usual ones. */
export const askedLanding = (f: object): LandingSettings | null => asked.get(f) ?? null;
/** Takes them over, checked; throws what is wrong with them. */
export function setLanding(f: object, settings: LandingSettings): LandingSettings {
  if (!validSpeed(settings.touchdown))
    throw Error('接地速度は' + TOUCHDOWN.least + '〜' + TOUCHDOWN.most + ' m/sで指定してください');
  asked.set(f, settings);
  if (settings.touchdown !== last) {
    last = settings.touchdown;
    try {
      localStorage.setItem(KEY, String(last));
    } catch {}
  }
  return settings;
}
/** Reads them from a file: undefined when they are not what this game writes. */
export function savedLanding(value: unknown): LandingSettings | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const {target, touchdown}: {[K in keyof LandingSettings]?: unknown} = value,
    point = target === null ? null : validPoint(target);
  if (!validSpeed(touchdown) || (target !== null && !point)) return undefined;
  return {target: point, touchdown};
}
export const restoreLanding = (f: object, settings: LandingSettings): void => void asked.set(f, settings);
