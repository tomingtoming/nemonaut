// What is heard, and how loud: the steady sounds of a moment, and those of an event, by what carries them (air, water or
// the craft's own hull), how thick the air is and how far off it happens. Pure: numbers in, a list of sounds out;
// sound-ear.ts reads the numbers off the flight, sound-desk.ts plays the list.
import type {EngineKind, SoundName} from './sound-files.js';

/** A steady sound as it should be now. */
export interface Steady {
  name: SoundName;
  /** 1: as loud as an engine of middle size at full thrust. */
  level: number;
  rate: number;
  /** Highest pitch let through (Hz). */
  cut: number;
  /** How much it swells and sinks by itself, 0 to 1. */
  sway?: number;
  /** A tone that stands out of it (Hz): the whine of a turbine. */
  tone?: number;
  /** Seconds in which its pitch follows; 0.2 where not given. */
  glide?: number;
  /** Seconds in which it comes, and goes. */
  rise: number;
  fall: number;
}
/** A sound of an event. */
export interface Hit {
  name: SoundName;
  level: number;
  rate?: number;
  cut?: number;
  delay?: number;
  /** It is cut short after so many seconds. */
  length?: number;
  /** From here on (s) it dies away into the steady sound it leads to. */
  fade?: number;
  /** No two of them alike: a little higher or lower, louder or softer. */
  vary?: boolean;
}
export interface EngineHeard {
  kind: EngineKind;
  /** Delivered, and what it could give (N). */
  thrust: number;
  rated: number;
  /** Of the flown craft: its hull carries it. */
  own: boolean;
  /** Metres from the flown craft. */
  distance: number;
}
export interface Hearing {
  /** Density of the air round the craft (kg/m³). */
  density: number;
  /** Speed through the air (m/s). */
  speed: number;
  engines: readonly EngineHeard[];
  /** Sum of the levels of the small jets. */
  jets: number;
  /** 0 to 1, as fast as wheels go. */
  rolling: number;
  /** Not on a runway or the pad. */
  soft: boolean;
  entry: number;
  /** How far the parachutes are open that it hangs from. */
  chute: number;
  /** Speed over the water (m/s) of a craft that floats; null: it does not. */
  sailing: number | null;
  under: boolean;
  /** On the pad before the start. */
  pad: boolean;
  /** The share of its power that a generator aboard gives (grain-power.ts). */
  generator?: number;
  /** From the eye to the craft (m). */
  eye: number;
  /** Times faster than the world. */
  warp: number;
}
/** Never more steady sounds than this at once. */
export const MOST = 6;
/** Faster than this nothing steady is heard: a roar of an hour in a second is none. */
export const SOUND_WARP = 4;
const clamp = (v: number, lo = 0, hi = 1): number => Math.max(lo, Math.min(hi, v)),
  OPEN = 20000;
/** What of a sound the air carries, 1 at the ground and nothing in space: at 10 km half, at 30 a tenth. */
export function airShare(density: number): number {
  const share = Math.sqrt(clamp(density / 1.2));
  return share < 0.004 ? 0 : share;
}
/** What of it the hull carries: the more the less air there is, so that one glides into the other. */
export const hullShare = (density: number): number => Math.sqrt(1 - airShare(density) ** 2);
/** The eye far from the craft hears it less, never not at all. */
const near = (eye: number): number => Math.max(0.35, 1 / (1 + Math.max(0, eye - 40) / 260));
/** How loud thrust (N) is: 1 at 300 kN. */
export const thrustLevel = (thrust: number): number => clamp((thrust / 300e3) ** 0.35, 0, 1.4);

const OF: Record<
  Exclude<EngineKind, 'light'>,
  {name: SoundName; gain: number; rise: number; fall: number}
> = {
  liquid: {name: 'engine-liquid', gain: 0.48, rise: 0.05, fall: 0.1},
  solid: {name: 'engine-solid', gain: 0.52, rise: 0.05, fall: 0.35},
  jet: {name: 'jet', gain: 0.5, rise: 0.9, fall: 0.7},
  propeller: {name: 'propeller', gain: 1, rise: 0.25, fall: 0.35},
  // (The blades alone, without the beat of an engine: softer and higher.)
  electric: {name: 'propeller', gain: 0.55, rise: 0.4, fall: 0.6}
};
const KINDS = ['liquid', 'solid', 'jet', 'propeller', 'electric'] as const;

