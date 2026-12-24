// The bodies of the game's world as one table: a tree, each body on an orbit about its parent. What a body is
// (size, pull, air, turn, orbit, ground) is said here and nowhere else; celestial.ts works out where the bodies
// are and which of them holds a craft. Pure: no DOM, no import-time side effects.
import {PLANET} from './planet.js';

/** What saves and files name a body by. */
export type SatelliteId = 'moon' | 'icemoon';
export type PlanetId = 'planet';
export type CelestialBodyId = 'sun' | PlanetId | SatelliteId;
/** The orbit of a body about its parent; angles in radians, from the parent's equator (YZ) and from +Y. */
export interface BodyOrbit {
  /** Half of the long axis (m). */
  readonly radius: number;
  readonly eccentricity: number;
  /** Against the parent's equator; the orbit rises to the north (+X) at the node. */
  readonly inclination: number;
  /** Where it crosses the equator northwards, eastwards from +Y (UT 0: the launch pad's meridian). */
  readonly node: number;
  /** From the node to the lowest point. */
  readonly periapsisArgument: number;
  /** The mean anomaly at UT 0. */
  readonly phase: number;
}
// What orbit math needs from a body. The Sun has no sphere of influence.
export interface BodyPhysics {
  readonly radius: number;
  readonly mu: number;
  readonly atmosphereTop: number;
  readonly sphereOfInfluence?: number;
}
export interface CelestialBody extends BodyPhysics {
  readonly id: CelestialBodyId;
  readonly name: string;
  /** The name on the English display. */
  readonly english: string;
  /** The body it goes round; null for the Sun. */
  readonly parent: CelestialBodyId | null;
  /** Seconds of one turn about its axis, which is the frame's +X (north); 0 for a body that does not turn. */
  readonly rotationPeriod: number;
  readonly orbit: BodyOrbit | null;
}
/** A body that goes round another one: it has an orbit and an edge where its own pull ends. */
export interface OrbitingBody extends CelestialBody {
  readonly id: PlanetId | SatelliteId;
  readonly parent: CelestialBodyId;
  readonly orbit: BodyOrbit;
  /** Half of the long axis of its orbit (m), as `orbit.radius`. */
  readonly orbitRadius: number;
  readonly sphereOfInfluence: number;
}
/** A moon: what the moon missions, the rocks and the airless ground know how to deal with. */
export interface Satellite extends OrbitingBody {
  readonly id: SatelliteId;
  /** Why one goes there, in one line: for its card on the map. */
  readonly reason: string;
  readonly guide: SatelliteGuide;
  readonly surface: SatelliteSurface;
}
/**
 * The ground of a body without air: read by the ground's shader, the rocks, the sky's fill light and the maps.
 * What a craft touches is the sphere of `radius` everywhere. The hills are drawn only, from some kilometres off
 * the craft on, and lie level under it; a basin is level from any distance, so what one sees of it from orbit is
 * what one lands on. Every number here is a uniform of one shared shader (surface-shaders.ts, airlessGLSL): a
 * body of its own look takes other numbers first, and a GLSL of its own only where they do not do.
 */
