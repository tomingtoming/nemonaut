// The bodies of the game's world as one table: a tree, each body on an orbit about its parent. What a body is
// (size, pull, air, turn, orbit, ground) is said here and nowhere else; celestial.ts works out where the bodies
// are and which of them holds a craft. Pure: no DOM, no import-time side effects.
import {PLANET, THICK_AIR, THIN_AIR, type Air} from './planet.js';

/** What saves and files name a body by. */
export type SatelliteId = 'moon' | 'icemoon' | 'azuki' | 'kinako' | 'goma' | 'oboro';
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
  /** What its air is, where that is not the home planet's (planet.ts, bodyAir). */
  readonly air?: Air;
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
/**
 * A world to land on away from home, a moon or a planet: what the ground's shader, the landing, the ascent and the
 * burns into its orbit know how to deal with.
 */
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
  /** A ground of its own look: `ice` (ice-ground.ts), `red` (red-ground.ts, on the solid hills of azuki-ground.ts), `cloud` (cloud-ground.ts). Left out: dust and stone like the Moon's. */
  readonly look?: 'ice' | 'red' | 'cloud';
  /** Its disc on the orbit map where that is too small for a picture: the lit side and the limb. */
  readonly disc: readonly [string, string];
  /** Its mark on the map of the tracking station. */
  readonly mark: string;
  /** The colour of its air on the limb (#rrggbb), where it has any. */
  readonly haze?: string;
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

/** Nearer to the Sun's surface than this (m) its light alone, a hundred times that at home, burns any craft. */
export const SUN_FIRE = 1.1e9;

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

/**
 * The red planet, the first one beyond home. The numbers are this game's own:
 *  - a third of home's pull on 330 km of radius: a low circle goes 970 m/s, and what lands on the Moon can come
 *    up again from here.
 *  - 1.5 times as far from the Sun as home, on a slightly long orbit 0.3 degrees off home's: some 300 days of six
 *    hours on the way, 1,080 m/s to leave a low orbit for it, a window every 900 days.
 *  - thin air up to 45 km: enough to burn off the speed of an orbit, not enough to land by a parachute alone.
 *  - A day of six and a half hours, a little longer than home's: the ground goes 89 m/s at the equator.
 *  - It stands so that the first window opens in the first days, when the way out lies near home's equator (home's
 *    axis leans against the planets' orbits; at UT 0 it leans along the way of home's own motion).
 */
export const AZUKI: Satellite = satellite({
  id: 'azuki',
  name: 'アズキ',
  english: 'Azuki',
  parent: 'sun',
  reason: 'はじめて行く、よその惑星。重力は地上の3分の1。薄い大気は、速度を落としても、止めてはくれない',
  radius: 330000,
  mu: 3.5937e11,
  atmosphereTop: 45000,
  air: THIN_AIR,
  rotationPeriod: 23400,
  orbit: {
    radius: 20.9e9,
    eccentricity: 0.05,
    inclination: PRIMARY.orbit.inclination + (0.3 * Math.PI) / 180,
    node: PRIMARY.orbit.node,
    periapsisArgument: 1.05,
    phase: 4.54
  },
  // 20.9e9 m times (mu / the Sun's)^(2/5).
  sphereOfInfluence: 51800000,
  guide: {
    // (Of the search for a moon's departure: the way here is found by transfer windows.)
    durations: [],
    aims: [],
    pass: [50000, 20000000],
    mend: {low: 50000, high: 1000000, aim: 80000},
    homeSpeed: 840,
    homeward: {good: 10, open: 18, shut: 90},
    start: 60000,
    // (Clear of the air by five kilometres.)
    ascent: {least: 50000, usual: 60000, most: 1000000}
  },
  surface: {
    look: 'red',
    disc: ['#d08a63', '#7c4230'],
    mark: '#c87a55',
    haze: '#e0a878',
    hills: [900, 380, 100],
    hillMean: 260,
    highest: 3000,
    swells: [30, 9, 20],
    plains: [0.45, 0.58],
    level: 0,
    albedo: [0.22, 0.13],
    tint: [
      [1.15, 0.72, 0.48],
      [1.02, 0.62, 0.42]
    ],
    plainTint: [0.62, 0.4, 0.32, 0.4],
    craters: 0.55,
    rocks: 0.9,
    glow: [0.36, 0.2, 0.13]
  }
});

