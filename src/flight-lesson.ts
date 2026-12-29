// What a flight has shown about its craft, for the next one: what it did or what broke, in a few words. The line of the
// hall has it beside the craft once one is back there (first-build.ts), with a wish and what would serve it. Each flight is told beside the one before it. Pure but for what it remembers of this visit.
import {spec, typeOnly, type PartType} from './catalog.js';
import type {Finding} from './craft-findings.js';
import type {FailureCause} from './failure-events.js';
import {SPACE_ALTITUDE} from './flight-milestones.js';
import type {NoGo} from './no-go.js';
import type {CauseKind} from './flight-record.js';
import {cureOf} from './flight-record.js';
import {height, reach} from './flight-result.js';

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
  /** A rocket shot over the ground that hit so far off (m), and how far the one before; left out for every other flight. */
  thrown?: {distance: number; before?: number};
  /** How heavy the craft set out (kg). */
  mass: number;
}
export interface Lesson {
  /** What it is about, as the hall's foresight has it (foresight.ts). */
  id:
    | 'hard'
    | 'torn'
    | 'short'
    | 'far'
    | 'margin'
    | 'yaw'
    | 'tumbles'
    | 'narrow'
    | 'gone'
    | Exclude<NoGo['id'], ''>;
  /** What happened: 「秒速 9 m で着地しました」. */
  text: string;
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
  if (cause && cure && cure !== 'torn') return {id: cure, text: cause.what.replace(/。$/, ''), parts: []};
  if (failure?.cause === 'impact' && i.chuteUsed && failure.speed < UNDER_CHUTE)
    return {id: 'hard', text: landedAt(failure.speed), parts: []};
  if (failure?.cause === 'structural' && failure.part && spec(typeOnly(failure.type)).wing)
    return {
      id: 'torn',
      text: '空中で、翼が折れました',
      parts: [failure.part]
    };
  if (i.thrown && !cause && !i.chuteUsed) return {id: 'far', text: thrownTo(i.thrown), parts: []};
  if (failure || cause || !i.rocket || !i.flew || i.maxAltitude < 1000 || i.maxAltitude >= SPACE_ALTITUDE)
    return null;
  return {id: 'short', text: climbedTo(i, former), parts: []};
}
const thrownTo = ({distance, before}: NonNullable<Flown['thrown']>): string =>
  reach(distance) + ' 先に当たりました' + (before ? '（その前は ' + reach(before) + '）' : '');
const landedAt = (speed: number): string => '秒速 ' + Math.round(speed) + ' m で着地しました';
/** How high it came, beside the flight before it. */
function climbedTo(i: Flown, former: Former | null): string {
  const heavier = former ? i.mass - former.mass : 0;
  return (
    '高度 ' +
    height(i.maxAltitude) +
    ' まで上がりました' +
    (former ? '（その前は ' + height(former.maxAltitude) + '）' : '') +
    (former && former.maxAltitude > i.maxAltitude && heavier > 50
      ? '。前より ' + (heavier / 1000).toFixed(1) + ' t 重い機体です'
      : '')
  );
}
/** What the flight says to a wish the player has picked from its card (wishes.ts), where that is not its own lesson. */
export function lessonFrom(i: Flown, id: Lesson['id'], parts: readonly string[] = []): Lesson {
  return {
    id,
    text:
      id === 'far' && i.thrown
        ? thrownTo(i.thrown)
        : id === 'hard' && i.failure
          ? i.failure.cause === 'impact'
            ? '秒速 ' + Math.round(i.failure.speed) + ' m で当たりました'
            : climbedTo(i, null)
          : id === 'short' || !i.cause
            ? climbedTo(i, null)
            : i.cause.what.replace(/。$/, ''),
    parts
  };
}
let former: Former | null = null,
  kept: {lesson: Lesson; of: ReadonlySet<string>; pressed?: boolean} | null = null;
/** Remembers a flight that is over, and what it has taught about a design (`of`: the parts of it). */
export function learnFrom(flown: Flown, of: ReadonlySet<string>): Lesson | null {
  const lesson = lessonOf(flown, former);
  if (flown.flew) former = {maxAltitude: flown.maxAltitude, mass: flown.mass};
  kept = lesson && {lesson, of};
  return lesson;
}
/** What was seen before the flight was over: a nose that would not come up. */
export function teach(
  lesson: Lesson,
  of: ReadonlySet<string>,
  /** Its button on the card was pressed: the hall does it at once. */
  pressed = false
): void {
  kept = {lesson, of, pressed};
}
/** Whether that is still to be done; `take`: it is being done now. */
export function wasPressed(take = false): boolean {
  const now = !!kept?.pressed;
  if (kept && take) kept.pressed = false;
  return now;
}
/** What the last flight has taught about the craft that stands in the hall; null for another one. */
export const lessonFor = (parts: readonly {id: string}[]): Lesson | null =>
  kept && parts.some(p => kept?.of.has(p.id)) ? kept.lesson : null;
export const forgetLesson = (): void => {
  kept = null;
};
export const lessonFinding = ({id, text, parts}: Lesson): Finding => ({id, text, grave: 50, parts});
