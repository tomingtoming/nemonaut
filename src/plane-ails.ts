// What will go wrong with an aircraft on wheels, the most dangerous first, and the one set of small changes that settles
// most of it at once: curing one thing alone often brings the next. The limits are shared with the figures of the hall
// (craft-will.ts). Pure; first-build.ts lets the search run a step at a time.
import * as T from 'three';
import {neutralPoint} from './aero.js';
import {bodyDrag, createBodyAerodynamics} from './body-drag.js';
import {spec, typeOnly} from './catalog.js';
import type {FlightPart} from './core.js';
import {
  liftOffOf,
  stanceOf,
  weightOf,
  yawHoldOf,
  type LiftOff,
  type Stance,
  type Weight
} from './craft-figures.js';
import {partOf} from './first-craft.js';
import {gearZone, tailRoom} from './gear-zone.js';
import {partRotation} from './part-frame.js';
import {reshape} from './reshape.js';
import {seatWing} from './seat-wing.js';
import {limitWing} from './shape-fit.js';
import {editSymmetryPose} from './symmetry-geometry.js';

type Parts = readonly FlightPart[];
/**
 * Below STEADY (craft-figures.ts yawHoldOf) a slip of 5 degrees grows slowly instead of dying away; below ROUND the
 * craft goes round within seconds. Flown free with the samples (1.07 and more), with their fins cut down step by step
 * (0.99 to 0.87: the slip grows to some 15 degrees) and without fins (0.2 to 0.4: round in 2 to 4 s).
 */
export const STEADY = 1,
  ROUND = 0.8,
  /**
   * A craft falls onto a wing on the runway where it can lean less than NARROW on its wheels: at 11 degrees it did from
   * 60 m/s on, the samples (21 and more) never do. Below TIPS it sits down on its tail or its nose at rest.
   */
  NARROW = (16 * Math.PI) / 180,
  TIPS = (3 * Math.PI) / 180,
  /** With less room than this under the tail the nose does not come up far enough. */
  SCRAPES = (6 * Math.PI) / 180,
  /** A take-off (m/s) that is slower than this is no worry. */
  LATE = 110,
  /** The air takes hold so far (chords) ahead of the mass that the nose goes up by itself once it has left the ground. */
  UNRULY = -0.03;
export type AilId =
  'margin' | 'yaw' | 'tailheavy' | 'noseheavy' | 'nolift' | 'scrapes' | 'narrow' | 'late' | 'slow';
/**
 * How bad each is: what throws the craft about in the air comes first, then what lays it down on the runway, then what
 * only keeps it there.
 */
export const GRAVE: Readonly<Record<AilId, number>> = {
  margin: 79,
  yaw: 78,
  tailheavy: 75,
  noseheavy: 75,
  narrow: 74,
  nolift: 72,
  scrapes: 72,
  late: 46,
  slow: 46
};
/** Of a slip that only grows slowly. */
export const DRIFTS = 45;
export interface Ail {
  id: AilId;
  grave: number;
}
export interface RunwayFigures {
  stance: Stance | null;
  off: LiftOff | 'none' | null;
  margin: number | null;
  /** The angle (rad) the nose can come up by before the tail touches. */
  room: number;
}
/** What the figures say of a take-off. Of a nose that rises by itself no speed can be told: it leaves the ground, and turns over. */
export function takeOffAil({off, margin, room}: Omit<RunwayFigures, 'stance'>): AilId | null {
  if (margin !== null && margin < UNRULY) return 'margin';
  if (off === 'none') return room < SCRAPES ? 'scrapes' : 'nolift';
  return off && off.speed > LATE ? (off.limit === 'nose' ? 'late' : 'slow') : null;
}
export const stanceAil = (stance: Stance | null): AilId | null =>
  !stance
    ? null
    : Math.min(stance.back, stance.fore) < TIPS
      ? stance.back < TIPS
        ? 'tailheavy'
        : 'noseheavy'
      : stance.side < NARROW
        ? 'narrow'
        : null;
