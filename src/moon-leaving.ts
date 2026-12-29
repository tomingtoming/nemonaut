// Where a path that leaves a moon goes: out of its sphere of influence and on around the planet, up to its
// nearest point there, as the map draws it and the planner names it; and a path that leaves the planet, on
// around the Sun. The counterpart of moon-encounter.ts, on
// the same conics the flight coasts on. Pure apart from the remembered answers: no DOM, no flight state.
import type {WarpPoint} from './auto-warp.js';
import type * as T from 'three';
import {PRIMARY, SUN, orbitingById, orbitShape, homeMoonById} from './bodies.js';
import {named} from './body-names.js';
import {bodyState, type OrbitState} from './celestial.js';
import {coastDrift} from './coast-orbit.js';
import {lunarEscape} from './lunar-return.js';
import {apsisPlan, surfaceImpactTime} from './orbit-plan.js';
import {altitudeText} from './map-rows.js';
import {followEncounter, type EncounterPoint, type MoonEncounter} from './moon-encounter.js';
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
  /** Seconds a path that leaves the planet as well is followed, and one that leaves the Sun. */
  AWAY = 400000,
  AWAY_FROM_SUN = orbitShape(PRIMARY).period;
function leaving(o: OrbitState): MoonLeaving | null {
  const from = o.r.clone().add(o.center),
    velocity = o.relativeVelocity.clone().add(o.bodyVelocity),
    out = lunarEscape(from, velocity, o.universalTime);
  if (!out) return null;
  const point = (position: T.Vector3, time: number): EncounterPoint => ({
      time,
      position,
      moon: bodyState(o.body, time).position
    }),
    path: EncounterPoint[] = [],
    {orbit} = out,
    low = apsisPlan(orbit).periapsis?.time ?? null,
    impact = surfaceImpactTime(orbit),
    length = Math.min(impact, orbit.energy < 0 ? orbit.period : orbit.body.parent ? AWAY : AWAY_FROM_SUN);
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
/** The way on after the Moon; null for a path that stays there, and for one about the planet. */
export const followLeaving = (o: OrbitState): MoonLeaving | null =>
  homeMoonById(o.bodyId) ? followOut(o) : null;
/** The same of any body with an edge, remembered while the orbit stays what it is. */
export function followOut(o: OrbitState): MoonLeaving | null {
  if (!orbitingById(o.bodyId) || o.energy <= 0) return null;
  const key = [o.evec, o.normal]
      .flatMap(v => v.toArray())
      .concat(o.p / 1e6)
      .map(n => n.toFixed(5))
      .concat(o.bodyId)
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
/** The next meeting on the way: of the orbit itself, or, where that leaves a planet, of the one about the Sun after it. */
export function passAhead(o: OrbitState): MoonEncounter | null {
  const own = followEncounter(o);
  if (own?.enter != null || o.energy <= 0) return own;
  const after = followOut(o)?.orbit;
  return (after?.bodyId === SUN.id ? followEncounter(after) : null) ?? own;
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
/** What is said about the edge of a body's sphere, on the way out. */
export interface EdgeWords {
  warp: string;
  event: string;
  reached: string;
  /** The part of the path beyond it. */
  beyond: string;
}
export const edgeWords = (body: {readonly id: string}): EdgeWords =>
  body.id === PRIMARY.id
    ? {
        warp: '母星の重力圏を出るまで早送り',
        event: '母星の重力圏を出るまで',
        reached: '母星の重力圏を出ました。ここからは太陽を回ります：1倍へ戻しました',
        beyond: '母星の重力圏を出たあと（太陽を回る）'
      }
    : {
        warp: named('モナカの重力圏を出るまで早送り', body),
        event: named('モナカの重力圏を出るまで', body),
        reached: named('モナカの重力圏を出ました：1倍へ戻しました', body),
        beyond: named('モナカの重力圏を出たあと', body)
      };
/** The edge of a body's sphere as a goal of the time warp, for a craft on its way out; else null. */
export function leavingWarp(o: OrbitState): WarpPoint | null {
  const way = o.vertical >= 0 ? followOut(o) : null,
    {event, reached} = edgeWords(o.body);
  return way && {event, universalTime: way.exit + 5, lead: 0, reached};
}