export interface SatelliteSurface {
  /** A ground of its own look: `ice` (ice-ground.ts). Left out: dust and stone like the Moon's. */
  readonly look?: 'ice';
  /** Its disc on the orbit map where that is too small for a picture: the lit side and the limb. */
  readonly disc: readonly [string, string];
  /** Its mark on the map of the tracking station. */
  readonly mark: string;
  /** Metres of the drawn relief, by the size of the shapes: a ninth of the radius, 1/75 and 1/260 of it. */
  readonly hills: readonly [highlands: number, hills: number, rough: number];
  /** The mean of the hills and swells without the highlands: from above the ground is drawn that much lower. */
  readonly hillMean: number;
  /** No hill drawn is higher (m). */
  readonly highest: number;
  /** The low swells near the craft, 1/260 and 1/1100 of the radius wide, and their mean (m). */
  readonly swells: readonly [number, number, number];
  /** Broad dark plains (the Moon's maria): of a field from 0 to 1 the part between which they begin and are whole. */
  readonly plains: readonly [number, number];
  /** How level those plains are: 0 the hills go on in them, 1 they are flat at the sphere's own height. */
  readonly level: number;
  /** Reflectance of the high ground and of the plains; linear RGB of its colder and its warmer dust. */
  readonly albedo: readonly [number, number];
  readonly tint: readonly [readonly [number, number, number], readonly [number, number, number]];
  /** The colour of the plains (linear RGB), and how much of it they take (0: the dust's own). */
  readonly plainTint: readonly [number, number, number, number];
  /** Depth of its craters and of its loose stones against the Moon's, and how bright the stones are. */
  readonly craters: number;
  readonly rocks: number;
  /** What the lit ground sends back into the shadows of a craft: linear RGB. */
  readonly glow: readonly [number, number, number];
}
/** What the planners and autopilots aim at on the way there and back: flown and measured, not derived. */
export interface SatelliteGuide {
  /** Flight times (s) and distances (m) beyond the moon that the search of a departure tries. */
  readonly durations: readonly number[];
  readonly aims: readonly number[];
  /** Metres over the ground within which the pass of a departure has to lie. */
  readonly pass: readonly [number, number];
  /** On the way there: a pass lower or higher than this (m) is to be put right, and the height that is aimed at. */
  readonly mend: {readonly low: number; readonly high: number; readonly aim: number};
  /**
   * The speed (m/s) kept far from the moon that is enough to fall home from there, at the best moment and in
   * the best direction.
   */
  readonly homeSpeed: number;
  /**
   * Degrees between the plane of a low orbit and the moon's motion up to which the way home is as good as the
   * best, is found nearly always, and beyond which hardly ever (homeward-window.ts).
   */
  readonly homeward: {readonly good: number; readonly open: number; readonly shut: number};
  /** The height (m) of the circle a practice flight begins on. */
  readonly start: number;
  /** Heights (m) an automatic ascent takes as its target: at the least, usually, and at the most. */
  readonly ascent: {readonly least: number; readonly usual: number; readonly most: number};
}

/** The root of the tree. (Stock Kerbol, to which the home planet's own numbers belong.) */
export const SUN = Object.freeze({
  id: 'sun',
  name: '太陽',
  english: 'Sun',
  parent: null,
  radius: 261600000,
  mu: 1.17233279483249e18,
  atmosphereTop: 0,
  rotationPeriod: 0,
  orbit: null
} as const) satisfies CelestialBody;

/** Where the Sun stands at UT 0, from the home planet: mid-morning at the launch pad, 24.1 degrees north. */
const [NORTH, UP, EAST] = [12, 24, 12].map(n => n / Math.sqrt(864));
/**
 * The home planet, on which the frame of the game stands: it falls round the Sun together with the frame, so
 * that a flight about the planet is told in small numbers (celestial.ts).
 *
 * Its axis leans 24.1 degrees against its orbit, and UT 0 is midsummer in the north: from there the Sun moves
 * along the equator, slowest northwards and southwards, so that the first weeks have the light of the first day.
 * The orbit is given against the planet's own equator like every other: it is inclined by the lean, and the
 * planet stands at its southernmost point, a quarter turn before the node.
 */
export const PRIMARY = Object.freeze({
  ...PLANET,
  id: 'planet',
  name: 'ラムネ',
  english: 'Ramune',
  parent: 'sun',
  // Stock Kerbin sidereal rotation, KittopiaTech Configs/Kerbin.cfg; its orbit's size and edge are too.
  rotationPeriod: 21549.4251830898,
  orbit: Object.freeze({
    radius: 13599840256,
    eccentricity: 0,
    inclination: Math.asin(NORTH),
    node: Math.atan2(-UP, EAST),
    periapsisArgument: 0,
    phase: 1.5 * Math.PI
  }),
  orbitRadius: 13599840256,
  sphereOfInfluence: 84159286
} as const) satisfies OrbitingBody;