/** The steady sounds of a flight, the loudest first. */
export function steadyMix(h: Hearing): Steady[] {
  if (h.warp > SOUND_WARP) return [];
  const air = h.under ? 0.35 : airShare(h.density),
    hull = h.under ? 0.8 : hullShare(h.density),
    eye = near(h.eye),
    found: Steady[] = [];
  let inHull = 0;
  for (const kind of KINDS) {
    const mine = h.engines.filter(e => e.kind === kind && e.thrust > 1),
      of = OF[kind];
    let outside = 0,
      rated = 0,
      delivered = 0;
    // Engines of one kind together are one sound; those of a stage let go come over the air alone, from where they are.
    for (const own of [true, false])
      for (const e of own
        ? [{thrust: mine.filter(e => e.own).reduce((n, e) => n + e.thrust, 0), distance: 0}]
        : mine.filter(e => !e.own))
        outside = Math.hypot(outside, thrustLevel(e.thrust) / (1 + e.distance / 70));
    for (const e of mine) {
      rated = Math.max(rated, e.rated);
      delivered = Math.max(delivered, e.thrust / Math.max(1, e.rated));
    }
    // (One sound for both kinds of propeller.)
    if (!mine.length || found.some(s => s.name === of.name)) continue;
    const own = thrustLevel(mine.filter(e => e.own).reduce((n, e) => n + e.thrust, 0)),
      // Great engines are deeper than small ones, and one that is throttled down a little deeper again.
      rate =
        clamp((250e3 / Math.max(1e3, rated)) ** 0.07, 0.82, 1.25) *
        (kind === 'electric' ? 0.85 + 0.45 * clamp(delivered) : 0.93 + 0.07 * clamp(delivered));
    inHull = Math.hypot(inHull, own);
    found.push({
      name: of.name,
      level: of.gain * outside * air * eye,
      rate,
      cut: h.under ? 420 : clamp(16000 * air * eye * (0.45 + 0.55 * clamp(delivered)), 300, OPEN),
      sway: kind === 'propeller' ? 0.08 : 0.16,
      ...(kind === 'jet' && {tone: 700 + 1500 * clamp(delivered) * rate, glide: 0.9}),
      rise: of.rise,
      fall: of.fall
    });
  }
  // The crackle of a great rocket: some of the rougher sound under the smooth one.
  const great = found.find(s => s.name === 'engine-liquid');
  if (great && great.level > 0.28 && !found.some(s => s.name === 'engine-solid'))
    found.push({...great, name: 'engine-solid', level: 0.8 * (great.level - 0.28), sway: 0.35});
  if (inHull)
    found.push({
      name: 'engine-hull',
      level: 0.55 * inHull * hull,
      rate: 0.94 + 0.06 * clamp(inHull),
      cut: 1600,
      sway: 0.12,
      rise: 0.1,
      fall: 0.22
    });
  // A drive that pushes with light burns nothing: its wheels hum in the hull, low and even. What roars is the air in its way.
  const beams = h.engines.filter(e => e.kind === 'light' && e.thrust > 1);
  if (beams.length) {
    const own = thrustLevel(beams.filter(e => e.own).reduce((n, e) => n + e.thrust, 0)),
      outside = beams.reduce((n, e) => Math.hypot(n, thrustLevel(e.thrust) / (1 + e.distance / 70)), 0);
    if (own && !inHull)
      found.push({
        name: 'engine-hull',
        level: 0.3 * own,
        rate: 0.56,
        cut: 320,
        sway: 0.02,
        rise: 0.8,
        fall: 1.1
      });
    if (air && !found.some(s => s.name === 'engine-solid'))
      found.push({
        name: 'engine-solid',
        level: 0.62 * outside * air * eye,
        rate: 1.18,
        cut: OPEN,
        sway: 0.5,
        rise: 0.02,
        fall: 0.12
      });
  }
  // A generator hums in the hull, higher than those wheels and higher still the more it gives; any engine drowns it.
  if (h.generator && h.generator > 0.01 && !inHull && !beams.length)
    found.push({
      name: 'engine-hull',
      level: 0.05 + 0.13 * Math.sqrt(h.generator),
      rate: 0.8 + 0.5 * h.generator,
      cut: 260 + 500 * h.generator,
      sway: 0.01,
      rise: 0.6,
      fall: 1.2
    });
  const pressure = 0.5 * h.density * h.speed ** 2;
  if (!h.under && (pressure > 40 || h.chute > 0)) {
    // Under a parachute the cloth and the lines rush in what wind there is.
    const wind = 0.95 * clamp(pressure / 30000) ** 0.55,
      cloth =
        h.chute > 0 ? (0.17 + 0.17 * (1 - clamp(h.chute))) * clamp(h.speed / 5) * Math.min(1, air * 1.4) : 0;
    found.push({
      name: 'wind',
      level: Math.hypot(wind, cloth) * (0.5 + 0.5 * eye),
      rate: cloth > wind ? 0.72 : 0.85 + 0.3 * clamp(h.speed / 700),
      cut: cloth > wind ? 1100 : 500 + 7000 * clamp(h.speed / 350),
      sway: cloth > wind ? 0.5 : 0.35,
      rise: 0.3,
      fall: 0.4
    });
  }
  found.push(
    // (The hull carries it: the air up there is thin.)
    {name: 'entry', level: 1.55 * clamp(h.entry) ** 0.8, rate: 1, cut: 9000, sway: 0.3, rise: 0.3, fall: 0.5},
    {
      name: 'wheels',
      level: (h.soft ? 0.56 : 0.72) * clamp(h.rolling) ** 0.8 * Math.max(air, 0.45),
      rate: (h.soft ? 0.72 : 0.85) + 0.3 * clamp(h.rolling),
      sway: 0.4,
      cut: air < 0.2 ? 450 : h.soft ? 1100 : 2500 + 7000 * clamp(h.rolling),
      rise: 0.08,
      fall: 0.12
    },
    {
      name: 'rcs',
      level: 0.34 * clamp(h.jets / 4) ** 0.4 * Math.max(air * eye, 0.6),
      rate: 1,
      cut: 900 + 9000 * air,
      rise: 0.015,
      fall: 0.03
    },
    {
      name: 'ship',
      level: h.sailing === null || h.under ? 0 : 0.1 + 0.65 * clamp(h.sailing / 14) ** 0.8,
      rate: 0.9 + 0.2 * clamp((h.sailing ?? 0) / 20),
      cut: 2500 + 9000 * clamp((h.sailing ?? 0) / 12),
      rise: 0.5,
      fall: 0.5
    },
    {name: 'underwater', level: h.under ? 0.5 : 0, rate: 1, cut: OPEN, rise: 0.4, fall: 0.3},
    {name: 'pad', level: h.pad ? 0.2 : 0, rate: 1, cut: OPEN, rise: 0.8, fall: 0.8}
  );
  return found
    .filter(s => s.level > 0.004)
    .sort((a, b) => b.level - a.level)
    .slice(0, MOST);
}
/** The hall while one builds: quiet enough to be forgotten. */
export const HALL_MIX: readonly Steady[] = [
  {name: 'hall', level: 0.13, rate: 1, cut: OPEN, rise: 1.2, fall: 0.8}
];

