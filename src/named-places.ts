// The named places of the planets: where each one lies, where one lands in it, and which one a point is in. What they
// are made of is azuki-ground.ts and oboro-ground.ts; the names are the owner's. Pure.
import {CANYON, DUNES, GROUND_RADIUS, VOLCANO, groundHeight} from './azuki-ground.js';
import {DOMES, OBORO_RADIUS, oboroHeight} from './oboro-ground.js';
import type {SurfacePoint} from './surface-point.js';

export type PlaceId = 'canyon' | 'volcano' | 'dunes' | 'caps' | 'highland' | 'domes';
export interface NamedPlace {
  readonly id: PlaceId;
  readonly name: string;
  /** Its name in an English sentence after a preposition: "You landed" + this. */
  readonly inEnglish: string;
  /** Level ground in it (of which body: `landing.body`), within 400 m no steeper than 3 degrees: what the landing aims at. */
  readonly landing: SurfacePoint;
  /** Where its name stands on the map. */
  readonly labels: readonly SurfacePoint[];
}
const on =
    (body: SurfacePoint['body']) =>
    (latitude: number, longitude: number): SurfacePoint => ({body, latitude, longitude}),
  at = on('azuki'),
  under = on('oboro');
export const NAMED_PLACES: readonly NamedPlace[] = [
  {
    id: 'canyon',
    name: 'キンツバ大峡谷',
    inEnglish: 'in Kintsuba Canyon',
    landing: at(-5.0067, 42.1095),
    labels: [at(-9, 40)]
  },
  {
    id: 'volcano',
    name: 'ダイフク山',
    inEnglish: 'on Mount Daifuku',
    // In the caldera.
    landing: at(16.0868, -78.0452),
    labels: [at(16, -78)]
  },
  {
    id: 'dunes',
    name: 'シルコ砂海',
    inEnglish: 'in the Shiruko Sands',
    // Between the crests.
    landing: at(-4.0467, 123.4403),
    labels: [at(-6, 122)]
  },
  {
    id: 'caps',
    name: 'サトウ冠',
    inEnglish: 'on the Sato Caps',
    // The northern one, the larger; on the level frost before the wall of a trough, 300 m high three kilometres off.
    landing: at(85.24, -135.1431),
    labels: [at(88, 0), at(-88, 0)]
  },
  {
    id: 'highland',
    name: 'ウイロウ高原',
    inEnglish: 'on the Uiro Highlands',
    // On its top, between two folds, 4,550 m up.
    landing: under(11.95, 25.49),
    labels: [under(12, 25)]
  },
  {
    id: 'domes',
    name: 'マンジュウ丘',
    inEnglish: 'on the Manju Hills',
    // On the flat top of the dome in their middle.
    landing: under(-8.9278, -7.9011),
    labels: [under(-9.02, -8.06)]
  }
];
/** How far from its middle each reaches (m), as azuki-ground.ts builds it. */
const FOOT = 112000,
  SAND = 80000,
  NORTH = 78000,
  SOUTH = 46000,
  /** The canyon's band: ends (radians along it), breadth, and the height under which one is in it, not over it. */
  BAND = {from: -1.42, to: 1.5, breadth: 0.55, below: 3000};
type Direction = {readonly x: number; readonly y: number; readonly z: number};
const near = (u: Direction, a: readonly [number, number, number]): number =>
    Math.hypot(u.x - a[0], u.y - a[1], u.z - a[2]) * GROUND_RADIUS,
  dot = (u: Direction, a: readonly [number, number, number]): number => u.x * a[0] + u.y * a[1] + u.z * a[2];
function idAt(u: Direction): PlaceId | null {
  if (near(u, [1, 0, 0]) < NORTH || near(u, [-1, 0, 0]) < SOUTH) return 'caps';
  if (near(u, VOLCANO) < FOOT) return 'volcano';
  if (near(u, DUNES) < SAND) return 'dunes';
  const along = Math.atan2(dot(u, CANYON.along), dot(u, CANYON.middle));
  return Math.abs(dot(u, CANYON.pole)) < BAND.breadth &&
    along > BAND.from &&
    along < BAND.to &&
    groundHeight(u.x, u.y, u.z) < BAND.below
    ? 'canyon'
    : null;
}
/** Oboro's highland is what stands higher (m) than any plain or dome of it. */
const HIGH = 1500,
  /** The hills are the domes nearest to longitude 0 with the ground so far (m) about the foot of each. */
  AMONG = 8000,
  HILLS = DOMES.filter(
    d => Math.hypot(d.at[0] + 0.156, d.at[1] - 0.98, d.at[2] + 0.12) * OBORO_RADIUS < 100000
  );
const idUnder = (u: Direction): PlaceId | null =>
  oboroHeight(u.x, u.y, u.z) > HIGH
    ? 'highland'
    : HILLS.some(
          d => Math.hypot(u.x - d.at[0], u.y - d.at[1], u.z - d.at[2]) * OBORO_RADIUS < d.radius + AMONG
        )
      ? 'domes'
      : null;
const namedPlaceOf = (id: PlaceId): NamedPlace | null => NAMED_PLACES.find(p => p.id === id) ?? null;
/** The named place a direction of a body's own axes lies in; null on the plains and on a body without any. */
export function placeAt(body: string, unit: Direction): NamedPlace | null {
  const id = body === 'azuki' ? idAt(unit) : body === 'oboro' ? idUnder(unit) : null;
  return id && namedPlaceOf(id);
}
/** Whether any place of that body has a name. */
export const hasPlaces = (body: string): boolean => NAMED_PLACES.some(p => p.landing.body === body);