interface Figures extends RunwayFigures {
  weight: Weight;
  hold: number | null;
}
function figuresOf(parts: Parts): Figures {
  const weight = weightOf(parts),
    body = createBodyAerodynamics([...parts], true),
    air = (flow: T.Vector3, density: number, sound: number) =>
      bodyDrag(body, new T.Quaternion(), flow, density, sound, weight.com);
  try {
    return {
      weight,
      stance: stanceOf(parts, weight),
      off: liftOffOf(parts, weight, air),
      margin: neutralPoint(parts, weight.com, air)?.staticMargin ?? null,
      hold: yawHoldOf(parts, weight, air),
      room: tailRoom(parts)
    };
  } finally {
    body.dispose();
  }
}
function ailsIn({stance, off, margin, hold, room}: Figures): Ail[] {
  const ids = [
    takeOffAil({off, margin, room}),
    stanceAil(stance),
    hold !== null && hold < STEADY ? 'yaw' : null
  ] as const;
  return ids
    .flatMap(id => (id ? [{id, grave: id === 'yaw' && (hold ?? 1) >= ROUND ? DRIFTS : GRAVE[id]}] : []))
    .sort((a, b) => b.grave - a.grave);
}
export const ailsOf = (parts: Parts): Ail[] => ailsIn(figuresOf(parts));
export const isPlaneAil = (id: string): id is AilId => id in GRAVE;

const across = (p: FlightPart) => new T.Vector3(1, 0, 0).applyQuaternion(partRotation(p)),
  isWing = (p: FlightPart) => p.shape?.kind === 'wing',
  level = (p: FlightPart) => isWing(p) && Math.abs(across(p).y) < 0.6,
  area = (p: FlightPart) => spec(p).wing ?? 0;
/** The main wing: the largest of the level ones; null without any. */
export const mainWing = (parts: Parts): FlightPart | null =>
  parts
    .filter(level)
    .reduce<FlightPart | null>((most, p) => (!most || area(p) > area(most) ? p : most), null);
/** The surfaces behind that raise the nose: level ones that steer, but for the main wing itself. */
export function tailOf(parts: Parts): FlightPart[] {
  const main = mainWing(parts);
  return parts.filter(
    p =>
      level(p) &&
      p.shape?.kind === 'wing' &&
      (!!p.shape.moves || p.shape.cuts.some(c => c.role === 'elevator')) &&
      main &&
      p !== main &&
      !(p.symmetryGroup && p.symmetryGroup === main.symmetryGroup) &&
      p.p[2] < main.p[2]
  );
}
export const finsOf = (parts: Parts): FlightPart[] => parts.filter(p => isWing(p) && !level(p));
/** A tail stays smaller than the wing, whatever it would help: this share of its area, and of its span. */
const TAIL = {area: 0.45, span: 0.7},
  FIN = {area: 0.55, span: 0.9};
