// Where a path that leaves the Moon goes: out of its sphere of influence and on around the planet, up to its
// nearest point there, as the map draws it and the planner names it. The counterpart of moon-encounter.ts, on
// the same conics the flight coasts on. Pure apart from the remembered answers: no DOM, no flight state.
import type {WarpPoint} from './auto-warp.js';
import type * as T from 'three';
import {bodyState, MOON, type OrbitState} from './celestial.js';
import {coastDrift} from './coast-orbit.js';
import {lunarEscape} from './lunar-return.js';
import {apsisPlan, surfaceImpactTime} from './orbit-plan.js';
import {altitudeText} from './map-rows.js';
import type {EncounterPoint} from './moon-encounter.js';
export interface MoonLeaving {
  /** When it leaves the Moon's sphere of influence, and its orbit about the planet from there. */
  exit: number;
  orbit: OrbitState;
  /** The height of its lowest point over the planet, when it is there, and where; null time: it does not come back. */
  periapsis: number;
  time: number | null;
  position: T.Vector3 | null;
  /** From the orbit's own time through one turn about the planet, or to the ground. */
  path: EncounterPoint[];
}
const INSIDE = 60,
  AROUND = 240,
  /** Seconds a path that leaves the planet as well is followed. */
  AWAY = 400000;
function leaving(o: OrbitState): MoonLeaving | null {
  const from = o.r.clone().add(o.center),
    velocity = o.relativeVelocity.clone().add(o.bodyVelocity),
    out = lunarEscape(from, velocity, o.universalTime);
  if (!out) return null;
  const point = (position: T.Vector3, time: number): EncounterPoint => ({
      time,
      position,
      moon: bodyState(MOON, time).position
    }),
    path: EncounterPoint[] = [],
    {orbit} = out,
    low = apsisPlan(orbit).periapsis?.time ?? null,
    impact = surfaceImpactTime(orbit),
    length = Math.min(impact, orbit.energy < 0 ? orbit.period : AWAY);
  for (let i = 0; i < INSIDE; i++) {
    const wait = ((out.time - o.universalTime) * i) / INSIDE;
    path.push(point(coastDrift(from, velocity, o.universalTime, wait).position, o.universalTime + wait));
  }
  const on = (wait: number) => coastDrift(out.position, out.velocity, out.time, wait).position;
  for (let i = 0; i <= AROUND; i++)
    path.push(point(on((length * i) / AROUND), out.time + (length * i) / AROUND));
  const met = low !== null && low <= impact && orbit.periapsis >= 0;
  return {
    exit: out.time,
    orbit,
    periapsis: orbit.periapsis,
    time: low === null ? null : out.time + Math.min(low, impact),
    position: low === null ? null : on(met ? low : Math.min(low, impact)),
    path
  };
}
let known: {key: string; at: number; found: MoonLeaving | null}[] = [];
/** The way on after the Moon, remembered while the orbit stays what it is; null for one that stays at the Moon. */
export function followLeaving(o: OrbitState): MoonLeaving | null {
  if (o.bodyId !== 'moon' || o.energy <= 0) return null;
  const key = [o.evec, o.normal]
      .flatMap(v => v.toArray())
      .concat(o.p / 1e6)
      .map(n => n.toFixed(5))
      .join(),
    kept = known.find(k => k.key === key && Math.abs(o.universalTime - k.at) < 60);
  if (kept) return kept.found;
  let found: MoonLeaving | null = null;
  try {
    found = leaving(o);
  } catch {
    // Past what the conics can follow: nothing is drawn.
  }
  known = [{key, at: o.universalTime, found}, ...known.filter(k => k.key !== key)].slice(0, 4);
  return found;
}
/** What the lowest point over the planet means, in the numbers of a plan. */
export function homeText(way: MoonLeaving): string {
  if (way.time === null || way.orbit.energy >= 0) return 'なし（母星からも離れる）';
  const top = way.orbit.body.atmosphereTop;
  return (
    altitudeText(way.periapsis) +
    (way.periapsis < 0 ? '（地表に当たる）' : way.periapsis > top ? '（大気の外）' : '（大気に入る）')
  );
}
export const LEAVE_WARP = '月の重力圏を出るまで加速';
/** The edge of the Moon's sphere as a goal of the time warp, for a craft on its way out; else null. */
export function leavingWarp(o: OrbitState): WarpPoint | null {
  const way = o.vertical >= 0 ? followLeaving(o) : null;
  return (
    way && {
      event: '月の重力圏を出るまで',
      universalTime: way.exit + 5,
      lead: 0,
      reached: '月の重力圏を出ました：1倍へ戻しました'
    }
  );
}