/** How an event of the flown craft comes through: over the air in full; without it a dull knock in the hull. */
export function carried(density: number): {level: number; cut: number} {
  const air = airShare(density);
  return {level: 0.42 + 0.58 * air, cut: 520 + (OPEN - 520) * air ** 0.8};
}
/** `own`: of the craft one sits in. What another does is heard over the air or not at all. */
function reaches(density: number, own: boolean, distance: number): {level: number; cut: number} {
  const through = carried(density),
    air = airShare(density),
    off = 1 / (1 + distance / 80);
  return {
    level: (own ? through.level : air) * off,
    cut: Math.max(240, through.cut * (own ? 1 : 0.3 + 0.7 * off))
  };
}
/** Whichever take it is the turn of. */
export function separationHits(turn: number, density: number): Hit[] {
  const air = airShare(density);
  return [
    ...(air > 0.03
      ? [{name: turn % 2 ? ('separation-b' as const) : ('separation-a' as const), level: 0.8 * air}]
      : []),
    ...(air < 0.75 ? [{name: 'separation-vacuum' as const, level: (1 - air) ** 0.6}] : [])
  ];
}
export const ignitionHits = (kind: EngineKind, thrust: number, density: number): Hit[] =>
  kind === 'liquid' || kind === 'solid'
    ? [
        {
          name: 'ignition',
          level: 0.4 * thrustLevel(thrust) * carried(density).level,
          cut: carried(density).cut,
          rate: clamp((250e3 / Math.max(1e3, thrust)) ** 0.06, 0.85, 1.25),
          fade: 0.7
        }
      ]
    : [];