const satellite = (
  body: Omit<Satellite, 'orbit' | 'orbitRadius'> & {
    orbit: Partial<BodyOrbit> & Pick<BodyOrbit, 'radius' | 'phase'>;
  }
): Satellite => {
  const orbit = Object.freeze({
    eccentricity: 0,
    inclination: 0,
    node: 0,
    periapsisArgument: 0,
    ...body.orbit
  });
  return Object.freeze({...body, orbit, orbitRadius: orbit.radius});
};
// Physical/orbit parameters: KittopiaTech stock Mun dump (see CELESTIAL.md).
export const MOON: Satellite = satellite({
  id: 'moon',
  name: 'モナカ',
  english: 'Monaka',
  parent: 'planet',
  reason: 'はじめて降りる、べつの天体。よその星へ行く前の、いちばん近い練習場',
  radius: 200000,
  mu: 65138397520.7807,
  atmosphereTop: 0,
  rotationPeriod: 0,
  // (It lies in YZ, the plane of the first 80 km trial orbit.)
  orbit: {radius: 12000000, phase: 1.70000004768372},
  sphereOfInfluence: 2429559.11656475,
  guide: {
    durations: [12000, 18000, 24000, 30000, 36000],
    aims: [400000, 800000, 1200000],
    pass: [10000, 1000000],
    mend: {low: 10000, high: 1000000, aim: 60000},
    // The cheapest returns the search finds from circles of 10 to 500 km keep 251 to 262.
    homeSpeed: 250,
    homeward: {good: 10, open: 18, shut: 31},
    // The least clears the tallest hill the Moon is drawn with (1.64 km) by five times its height and the
    // tolerance of the ascent, and is where KSP's players stay clear of its Mun's mountains (7 km); time warp of
    // 10x and more needs 1 km. Above the greatest the way up is longer than half a day of coasting is worth.
    start: 20000,
    ascent: {least: 10000, usual: 30000, most: 500000}
  },
  surface: {
    disc: ['#c2c1b8', '#656971'],
    mark: '#95928b',
    hills: [1100, 420, 120],
    hillMean: 291,
    highest: 3500,
    swells: [34, 9, 21.5],
    plains: [0.48, 0.56],
    level: 0,
    albedo: [0.2, 0.115],
    tint: [
      [1, 0.965, 0.92],
      [0.94, 0.96, 1]
    ],
    plainTint: [1, 1, 1, 0],
    craters: 1,
    rocks: 1,
    glow: [0.27, 0.26, 0.25]
  }
});

/**
 * The second moon: small, of ice, far out and on a tilted orbit. (Its name is a working name; the id is what
 * saves carry and stays.) The numbers are this game's own:
 *  - 1/20 g on 60 km of radius: a circle at 10 km goes 160 m/s, slow enough to hop about, and every craft that
 *    can land on the Moon has fuel for several landings here.
 *  - 28,000 km out, 2.3 times as far as the Moon: 25 hours of coasting, half a minute at 10,000x, and only some
 *    50 m/s more than the way to the Moon. Its sphere of influence and the Moon's keep 12,000 km apart.
 *  - 8 degrees of inclination: what makes the way there worth a thought. Straight from an equatorial orbit it is
 *    cheap only when the moon will stand near the equator; else the plane is matched first (318 m/s), or the
 *    launch waits for the plane to pass over the pad.
 *  - It does not turn, like the Moon: the lit side stays lit, and a landing place stays where the map shows it.
 */
export const ICE_MOON: Satellite = satellite({
  id: 'icemoon',
  name: 'シラタマ',
  english: 'Shiratama',
  parent: 'planet',
  reason: '重力は地上の20分の1。わずかな燃料で跳んで、何度でも降りなおせる氷の衛星',
  radius: 60000,
  mu: 1.8e9,
  atmosphereTop: 0,
  rotationPeriod: 0,
  orbit: {radius: 28000000, inclination: (8 * Math.PI) / 180, node: 0.7, phase: 4.1},
  // 28,000 km times (mu / the planet's)^(2/5).
  sphereOfInfluence: 1349000,
  guide: {
    durations: [50000, 62000, 74000, 86000, 98000, 110000],
    aims: [130000, 170000, 230000],
    pass: [5000, 600000],
    mend: {low: 5000, high: 200000, aim: 25000},
    // The search finds returns from circles of 10 to 100 km that keep 275 to 280.
    homeSpeed: 272,
    // Slower and farther out than the Moon it leaves less room: of 72 orbits each the search finds a way home
    // from all at 2 degrees, from 70 at 4, 64 at 6, 50 at 10 and 30 at 15 to 20.
    homeward: {good: 2, open: 5, shut: 31},
    start: 10000,
    // (The tallest hill it is drawn with is 0.6 km.)
    ascent: {least: 5000, usual: 10000, most: 200000}
  },
  surface: {
    look: 'ice',
    disc: ['#dfeaf2', '#7f97ab'],
    mark: '#cfe3f0',
    hills: [420, 150, 45],
    // The basins lie at the sphere's own height from wherever one looks: the hills stand on it.
    hillMean: 13,
    highest: 700,
    swells: [20, 6, 13],
    plains: [0.47, 0.53],
    level: 1,
    albedo: [0.76, 0.6],
    tint: [
      [0.94, 0.99, 1],
      [0.74, 0.92, 0.92]
    ],
    plainTint: [0.64, 0.9, 0.95, 0.95],
    craters: 0.6,
    rocks: 0.75,
    glow: [0.42, 0.47, 0.52]
  }
});

