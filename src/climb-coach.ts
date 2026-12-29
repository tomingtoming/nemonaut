// The coach of a climb flown by hand: where the nose belongs now, where it is, and what to do about the
// difference, from the pad to the orbit. The way up of a body is a parameter (`ClimbProgramme`); the
// attitude is judged on the whole sphere, so what is praised is near the target in every direction. Pure.
import type {GuidePrompt} from './flight-guide.js';
import {formatDuration} from './orbit-plan.js';

/** The way up from one body, as its automatic ascent flies it. */
export interface ClimbProgramme {
  /** The nose is laid over from this height (m); below it the climb goes straight up. */
  turnFrom: number;
  /** Degrees from straight up at a height (m). */
  lean(altitude: number): number;
  /** Compass course (degrees) of the climb. */
  course: number;
  /** An orbit whose lowest point is above this (m) lasts: the top of the air, or the hills. */
  floor: number;
  /** The engine is cut when the highest point reaches `cut` (m), and lit again before the top if it sank below `keep`. */
  cut: number;
  keep: number;
  /** Below this height (m) the air turns a coasting craft: the nose stays along the flight. */
  thin: number;
  /** The nose is asked for from this many seconds before the burn at the top: on a long wait it would only drift. */
  ready: number;
}
/**
 * How far from straight up (degrees) a climb to orbit leans at this height: the programme the automatic
 * ascent flies at home (ascent-prototype.ts), 60° at 35 km.
 */
export function turnTilt(altitude: number): number {
  return 60 * Math.min(1, Math.max(0, (altitude - 800) / 34200));
}
export const HOME_CLIMB: ClimbProgramme = {
  turnFrom: 2000,
  lean: turnTilt,
  course: 90,
  floor: 70000,
  cut: 85000,
  keep: 75000,
  thin: 50000,
  ready: Infinity
};
/** The Moon, without air: laid over at once. Its lean and its cut-off are worked out as it climbs (`guided`). */
export const MOON_CLIMB: ClimbProgramme = {
  turnFrom: 25,
  lean: () => 0,
  course: 90,
  floor: 5000,
  cut: Infinity,
  keep: Infinity,
  thin: 0,
  ready: 120
};
/** The way of a shot: straight up until it can be laid over, then held at the one lean that was judged best (shot-judge.ts). */
export const shotClimb = (lean: number, course = 90, from = 200): ClimbProgramme => ({
  turnFrom: from,
  lean: altitude => (altitude < from ? 0 : lean),
  course,
  floor: Infinity,
  cut: Infinity,
  keep: Infinity,
  thin: 0,
  ready: 0
});
/** What a guidance that works its way out in flight wants now (moon-climb-guide.ts), in the coach's words. */
export interface Guided extends ClimbAim {
  /** Δv (m/s) left in the burn that runs or is waited for, and the seconds it still takes. */
  left: number;
  time: number;
  done: boolean;
}
/**
 * up: straight up. turn: laid over by the height. cut: the highest point is where it should be, the engine
 * still burns. coast: engine off on the way to the top. light: the burn at the top is due. insert: it runs.
 */
export type ClimbPhase = 'up' | 'turn' | 'cut' | 'coast' | 'light' | 'insert';
export interface ClimbState {
  altitude: number;
  vertical: number;
  apoapsis: number;
  periapsis: number;
  thrusting: boolean;
  /** Seconds to the highest point, seconds of full thrust the circle takes there; left out: not known. */
  topIn?: number;
  insertion?: number;
  /** The burn at the top has begun and runs: it goes on, wherever the highest point moves meanwhile. */
  inserting?: boolean;
  /** The lit stage is empty and an engine waits above it; the throttle is closed. */
  dry?: boolean;
  throttled?: boolean;
  /** Compass course (degrees) the craft moves on now, without the turning ground. */
  course?: number | null;
  /** The air would turn this craft over when it leans (aero-stability.ts): the height (m) up to which it goes straight up. */
  uprightTo?: number;
  /** False: the design cannot reach orbit. It climbs straight up. */
  reachesOrbit?: boolean;
  programme?: ClimbProgramme;
  guided?: Guided | null;
}
export interface ClimbAim {
  phase: ClimbPhase;
  /** Where the nose belongs: degrees from straight up, and the compass course it leans to. */
  tilt: number;
  course: number;
  /** Seconds until the burn at the top is due (0: now); Infinity when that is not known. */
  ignitionIn: number;
}
/** Seconds of a burn left at which its cut is due: a finger's delay. */
export const CUT = 0.4;
/** Seconds before an ignition from which its key is named. */
export const IGNITION_NOW = 3;
/** Seconds before the burn at the top at which an empty stage is dropped for the next. */
const NEXT_STAGE = 45;
/** With this little time (s) to the burn at the top a running engine goes on. */
const RUN_ON = 15;
/**
 * A stage ran empty near the end of the burn at the top: the next one goes on with it. Earlier than that it waits for
 * the highest point: burnt at once, long before it, its push would only carry the craft higher.
 */