export const shutdownHits = (kind: EngineKind, thrust: number, density: number): Hit[] =>
  kind === 'liquid'
    ? [
        {
          name: 'shutdown',
          level: 0.24 * thrustLevel(thrust) * carried(density).level,
          cut: Math.min(6000, carried(density).cut),
          fade: 0.18
        }
      ]
    : [];
/** Metal on the ground at a speed (m/s). */
export function crashHits(speed: number, density: number, own: boolean, distance: number): Hit[] {
  const {level, cut} = reaches(density, own, distance),
    hard = clamp(speed / 60) ** 0.5;
  if (level < 0.02) return [];
  return [
    {
      name: speed > 25 ? 'crash-a' : 'crash-b',
      level: (0.3 + 0.7 * hard) * level,
      rate: 1.12 - 0.22 * hard,
      cut
    }
  ];
}
/** The blast of grains that went off, as it comes by: a blow, and the long roll after it. */
export function blastHits(level: number, density: number): Hit[] {
  const air = airShare(density);
  if (level < 0.03 || air < 0.03) return [];
  return [
    {name: 'burst-large', level: level * air, rate: 0.62, cut: 400 + 9000 * level ** 2},
    {name: 'burst-large', level: 0.8 * level ** 0.7 * air, rate: 0.34, cut: 500, delay: 0.12},
    ...(level > 0.25
      ? [{name: 'burst-large' as const, level: 0.45 * level * air, rate: 0.27, cut: 260, delay: 1.1}]
      : [])
  ];
}
/** Something gives way in flight: a snap of metal with a groan under it. */
export function tearHits(density: number, own: boolean, distance: number): Hit[] {
  const {level, cut} = reaches(density, own, distance);
  if (level < 0.02) return [];
  return [
    {name: 'crash-b', level: 0.4 * level, rate: 1.35, cut, length: 0.7},
    {name: 'tear-b', level: 0.55 * level, rate: 0.8, cut}
  ];
}
/** The craft comes down on its wheels or its feet, this fast downwards (m/s). */
export function touchdownHits(vertical: number, wheels: boolean, along: number, density: number): Hit[] {
  const through = carried(density),
    // (Its legs stand on the ground: the hull carries this better than what happens in the air.)
    level = Math.max(0.7, through.level),
    cut = Math.max(900, through.cut),
    hard = clamp(Math.abs(vertical) / 7) ** 0.6;
  if (Math.abs(vertical) < 0.12) return [];
  return wheels && along > 12
    ? [
        {name: 'tyre-touch', level: (0.4 + 0.5 * hard) * level * clamp(along / 60, 0.3, 1), cut},
        {name: 'touchdown', level: 0.5 * hard * level, rate: 1.15, cut: Math.min(cut, 1800)}
      ]
    : [
        {name: 'touchdown', level: (0.4 + 0.5 * hard) * level, rate: 1.1 - 0.15 * hard, cut},
        // What is on the ground gives way under it.
        ...(hard > 0.5
          ? [
              {
                name: 'crash-b' as const,
                level: 0.13 * hard * level,
                rate: 1.25,
                cut: Math.min(cut, 3500),
                length: 0.5
              }
            ]
          : [])
      ];
}
export const splashHits = (speed: number): Hit[] =>
  speed < 1.5
    ? []
    : [{name: 'splash', level: 0.25 + 0.7 * clamp(speed / 25) ** 0.6, rate: 1.1 - 0.2 * clamp(speed / 40)}];