/** A wing and its counterpart so many times as large; null where that would be no likeness to the craft any more. */
export function scaledWing(parts: Parts, p: FlightPart, times: number): FlightPart[] | null {
  if (p.shape?.kind !== 'wing') return null;
  const main = mainWing(parts),
    share = p === main ? null : level(p) ? TAIL : FIN,
    {span, root, tip} = p.shape;
  if (
    share &&
    main?.shape?.kind === 'wing' &&
    times > 1 &&
    (area(p) * times ** 2 > share.area * area(main) || span * times > share.span * main.shape.span)
  )
    return null;
  try {
    return reshape(
      parts,
      p.id,
      limitWing({...p.shape, span: span * times, root: root * times, tip: tip * times})
    );
  } catch {
    return null;
  }
}
const extentOf = (p: FlightPart): [number, number] => [
  p.p[2] - spec(p).size[1] / 2,
  p.p[2] + spec(p).size[1] / 2
];
/** A pair moved along the craft, and hung from the body that is there now. */
function movedAlong(parts: Parts, p: FlightPart, to: number): FlightPart[] | null {
  const under = parts.find(q => q.id === p.parent);
  if (!under) return null;
  const on = parts.find(
    q =>
      !spec(q).wing &&
      !spec(q).wheel &&
      // (A tail or a fin may stand on the jet at the end; the wing and the wheels not.)
      (!spec(q).thrust || (!!spec(p).wing && p !== mainWing(parts))) &&
      Math.abs(q.p[0]) < 0.2 &&
      (q.shape?.kind === 'body' || !!spec(q).stackDiameters || !!spec(q).control) &&
      extentOf(q)[0] <= to &&
      extentOf(q)[1] >= to
  );
  if (!on) return null;
  try {
    // (On a body of another width it goes out or in with the skin.)
    const beside = spec(p).wing ? Math.sign(p.p[0]) * ((spec(on).size[0] - spec(under).size[0]) / 2) : 0,
      made = editSymmetryPose(
        [...parts],
        p.id,
        {position: [p.p[0] + (spec(under).wing ? 0 : beside), p.p[1], to], rotation: [...p.r]},
        true
      );
    return made.map(q =>
      q.id === p.id || (p.symmetryGroup && q.symmetryGroup === p.symmetryGroup) ? {...q, parent: on.id} : q
    );
  } catch {
    return null;
  }
}
/** The main wheels to where the strip of the hall is best (gear-zone.ts), the front one left where it is. */
function gearSeated(parts: Parts): FlightPart[] | null {
  const {com} = weightOf(parts),
    pair = parts.find(p => spec(p).wheel && Math.abs(p.p[0]) > 0.05 && !/^gearNose/.test(p.type));
  if (!pair || spec(parts.find(q => q.id === pair.parent) ?? pair).wing || pair.p[2] > com.z + 1.5)
    return null;
  const zone = gearZone(
    typeOnly(pair.type),
    parts.filter(p => p !== pair && !(pair.symmetryGroup && p.symmetryGroup === pair.symmetryGroup))
  );
  return zone && Math.abs(zone.best - pair.p[2]) > 0.05 ? movedAlong(parts, pair, zone.best) : null;
}

/** What may be changed, each by a few steps. */
interface Mix {
  back: number;
  wing: number;
  tail: number;
  /** The fin farther back (m). */
  aft: number;
  fin: number;
}
const STEPS: Readonly<Record<keyof Mix, readonly number[]>> = {
    back: [0, 0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3],
    // (Where there is none yet, 1 puts it on and 0 does not.)
    tail: [1, 1.1, 1.2, 1.35, 1.5],
    aft: [0, 0.25, 0.5, 0.75, 1],
    fin: [1, 1.1, 1.2, 1.35, 1.5],
    wing: [1, 1.1, 1.2, 1.3]
  },
  ORDER = ['back', 'tail', 'aft', 'fin', 'wing'] as const;
export type Change =
  'back' | 'tail' | 'tailBack' | 'finBack' | 'newTail' | 'fin' | 'newFin' | 'wing' | 'gear';