const ranDry = (i: ClimbState): boolean => !!i.dry && !i.throttled && i.periapsis > 0;
/** What the climb wants of the craft now. */
export function climbAim(i: ClimbState): ClimbAim {
  if (i.guided) return i.guided;
  const way = i.programme ?? HOME_CLIMB,
    up = {tilt: 0, course: way.course};
  if (i.reachesOrbit === false) return {phase: 'up', ...up, ignitionIn: Infinity};
  const high = i.altitude >= way.floor,
    ignitionIn =
      i.vertical <= 0 ? (high ? 0 : Infinity) : Math.max(0, (i.topIn ?? Infinity) - (i.insertion ?? 0) / 2),
    // An engine that runs is not cut for a burn that is due in a moment.
    due = ignitionIn <= (i.thrusting ? RUN_ON : IGNITION_NOW) && i.apoapsis >= way.floor,
    // Sinking past the top, the nose comes up a little: the burn has to hold the height as well.
    raise = Math.min(25, Math.max(0, -i.vertical / 5)),
    flat = {tilt: 90 - raise, course: i.course ?? way.course};
  // A weak engine needs its whole climb for the speed: in thick air it goes on along the programme.
  const lean = {tilt: way.lean(i.altitude), course: way.course};
  if (i.inserting && (i.thrusting || ranDry(i))) return {phase: 'insert', ...flat, ignitionIn};
  if (due)
    return i.altitude >= way.thin
      ? {phase: i.thrusting ? 'insert' : 'light', ...flat, ignitionIn}
      : {phase: 'turn', ...lean, ignitionIn};
  if (!i.thrusting && i.apoapsis >= way.keep) return {phase: 'coast', ...flat, ignitionIn};
  if (i.thrusting && i.apoapsis >= way.cut) return {phase: 'cut', ...lean, ignitionIn};
  if (i.uprightTo) return {phase: 'up', ...up, ignitionIn};
  return i.altitude < way.turnFrom
    ? {phase: 'up', ...up, tilt: way.lean(i.altitude), ignitionIn}
    : {phase: 'turn', ...lean, ignitionIn};
}
/** The nose may be this many degrees off its target, in any direction, and is still called right. */
export const tolerance = (aim: Pick<ClimbAim, 'phase' | 'tilt'>): number =>
  aim.phase === 'up' ? 10 : Math.min(10, Math.max(4, aim.tilt * 0.2));
/** Degrees between two directions given by their lean and compass course. */
export function apart(aTilt: number, aCourse: number, bTilt: number, bCourse: number): number {
  const rad = Math.PI / 180,
    cos =
      Math.cos(aTilt * rad) * Math.cos(bTilt * rad) +
      Math.sin(aTilt * rad) * Math.sin(bTilt * rad) * Math.cos((aCourse - bCourse) * rad);
  return Math.acos(Math.min(1, Math.max(-1, cos))) / rad;
}
/** Nearer than this to straight up or down (degrees) the lean is corrected, not the heading. */
const HEADING_TILT = 6,
  /** A lean one can see (degrees). */
  SEEN_TILT = 3;