/** The canopy streams out, and then fills. */
export const chuteHits = (full: boolean, density: number): Hit[] => {
  const {level, cut} = carried(density);
  return [{name: 'chute-open', level: (full ? 0.75 : 0.4) * level, rate: full ? 0.92 : 1.15, cut}];
};
/** The lock lets go, and the motor runs. */
export const gearHits = (density: number): Hit[] => {
  const {level, cut} = carried(density);
  return [
    {name: 'switch', level: 0.4 * level, rate: 0.6, cut},
    {name: 'gear', level: 0.85 * level, cut, delay: 0.05}
  ];
};
/** The same motor, slower and softer. */
export const wingHits = (density: number): Hit[] => [
  {name: 'gear', level: 0.35 * carried(density).level, cut: Math.min(3000, carried(density).cut), rate: 0.62}
];
export const dockHits = (): Hit[] => [{name: 'dock', level: 0.7}];

export interface BlastSound {
  level: number;
  /** Seconds until it is heard. */
  delay: number;
  /** Highest pitch let through (Hz), and how long it rolls (s). */
  bright: number;
  seconds: number;
}
/**
 * How the burst of `fuel` kg sounds `distance` metres off in air of this density (kg/m³): larger is deeper and longer;
 * it comes late and duller from far. Without air only what the craft's own frame carries is left, a dull knock.
 */
export function blastSound(fuel: number, distance: number, density: number): BlastSound {
  const air = Math.min(1, Math.max(0, density) / 1.2) ** 0.3,
    size = Math.min(1, Math.cbrt(Math.max(0, fuel)) / 25),
    near = 1 / (1 + distance / (60 + 160 * size));
  return {
    level: (0.35 + 0.65 * size) * near * (0.3 + 0.7 * air),
    delay: air > 0.1 ? Math.min(2.5, distance / 340) : 0,
    bright: (240 + 3600 * air * near) * (1 - 0.45 * size),
    seconds: (1 + 2.6 * size) * (0.45 + 0.55 * air)
  };
}
/** From this much fuel (kg) on a burst is a great one. */
const GREAT = 700;
/** The same with the recorded bursts, which have their own depth and length; `own`: the hull carries it. */
export function burstHits(fuel: number, distance: number, density: number, own: boolean): Hit[] {
  const {level, delay} = blastSound(fuel, distance, density),
    air = airShare(density),
    off = 1 / (1 + distance / 160),
    hits: Hit[] = [];
  if (air > 0.03)
    hits.push({
      name: fuel > GREAT ? 'burst-large' : 'burst-small',
      level: 1.15 * level * Math.min(1, air * 1.5),
      delay,
      rate: fuel > GREAT ? 1.08 - 0.2 * clamp(Math.cbrt(fuel) / 30) : 1.1,
      cut: Math.max(300, OPEN * off ** 2 * Math.max(0.1, air))
    });
  if (own && air < 0.6)
    hits.push({name: 'burst-vacuum', level: (0.5 + 0.5 * level) * (1 - air) * off, delay: 0});
  return hits;
}

export type HallAct = 'pick' | 'place' | 'remove';
/** `mass`: what is set down or taken off (kg). */
export function hallHits(act: HallAct, mass = 0): Hit[] {
  if (act === 'pick') return [{name: 'pick', level: 0.22, vary: true}];
  if (act === 'remove') return [{name: 'remove', level: 0.36, vary: true, rate: mass > 1000 ? 0.88 : 1}];
  return [
    mass < 60
      ? {name: 'place-a', level: 0.32, vary: true}
      : mass < 900
        ? {name: 'place-b', level: 0.25, rate: 1.08 - 0.16 * clamp(mass / 900), vary: true}
        : {name: 'place-c', level: 0.48, rate: mass > 8000 ? 0.86 : 1, vary: true}
  ];
}