/**
 * The two small moons of the red planet, rocks rather than worlds: low orbits about them go 21 and 7 m/s, and what
 * takes off from them needs hardly any fuel. The way to the first from a low orbit about the planet takes 320 m/s
 * and three hours, to the second 370 m/s and fifteen, on an orbit tilted by 9 degrees.
 */
export const KINAKO: Satellite = satellite({
  id: 'kinako',
  name: 'キナコ',
  english: 'Kinako',
  parent: 'azuki',
  reason: 'アズキを間近に見下ろす小さな岩。重力は地上の200分の1で、着陸はドッキングに近い',
  radius: 12000,
  mu: 7.2e6,
  atmosphereTop: 0,
  // Tide-locked: once an orbit.
  rotationPeriod: 2 * Math.PI * Math.sqrt(2900000 ** 3 / AZUKI.mu),
  orbit: {radius: 2900000, phase: 2.4},
  // 2,900 km times (mu / the planet's)^(2/5).
  sphereOfInfluence: 38300,
  guide: {
    durations: [7000, 8500, 10000, 11500, 13000, 15000],
    aims: [14000, 20000, 28000],
    pass: [1000, 32000],
    mend: {low: 1500, high: 20000, aim: 5000},
    // (To a low orbit about the planet.)
    homeSpeed: 181,
    homeward: {good: 10, open: 18, shut: 31},
    start: 5000,
    ascent: {least: 3000, usual: 5000, most: 20000}
  },
  surface: {
    disc: ['#cdb894', '#6f6250'],
    mark: '#c2ab84',
    hills: [500, 40, 8],
    hillMean: 26,
    highest: 700,
    swells: [3, 1, 2],
    plains: [0.5, 0.6],
    level: 0,
    albedo: [0.26, 0.2],
    tint: [
      [1.2, 0.95, 0.62],
      [1.1, 0.9, 0.62]
    ],
    plainTint: [1, 0.92, 0.75, 0.3],
    craters: 0.8,
    rocks: 1,
    glow: [0.3, 0.26, 0.2]
  }
});
export const GOMA: Satellite = satellite({
  id: 'goma',
  name: 'ゴマ',
  english: 'Goma',
  parent: 'azuki',
  reason: '黒い小さなかたまり。秒速13 mで、もう重力を振り切ってしまう',
  radius: 6000,
  mu: 540000,
  atmosphereTop: 0,
  // (The same.)
  rotationPeriod: 2 * Math.PI * Math.sqrt(9500000 ** 3 / AZUKI.mu),
  orbit: {
    radius: 9500000,
    eccentricity: 0.05,
    inclination: (9 * Math.PI) / 180,
    node: 2.2,
    periapsisArgument: 0.6,
    phase: 5
  },
  // 9,500 km times (mu / the planet's)^(2/5).
  sphereOfInfluence: 44500,
  guide: {
    durations: [40000, 47000, 54000, 61000, 68000],
    aims: [14000, 22000, 32000],
    pass: [1000, 38000],
    mend: {low: 1500, high: 25000, aim: 5000},
    homeSpeed: 140,
    homeward: {good: 5, open: 12, shut: 31},
    start: 5000,
    ascent: {least: 3000, usual: 5000, most: 25000}
  },
  surface: {
    disc: ['#6d655c', '#2e2a27'],
    mark: '#7a7067',
    hills: [900, 30, 6],
    hillMean: 20,
    highest: 1100,
    swells: [2, 1, 1.5],
    plains: [0.5, 0.6],
    level: 0,
    albedo: [0.07, 0.05],
    tint: [
      [1, 0.94, 0.88],
      [0.96, 0.94, 0.94]
    ],
    plainTint: [1, 1, 1, 0],
    craters: 1,
    rocks: 1,
    glow: [0.1, 0.09, 0.08]
  }
});

/**
 * The planet under the cloud, the next one inward from home. The numbers are this game's own:
 *  - nearly home's size and pull, and an air three times as thick at the ground and 480 K hot: a parachute alone brings a
 *    craft down, and its electronics last some minutes there. What lands does not come back with the craft of today.
 *  - 0.73 of home's distance from the Sun: 170 days on the way, 1,000 m/s to leave a low orbit for it, a window every
 *    700 days.
 *  - It turns backwards and hardly at all.
 */