export type Verdict = 'good' | 'ground' | 'heading' | 'over' | 'under';
/**
 * The nose against its target. `good` only within the tolerance of it, measured on the sphere; otherwise the
 * one difference to work on first; `correcting`: a turn under way goes on to the middle of the tolerance: away from the ground (under the horizon, and well under the target), then the course, then the lean.
 */
export function judge(
  aim: ClimbAim,
  tilt: number,
  heading: number | null | undefined,
  correcting = false
): Verdict {
  // Straight up or down there is no heading, and none is missed.
  const course = heading ?? aim.course;
  if (apart(tilt, course, aim.tilt, aim.course) <= tolerance(aim) * (correcting ? 0.4 : 1)) return 'good';
  if (tilt > Math.max(95, aim.tilt + 15)) return 'ground';
  if (
    Math.min(tilt, 180 - tilt) > HEADING_TILT &&
    apart(tilt, course, tilt, aim.course) > Math.abs(tilt - aim.tilt)
  )
    return 'heading';
  return tilt > aim.tilt ? 'over' : 'under';
}
const compass = (degrees: number) => String((Math.round(degrees) + 360) % 360).padStart(3, '0') + '°';
const km = (m: number) => Math.round(m / 1000) + ' km';
/** A countdown without tenths: it is read, not measured. */
export const countdown = (seconds: number): string =>
  seconds < 60 ? Math.ceil(seconds) + '秒' : formatDuration(Math.ceil(seconds));
export interface ClimbInput extends ClimbState {
  touch: boolean;
  /** Angle between the nose and straight up (degrees), and its compass heading; null near straight up. */
  tilt: number;
  heading?: number | null;
  /** The key that turns the nose toward the target, and the one that turns it to the course at its present lean. */
  leanKey?: string;
  headingKey?: string;
  /** The hint before this one asked for a turn. */
  correcting?: boolean;
  /** The air pushes the nose this far (degrees) off the attitude the SAS holds. */
  pushedOff?: number;
  /** A lit engine has fuel: opening the throttle is enough. */
  engineReady: boolean;
  /** Δv (m/s) the circle at the top takes, and what the craft has left. */
  insertionDv?: number;
  dvLeft?: number;
}
/** Whether the burn at the top runs, from whether it ran before: what `ClimbState.inserting` asks to be remembered. */
export const insertionRuns = (i: ClimbState): boolean =>
  (i.thrusting || (!!i.inserting && ranDry(i))) && climbAim(i).phase === 'insert';
const WINDS = ['北へ ', '北東へ ', '東へ ', '南東へ ', '南へ ', '南西へ ', '西へ ', '北西へ '];
/** Toward the nearest of the eight winds. */
const wind = (course: number): string => WINDS[Math.round((((course % 360) + 360) % 360) / 45) % 8];
/** The course as the hint names it. */
const courseName = (course: number) =>
  (Math.abs(course - 90) <= 10 ? '東（方位 ' : '（方位 ') + compass(course) + '）';