/** The moons, nearest first; the planets, from the Sun outwards; and all bodies, the root first. */
export const SATELLITES: readonly Satellite[] = [MOON, ICE_MOON];
export const PLANETS: readonly OrbitingBody[] = [PRIMARY];
export const BODIES: readonly CelestialBody[] = [SUN, ...PLANETS, ...SATELLITES];

const ORBITING: readonly OrbitingBody[] = [...PLANETS, ...SATELLITES],
  byId = new Map<string, CelestialBody>(BODIES.map(b => [b.id, b])),
  circling = new Map<string, readonly OrbitingBody[]>(
    BODIES.map(b => [b.id, ORBITING.filter(s => s.parent === b.id)])
  ),
  satellites = new Map<string, readonly Satellite[]>(
    BODIES.map(b => [b.id, SATELLITES.filter(s => s.parent === b.id)])
  );
/** Whether a value read from a file names a body. */
export const isBodyId = (id: unknown): id is CelestialBodyId => typeof id === 'string' && byId.has(id);
/** Whether it names one with a ground to stand on: any but the Sun. */
export const hasGround = (id: unknown): id is CelestialBodyId => isBodyId(id) && id !== SUN.id;
export function bodyById(id: string): CelestialBody {
  const body = byId.get(id);
  if (!body) throw Error('未知の天体です');
  return body;
}
/** The body of that id with its orbit and its edge; null for the Sun and for what is no body. */
export const orbitingById = (id: string | null | undefined): OrbitingBody | null =>
  ORBITING.find(b => b.id === id) ?? null;
/** What goes round a body: of the Sun the planets, of a planet its moons. */
export const circlingBodies = (body: {readonly id: string}): readonly OrbitingBody[] =>
  circling.get(body.id) ?? [];
/** The moon of that id; null for the Sun, for a planet and for what is no body. */
export const satelliteById = (id: string | null | undefined): Satellite | null =>
  SATELLITES.find(s => s.id === id) ?? null;
/** The moons of a planet, nearest first; none of the Sun. */
export const moonsOf = (body: {readonly id: string}): readonly Satellite[] => satellites.get(body.id) ?? [];
/** Whether a body goes round the home planet: what a craft comes home from. */
export const aroundHome = (id: string | null | undefined): boolean =>
  satelliteById(id)?.parent === PRIMARY.id;
/** Whether there is air about it, of which the curves are planet.ts's. */
export const hasAir = (body: Pick<BodyPhysics, 'atmosphereTop'>): boolean => body.atmosphereTop > 0;

/** Rad/s of the mean motion about the parent, seconds of one round, and the least and greatest distance from it. */
export interface OrbitShape {
  rate: number;
  period: number;
  nearest: number;
  farthest: number;
}
const shapes = new Map<string, OrbitShape>(
  ORBITING.map(({id, parent, orbit}) => {
    const rate = Math.sqrt(bodyById(parent).mu / orbit.radius ** 3);
    return [
      id,
      {
        rate,
        period: (2 * Math.PI) / rate,
        nearest: orbit.radius * (1 - orbit.eccentricity),
        farthest: orbit.radius * (1 + orbit.eccentricity)
      }
    ];
  })
);
export function orbitShape(moon: Pick<OrbitingBody, 'id'>): OrbitShape {
  const shape = shapes.get(moon.id);
  if (!shape) throw Error('未知の天体です');
  return shape;
}
/** An orbit about the parent that stays lower than this (m from its centre) never meets the moon. */
export const reachOf = (moon: Satellite): number => orbitShape(moon).nearest - 2.2 * moon.sphereOfInfluence;