interface Tried {
  parts: FlightPart[];
  changes: Change[];
}
function mixed(parts: Parts, mix: Mix): Tried | null {
  let made: FlightPart[] | null = [...parts];
  const changes: Change[] = [],
    grow = (p: FlightPart | null | undefined, times: number, what: Change) => {
      if (!made || !p || times === 1) return;
      made = scaledWing(made, p, times);
      changes.push(what);
    };
  if (mix.back) {
    const main = mainWing(made);
    made = main && movedAlong(made, main, main.p[2] - mix.back);
    changes.push('back');
  }
  if (made) grow(mainWing(made), mix.wing, 'wing');
  // What the wing has come over goes on behind it.
  if (made && mix.back) {
    const main = mainWing(made),
      [tail] = tailOf(made);
    if (!main) return null;
    if (!tail && tailOf(parts).length) return null;
    if (tail && extentOf(main)[0] < extentOf(tail)[1]) {
      const group = tailOf(made).map(p => p.id),
        bare: Parts = made.filter(p => !group.includes(p.id) && !group.includes(p.parent ?? '')),
        spot = partOf('plane', 'tail', bare)?.at;
      made = spot && spot.z < tail.p[2] ? movedAlong(made, tail, spot.z) : null;
      if (!made) return null;
      changes.push('tailBack');
    }
  }
  if (made && mix.tail && !tailOf(made).length) {
    made = seatWing(made, 'tail');
    changes.push('newTail');
  }
  if (made) grow(tailOf(made)[0], mix.tail || 1, 'tail');
  if (made && mix.fin && !finsOf(made).length) {
    made = seatWing(made, 'fin');
    changes.push('newFin');
  }
  if (made && mix.aft) {
    const [fin] = finsOf(made),
      end = Math.min(...made.filter(p => !spec(p).wing && !spec(p).wheel).map(p => extentOf(p)[0]));
    made = fin && fin.p[2] - mix.aft > end + 0.2 ? movedAlong(made, fin, fin.p[2] - mix.aft) : null;
    changes.push('finBack');
  }
  if (made) grow(finsOf(made)[0], mix.fin || 1, 'fin');
  return made && {parts: made, changes};
}
/** How far a craft is from flying quietly: 0 does. */
function trouble({stance, off, margin, hold, room}: Figures): number {
  const short = (v: number, least: number, weight: number) =>
      v < least ? weight * (1 + (least - v) / Math.abs(least || 1)) : 0,
    lean = stance ? Math.min(stance.back, stance.fore) : 0;
  return (
    (margin === null ? 0 : margin < UNRULY ? 60 - 60 * margin : margin < 0.03 ? 6 : margin > 0.6 ? 3 : 0) +
    short(hold ?? 2, STEADY, 25) +
    short(lean, TIPS, 20) +
    short(stance?.side ?? 1, NARROW, 15) +
    (off === 'none' ? (room < SCRAPES ? 45 : 40) : off ? Math.max(0, off.speed - 0.93 * LATE) * 0.5 : 40)
  );
}
/** What a change costs beside what it helps: the craft is to stay the player's. */
const cost = (mix: Mix, changes: readonly Change[]): number =>
  3 * mix.back +
  2 * mix.aft +
  25 * Math.log(mix.wing) +
  14 * Math.log(mix.tail || 1) +
  14 * Math.log(mix.fin || 1) +
  (changes.includes('newTail') ? 4 : 0) +
  (changes.includes('newFin') ? 4 : 0);
export interface Settled {
  parts: FlightPart[];
  changes: readonly Change[];
  /** What is left even so. */
  left: readonly Ail[];
}
/** Looks for the changes that settle most, one trial between two yields; null: nothing here helps. */
export function* settle(parts: Parts): Generator<void, Settled | null> {
  const none: Mix = {
      back: 0,
      wing: 1,
      aft: 0,
      tail: tailOf(parts).length ? 1 : 0,
      fin: finsOf(parts).length ? 1 : 0
    },
    tried = new Map<string, {worth: number; made: Tried | null; figures: Figures | null}>(),
    attempt = (mix: Mix) => {
      const key = Object.values(mix).join();
      let found = tried.get(key);
      if (!found) {
        let made = mixed(parts, mix),
          figures = made && figuresOf(made.parts);
        // The wheels follow the mass.
        const seated = made && figures && stanceAil(figures.stance) && gearSeated(made.parts);
        if (made && seated) {
          made = {parts: seated, changes: [...made.changes, 'gear']};
          figures = figuresOf(seated);
        }
        found = {
          worth: made && figures ? trouble(figures) + cost(mix, made.changes) : Infinity,
          made,
          figures
        };
        tried.set(key, found);
      }
      return found;
    };
  const before = trouble(figuresOf(parts));
  yield;
  let best = none,
    worth = attempt(best).worth;
  yield;
  for (let round = 0; round < 3; round++) {
    const was = best;
    for (const which of ORDER)
      for (const step of STEPS[which]) {
        const mix = {...best, [which]: step};
        const now = attempt(mix).worth;
        if (now < worth - 0.01) [best, worth] = [mix, now];
        yield;
      }
    if (was === best) break;
  }
  const {made, figures} = attempt(best);
  return made?.changes.length && figures && trouble(figures) < 0.8 * before
    ? {parts: made.parts, changes: made.changes, left: ailsIn(figures)}
    : null;
}
