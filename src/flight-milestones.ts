// What a flight has achieved so far, from what its craft does now: space, an orbit, a moon's sphere, an orbit
// of that moon, a landing there. For the words at the moment (flight-flow-ui.ts), the goal line and the result
// card; the records of the space centre are kept by exploration-history.ts and lunar-achievements.ts.
// Pure apart from the small store at the end, which carries a flight's list over a reload.
import {storageKey} from './app-id.js';
import {WORLDS, SUN, satelliteById, type Satellite, type SatelliteId} from './bodies.js';
import {named, placed} from './body-names.js';
import {NAMED_PLACES, type NamedPlace, type PlaceId} from './named-places.js';
/** Space begins here on the home planet (its atmosphere ends). */
export const SPACE_ALTITUDE = 70000;

/** What there is to reach at a moon. */
const AT_MOON = ['arrival', 'orbit', 'landing'] as const;
export type MoonDeed = (typeof AT_MOON)[number];
/** A landing in a named place of a planet, beside the landing on it. */
type PlaceMilestone = `${SatelliteId}-landing-${PlaceId}`;
export type Milestone = 'space' | 'orbit' | `${SatelliteId}-${MoonDeed}` | PlaceMilestone;
const placeMilestone = (moon: Pick<Satellite, 'id'>, place: NamedPlace): PlaceMilestone =>
    `${moon.id}-landing-${place.id}`,
  placesOn = (moon: Pick<Satellite, 'id'>): readonly NamedPlace[] =>
    NAMED_PLACES.filter(p => p.landing.body === moon.id);
export const moonMilestone = (moon: Pick<Satellite, 'id'>, deed: MoonDeed): Milestone => `${moon.id}-${deed}`;
/** In the order of their weight: the last one reached names the flight. */
export const MILESTONES: readonly Milestone[] = [
  'space',
  'orbit',
  ...AT_MOON.flatMap(deed =>
    WORLDS.flatMap((moon): Milestone[] => [
      moonMilestone(moon, deed),
      ...(deed === 'landing' ? placesOn(moon).map(p => placeMilestone(moon, p)) : [])
    ])
  )
];
/** The moon and the deed a milestone names, and the place of it where that has a name; null for those of home. */
export function atMoon(
  m: Milestone | null | undefined
): {moon: Satellite; deed: MoonDeed; place?: NamedPlace} | null {
  for (const moon of WORLDS) {
    const place = placesOn(moon).find(p => m === placeMilestone(moon, p));
    if (place) return {moon, deed: 'landing', place};
    for (const deed of AT_MOON) if (m === moonMilestone(moon, deed)) return {moon, deed};
  }
  return null;
}
/** The milestone a record of the space centre says the same as; undefined for any other record. */
export function recordedMilestone(e: {type: string; bodyId?: string}): Milestone | undefined {
  const deed = e.type === 'moon-arrival' ? 'arrival' : e.type === 'moon-landing' ? 'landing' : null,
    moon = deed && satelliteById(e.bodyId ?? 'moon');
  return deed && moon ? moonMilestone(moon, deed) : e.type === 'orbit' ? 'orbit' : undefined;
}
/** The deeds at one moon under the names of the first: what is said about that moon asks for no other. */
export function deedsAt(reached: ReadonlySet<Milestone>, moon: Satellite): Set<Milestone> {
  return new Set(
    [...reached].flatMap((m): Milestone[] => {
      const at = atMoon(m);
      return !at ? [m] : at.moon.id === moon.id ? [`moon-${at.deed}`] : [];
    })
  );
}
export interface MilestoneSample {
  bodyId: string;
  altitude: number;
  periapsis: number;
  apoapsis: number;
  /** Speed about the body (m/s): on the ground a landing counts once it stands. */
  surfaceSpeed: number;
  /** Height (m) at which the body's own pull ends; undefined for the Sun. */
  influence?: number;
  landed: boolean;
  crashed: boolean;
  /** The named place it stands in. */
  place?: PlaceId | undefined;
}
/** An orbit of a moon clears its hills by this much (m). */
const MOON_CLEAR = 1000;
/** What this moment proves, in the order of MILESTONES. */
export function milestonesNow(s: MilestoneSample): Milestone[] {
  if (s.crashed) return [];
  const moon = satelliteById(s.bodyId);
  if (s.bodyId === SUN.id) return ['space'];
  if (!moon)
    return s.landed || s.altitude < SPACE_ALTITUDE
      ? []
      : s.periapsis >= SPACE_ALTITUDE
        ? ['space', 'orbit']
        : ['space'];
  const reached: Milestone[] = ['space', moonMilestone(moon, 'arrival')];
  if (s.landed) {
    if (s.surfaceSpeed < 1) {
      reached.push(moonMilestone(moon, 'landing'));
      const place = placesOn(moon).find(p => p.id === s.place);
      if (place) reached.push(placeMilestone(moon, place));
    }
  } else if (
    s.periapsis >= MOON_CLEAR &&
    Number.isFinite(s.apoapsis) &&
    s.apoapsis >= s.periapsis &&
    s.apoapsis < (s.influence ?? Infinity)
  )
    reached.push(moonMilestone(moon, 'orbit'));
  return reached;
}
const HOME_NEWS = {
    space: '高度70 km：ここから宇宙です！',
    orbit: '軌道に乗りました！ 母星を回っています'
  },
  MOON_NEWS: Readonly<Record<MoonDeed, string>> = {
    arrival: 'モナカに着きました！ ここから先はモナカの重力圏です',
    orbit: 'モナカを回る軌道に乗りました！',
    landing: 'モナカに着陸しました！'
  };
