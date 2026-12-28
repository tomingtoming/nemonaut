// What a flight has shown about its craft, for the next one: what fell short or broke, in a few words, with one thing that
// would help. The result card offers it (flight-flow-ui.ts), and the line of the hall has it beside the craft once one is
// back there (first-build.ts). Each flight is told beside the one before it. Pure but for what it remembers of this visit.
import {spec, typeOnly, type PartType} from './catalog.js';
import type {Finding} from './craft-findings.js';
import type {FailureCause} from './failure-events.js';
import {SPACE_ALTITUDE} from './flight-milestones.js';
import type {NoGo} from './no-go.js';
import type {CauseKind} from './flight-record.js';
import {cureOf} from './flight-record.js';
import {height} from './flight-result.js';

export interface Flown {
  rocket: boolean;
  /** It set out from the pad, and left the ground. */
  flew: boolean;
  /** What broke, with the part of the design it was. */
  failure: {type: PartType; cause: FailureCause; speed: number; part: string | undefined} | null;
  /** What the record of the flight says ended it, and in words (flight-record.ts). */
  cause?: {kind: CauseKind; what: string; byHand?: boolean} | null;
  chuteUsed: boolean;
  maxAltitude: number;
  /** How heavy the craft set out (kg). */
  mass: number;
}
export interface Lesson {
  /** What it is about, as the hall's foresight has it (foresight.ts). */
  id: 'hard' | 'torn' | 'short' | 'margin' | 'yaw' | 'tumbles' | 'narrow' | Exclude<NoGo['id'], ''>;
  /** What happened: 「着地の秒速 9 m は、速すぎました」. */
  text: string;
  /** The button beside the result. */
  label: string;
  parts: readonly string[];
}
/** The flight before, of the same visit. */
type Former = Pick<Flown, 'maxAltitude' | 'mass'>;
/** A touchdown under a parachute that is faster than this (m/s) had another reason than too little of it. */
const UNDER_CHUTE = 25;
/** Falling faster than this (m/s) by the reckoning of the hall, a craft breaks something as it comes down. */
export const HARD = 8.8;
export function lessonOf(i: Flown, former: Former | null): Lesson | null {
  const {failure, cause} = i,
    cure = cause && cureOf(cause.kind, cause.byHand);
  // (What went wrong first: the parts that broke of it need no mending.)
  if (cause && cure && cure.id !== 'torn')
    return {id: cure.id, text: cause.what.replace(/。$/, ''), label: cure.label, parts: []};
  if (failure?.cause === 'impact' && i.chuteUsed && failure.speed < UNDER_CHUTE)
    return {
      id: 'hard',
      text: '着地の秒速 ' + Math.round(failure.speed) + ' m は、速すぎました',
      label: 'パラシュートを足す',
      parts: []
    };
  if (failure?.cause === 'structural' && failure.part && spec(typeOnly(failure.type)).wing)
    return {
      id: 'torn',
      text: '力がかかりすぎて、翼が折れました',
      label: '翼を丈夫にする',
      parts: [failure.part]
    };
  if (failure || cause || !i.rocket || !i.flew || i.maxAltitude < 1000 || i.maxAltitude >= SPACE_ALTITUDE)
    return null;
  const before = former && former.maxAltitude > i.maxAltitude ? former : null,
    heavier = before ? i.mass - before.mass : 0;
  return {
    id: 'short',
    text:
      '宇宙には届きませんでした（最高 ' +
      height(i.maxAltitude) +
      (before ? '、前の飛行は ' + height(before.maxAltitude) : '') +
      '）' +
      (heavier > 50 ? '。前より ' + (heavier / 1000).toFixed(1) + ' t 重い機体です' : ''),
    label: 'タンクを伸ばす',
    parts: []
  };
}
let former: Former | null = null,
  kept: {lesson: Lesson; of: ReadonlySet<string>} | null = null;
/** Remembers a flight that is over, and what it has taught about a design (`of`: the parts of it). */
export function learnFrom(flown: Flown, of: ReadonlySet<string>): Lesson | null {
  const lesson = lessonOf(flown, former);
  if (flown.flew) former = {maxAltitude: flown.maxAltitude, mass: flown.mass};
  kept = lesson && {lesson, of};
  return lesson;
}
/** What was seen before the flight was over: a nose that would not come up. */
export function teach(lesson: Lesson, of: ReadonlySet<string>): void {
  kept = {lesson, of};
}
/** What the last flight has taught about the craft that stands in the hall; null for another one. */
export const lessonFor = (parts: readonly {id: string}[]): Lesson | null =>
  kept && parts.some(p => kept?.of.has(p.id)) ? kept.lesson : null;
export const forgetLesson = (): void => {
  kept = null;
};
export const lessonFinding = ({id, text, parts}: Lesson): Finding => ({id, text, grave: 50, parts});