/** What is wrong with the attitude, with the key and the way; null when it is right. */
function correction(
  i: ClimbInput,
  aim: ClimbAim,
  verdict: Verdict,
  now: string,
  away: boolean
): GuidePrompt | null {
  const lean = i.leanKey ?? '';
  if (verdict === 'good') return null;
  if (verdict === 'ground')
    return {
      key: lean,
      text: i.thrusting
        ? '地面へ向けて噴射しています！ 機首を空（ナビボールの青い側）へ' + now
        : '機首が地面を向いています。空（ナビボールの青い側）へ' + now,
      level: 'warn'
    };
  if (i.thrusting && i.altitude < 10000 && i.tilt > 35 && verdict === 'over')
    return {
      key: lean,
      text: '目標より大きくかたむいています。機首を空（ナビボールの青い側）へ' + now,
      level: 'warn'
    };
  if (verdict === 'heading')
    return {
      key: i.headingKey ?? '',
      text:
        '機首の方位 ' +
        compass(i.heading ?? 0) +
        ' → ' +
        (Math.abs(aim.course - 90) <= 10 ? '東 ' : '') +
        compass(aim.course) +
        ' へもどす · かたむき' +
        now,
      level: 'warn'
    };
  // Little as it is, the lean is to the wrong side: more of the right one, not less.
  if (away && i.tilt >= SEEN_TILT && aim.phase !== 'up')
    return {
      key: lean,
      text: 'かたむく向きが反対です。' + courseName(aim.course) + 'へかたむける' + now
    };
  if (verdict === 'over')
    // The pilot holds nothing and the nose sinks all the same: the air turns it, the SAS is too weak for that.
    return (i.pushedOff ?? 0) >= 4
      ? {key: lean, text: '空気に押されて寝ていく。SASだけでは止まらないので、起こしつづける' + now}
      : {
          key: lean,
          text: (aim.phase === 'up' ? 'まっすぐ上へもどす' : '目標より寝ています。機首を起こす') + now
        };
  return {key: lean, text: courseName(aim.course) + 'へかたむける' + now};
}
/** The hint of a climb by hand: its next step, and the attitude against its target. */
export function climbCoach(i: ClimbInput): GuidePrompt | null {
  const way = i.programme ?? HOME_CLIMB,
    aim = climbAim(i),
    // Hardly leaning, but the other way: both sides are named.
    away =
      Math.round(i.tilt) > 0 &&
      i.tilt < HEADING_TILT &&
      Math.cos(((i.heading ?? aim.course) - aim.course) * (Math.PI / 180)) < 0,
    now =
      ' · 目標 ' +
      (away && Math.round(aim.tilt) ? wind(aim.course) : '') +
      Math.round(aim.tilt) +
      '° · いま ' +
      (away ? wind(i.heading ?? 0) : '') +
      Math.round(i.tilt) +
      '°',
    verdict = judge(aim, i.tilt, i.heading, i.correcting),
    wrong = correction(i, aim, verdict, now, away),
    full = i.touch ? '全推力' : 'Z',
    cut = i.touch ? '推力0' : 'X';
  if (i.guided?.done)
    return i.thrusting
      ? {key: cut, text: '軌道に乗りました！ 推力を切る（近点 ' + km(i.periapsis) + '）'}
      : null;
  // The keys would swing it further: the SAS holds such a craft better than a hand.
  if (i.uprightTo && i.thrusting && aim.phase === 'up' && i.reachesOrbit !== false)
    return {
      key: '',
      text:
        // A phone has room for what to do alone.
        (i.touch ? '不安定な機体：高度 約' : '空力的に不安定：高度 約') +
        Math.ceil(i.uprightTo / 1000) +
        (i.touch ? ' kmまでSAS「天頂」のまま' : ' kmまではかたむけると転倒。SAS「天頂」でまっすぐ上へ')
    };
  // Whatever the phase: an engine that drives the craft at the ground comes first.
  if (i.thrusting && verdict === 'ground')
    return i.apoapsis >= way.cut || aim.phase === 'cut'
      ? {
          key: cut,
          text: '地面へ向けて噴射しています！ 最高点はもう ' + km(i.apoapsis) + '：推力を切る',
          level: 'warn'
        }
      : wrong;
  if (aim.phase === 'cut')
    return {
      key: cut,
      text:
        '最高点が ' +
        km(i.apoapsis) +
        ' になりました。推力を切って、最高点まで慣性で上がる' +
        (Number.isFinite(aim.ignitionIn) ? '（つぎの点火まで ' + countdown(aim.ignitionIn) + '）' : '')
    };
  if (aim.phase === 'coast' || aim.phase === 'light') {
    if (i.insertionDv !== undefined && i.dvLeft !== undefined && i.dvLeft < i.insertionDv * 0.98)
      return {
        key: '',
        text:
          'いまの燃料では、軌道まで あと ' +
          Math.ceil(i.insertionDv - i.dvLeft) +
          ' m/s。最高点は ' +
          km(i.apoapsis)
      };
    // The next stage waits for the burn at the top: with the throttle open Space would light it now.
    if (i.dry && !i.throttled)
      return {key: cut, text: 'この段は燃料切れ。次の段は最高点の手前で使うので、推力を0%にしておく'};
    if (i.dry && !(aim.ignitionIn > NEXT_STAGE))
      return {key: i.touch ? '次段' : 'Space', text: '次の段のエンジンを用意（推力0%のまま）'};
    if (!i.engineReady && !i.dry)
      return {key: '', text: 'エンジンが止まっても、まだ上がります（最高点 ' + km(i.apoapsis) + '）'};
    if (aim.phase === 'coast' && aim.ignitionIn > way.ready)
      return {
        key: i.touch ? '軌道マップ' : 'M',
        text:
          '慣性飛行。つぎの点火は最高点で、あと ' +
          countdown(aim.ignitionIn) +
          '。地図の Ap をおして「ここまで早送り」'
      };
    if (i.altitude < way.thin)
      return {
        key: '',
        text:
          '慣性飛行。最高点は ' + km(i.apoapsis) + ' · 高度' + way.thin / 1000 + ' kmをこえたら機首を水平へ'
      };
    if (wrong)
      return {
        key: verdict === 'heading' ? wrong.key : (i.leanKey ?? ''),
        text:
          (aim.phase === 'light'
            ? '点火の時刻です。先に機首を水平へ'
            : '慣性飛行。いまのうちに機首を水平へ') +
          (verdict === 'heading' ? ' · 方位 ' + compass(i.heading ?? 0) + ' → ' + compass(aim.course) : now) +
          (aim.phase === 'coast' && Number.isFinite(aim.ignitionIn)
            ? ' · 点火まで ' + countdown(aim.ignitionIn)
            : '')
      };
    if (aim.phase === 'light')
      return {
        key: full,
        text: i.guided
          ? 'いま点火！ 水平に全開で、あと ' + Math.round(i.guided.left) + ' m/s 速くする'
          : 'いま点火！ 水平に全開で、近点（いちばん低い点）を ' + km(way.floor) + ' より上へ'
      };
    return {
      key: '',
      text: Number.isFinite(aim.ignitionIn)
        ? '慣性飛行。向きはこのまま · 最高点の手前の点火まで ' + countdown(aim.ignitionIn)
        : 'エンジンが止まっても、まだ上がります（最高点 ' + km(i.apoapsis) + '）'
    };
  }
  if (aim.phase === 'insert' && i.guided)
    return i.guided.time <= CUT
      ? {key: cut, text: 'いま切る！'}
      : (wrong ?? {
          key: '',
          text:
            (i.guided.time <= 5 ? 'もうすぐ ' + cut + ' で切る' : '軌道に乗せる噴射。向きはこのまま') +
            ' · 残り ' +
            Math.round(i.guided.left) +
            ' m/s · あと ' +
            countdown(i.guided.time)
        });
  if (aim.phase === 'insert')
    return (
      wrong ?? {
        key: '',
        text:
          '軌道に乗せる噴射。近点 ' + km(i.periapsis) + ' → ' + km(way.floor) + ' をこえるまで続ける' + now
      }
    );
  if (!i.thrusting)
    return i.apoapsis >= way.floor
      ? {key: '', text: 'エンジンが止まっても、まだ上がります（最高点 ' + km(i.apoapsis) + '）'}
      : null;
  if (wrong) return wrong;
  if (i.reachesOrbit === false)
    return {
      key: '',
      text: i.altitude < 10000 ? 'まっすぐ上へ。SASが姿勢をたもちます' : 'このまま上へ。宇宙は高度70 kmから'
    };
  if (aim.phase === 'up')
    return {
      key: '',
      text:
        (way.turnFrom < 1000
          ? 'まっすぐ上へ。' + way.turnFrom + ' m上がったら'
          : 'まっすぐ上へ。高度' + way.turnFrom / 1000 + ' kmから') +
        (Math.abs(aim.course - 90) < 0.5 ? '東（ナビボールの E）' : courseName(aim.course)) +
        'へかたむけはじめます' +
        (i.leanKey ? '。使うのは ' + i.leanKey : '')
    };
  if (away) return {key: '', text: 'だいたいよい傾き' + now};
  return {key: '', text: (Math.abs(aim.course - 90) < 0.5 ? '東へよい傾き' : 'よい傾き') + now};
}
