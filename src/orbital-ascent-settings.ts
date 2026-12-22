import {storageKey} from './app-id.js';
const TARGET_KEY = storageKey('ascent-target');
type AscentTargetSettings = {altitude: number; inclination: number};
let last: AscentTargetSettings | null = null;
/** The target the player set last, for a flight that has none of its own (a relaunch, another craft). */
export function lastAscentTarget(): Partial<AscentTargetSettings> {
  if (last) return last;
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(TARGET_KEY) ?? 'null');
    if (kept && typeof kept === 'object') last = orbitalAscentSettings(kept);
  } catch {}
  return last ?? {};
}
export function keepAscentTarget(target: AscentTargetSettings): void {
  last = target;
  try {
    localStorage.setItem(TARGET_KEY, JSON.stringify(target));
  } catch {}
}
export function orbitalAscentSettings(value: {altitude?: number; inclination?: number} = {}) {
  const altitude = value.altitude ?? 120000,
    inclination = value.inclination ?? 0;
  if (
    !Number.isFinite(altitude) ||
    altitude < 80000 ||
    altitude > 500000 ||
    !Number.isFinite(inclination) ||
    inclination < 0 ||
    inclination > 180
  )
    throw Error('高度80〜500 km・傾斜角0〜180°で指定してください');
  return {altitude, inclination};
}