export const OBORO: Satellite = satellite({
  id: 'oboro',
  name: 'オボロ',
  english: 'Oboro',
  parent: 'sun',
  reason:
    '雲におおわれた、あつい惑星。パラシュートだけで降りられるが、地上の熱で電子機器はやがて止まる。戻ってくるのは、いちばんむずかしい',
  radius: 640000,
  mu: 3.52256e12,
  atmosphereTop: 95000,
  air: THICK_AIR,
  rotationPeriod: -1080000,
  orbit: {
    radius: 9.9e9,
    eccentricity: 0.01,
    inclination: PRIMARY.orbit.inclination + (2 * Math.PI) / 180,
    node: PRIMARY.orbit.node,
    periapsisArgument: 2.2,
    // (First window from a low orbit about home: day 110, within a hundredth of the best there is.)
    phase: 0.476
  },
  // 9.9e9 m times (mu / the Sun's)^(2/5).
  sphereOfInfluence: 61200000,
  guide: {
    durations: [],
    aims: [],
    pass: [100000, 20000000],
    mend: {low: 100000, high: 1200000, aim: 130000},
    homeSpeed: 900,
    homeward: {good: 10, open: 18, shut: 90},
    start: 110000,
    ascent: {least: 100000, usual: 110000, most: 1000000}
  },
  // (A plain ball of cloud for now.)
  surface: {
    look: 'cloud',
    disc: ['#f0e2bf', '#8f7a52'],
    mark: '#e6d3a4',
    haze: '#f2dfae',
    hills: [0, 0, 0],
    hillMean: 0,
    highest: 1,
    swells: [0, 0, 0],
    plains: [0.3, 0.9],
    level: 1,
    albedo: [0.62, 0.55],
    tint: [
      [1.06, 0.98, 0.78],
      [1.02, 0.95, 0.8]
    ],
    plainTint: [1, 0.93, 0.74, 0.4],
    craters: 0,
    rocks: 0.6,
    glow: [0.5, 0.42, 0.28]
  }
});

/**
 * The moons of the home planet, nearest first; all worlds one can land on away from home; the planets, from the
 * Sun outwards; and all bodies, the root first.
 */
export const SATELLITES: readonly Satellite[] = [MOON, ICE_MOON];
export const WORLDS: readonly Satellite[] = [...SATELLITES, AZUKI, KINAKO, GOMA, OBORO];
export const PLANETS: readonly OrbitingBody[] = [OBORO, PRIMARY, AZUKI];
export const BODIES: readonly CelestialBody[] = [SUN, ...PLANETS, ...SATELLITES, KINAKO, GOMA];

const ORBITING: readonly OrbitingBody[] = [...PLANETS, ...SATELLITES, KINAKO, GOMA],
  byId = new Map<string, CelestialBody>(BODIES.map(b => [b.id, b])),
  circling = new Map<string, readonly OrbitingBody[]>(
    BODIES.map(b => [b.id, ORBITING.filter(s => s.parent === b.id)])
  ),
  satellites = new Map<string, readonly Satellite[]>(
    PLANETS.map(b => [b.id, WORLDS.filter(s => s.parent === b.id)])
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
/** The world to land on of that id; null for the Sun, for the home planet and for what is no body. */
export const satelliteById = (id: string | null | undefined): Satellite | null =>
  WORLDS.find(s => s.id === id) ?? null;
/** The same only of a moon of the home planet, from where a single burn leads home. */
export const homeMoonById = (id: string | null | undefined): Satellite | null =>
  SATELLITES.find(s => s.id === id) ?? null;
/** The moons of a planet, nearest first; none of the Sun: what goes round it are planets. */
export const moonsOf = (body: {readonly id: string}): readonly Satellite[] => satellites.get(body.id) ?? [];
/** The planet beyond home that a moon goes round; null for home's moons, for the planets and for what is no body. */
export function planetOfMoon(id: string | null | undefined): Satellite | null {
  const moon = satelliteById(id);
  return moon && moon.parent !== SUN.id ? satelliteById(moon.parent) : null;
}
/** Whether a body goes round the home planet: what a craft comes home from. */
export const aroundHome = (id: string | null | undefined): boolean => !!homeMoonById(id);
/** An orbit whose lowest point (m) stays over this is left alone by the ground and the air. */
export const clearHeight = (body: Pick<BodyPhysics, 'atmosphereTop'>): number =>
  Math.max(1000, body.atmosphereTop);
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
export const reachOf = (moon: OrbitingBody): number =>
  orbitShape(moon).nearest - 2.2 * moon.sphereOfInfluence;