/** The words at the moment it happens. */
export function milestoneNews(m: Milestone): string {
  const at = atMoon(m);
  return at?.place
    ? placed('モナカに着陸しました！', at.place)
    : at
      ? named(MOON_NEWS[at.deed], at.moon)
      : HOME_NEWS[m === 'space' ? 'space' : 'orbit'];
}
/** The greatest of them; null for a flight inside the air. */
export function greatest(reached: ReadonlySet<Milestone>): Milestone | null {
  return MILESTONES.findLast(m => reached.has(m)) ?? null;
}
/** What the craft that came home has done, as one sentence. */
export function deedText(reached: ReadonlySet<Milestone>): string {
  const best = greatest(reached),
    at = atMoon(best);
  return at?.place
    ? placed('モナカに着陸して、ぶじに帰ってきました！', at.place)
    : at
      ? named(
          at.deed === 'landing'
            ? 'モナカに着陸して、ぶじに帰ってきました！'
            : at.deed === 'orbit'
              ? 'モナカを回って、ぶじに帰ってきました！'
              : 'モナカのそばまで行って、ぶじに帰ってきました！',
          at.moon
        )
      : best === 'orbit'
        ? '軌道に乗って、ぶじに帰ってきました！'
        : best === 'space'
          ? '宇宙からぶじに帰ってきました！'
          : 'ぶじに帰ってきました！';
}

const KEY = storageKey('flight-milestones'),
  /** Entries kept: some five for each of the last forty flights. */
  KEPT = 200;
/** What the player has ever reached: it stays when a flight is undone. */
const EVER = storageKey('reached');
export function everReached(storage: Pick<Storage, 'getItem'>): Set<Milestone> {
  let kept: unknown = null;
  try {
    kept = JSON.parse(storage.getItem(EVER) ?? '[]');
  } catch {
    // It begins anew.
  }
  const names = [...(Array.isArray(kept) ? kept : []), ...readKept(storage).flatMap(e => e[2])];
  return new Set(MILESTONES.filter(m => names.includes(m)));
}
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
    const ever = everReached(storage).add(reached);
    storage.setItem(KEY, JSON.stringify([...readKept(storage), [vesselId, time, [reached]]].slice(-KEPT)));
    storage.setItem(EVER, JSON.stringify([...ever]));
  } catch {
    // A full store only costs the words after a reload.
  }
}
