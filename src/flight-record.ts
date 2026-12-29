// The last minute and a half of a flight, and what ended it: told from what the craft did, not from the last thing that
// broke. A craft that turned over in the air breaks on the ground all the same, and an engine that hits its own torn-off tail
// has not run into a stage. The first of the causes counts. Pure: frame-loop.ts notes, flight-flow-ui.ts asks.
import * as T from 'three';
import {spec, typeOnly} from './catalog.js';
import type {Flight} from './core.js';
import {bodyUp} from './celestial.js';
import type {FailureEvent} from './failure-events.js';
import {surfaceRelativeVelocity} from './surface-frame.js';

export interface Moment {
  /** Universal time. */
  at: number;
  altitude: number;
  /** Through the air (m/s), and upwards. */
  speed: number;
  vertical: number;
  /** The nose over the horizon (degrees), and how far the pilot's top side stands up (1: level, −1: on its back). */
  nose: number;
  top: number;
  /** Between the nose and the way it flies (degrees). */
  off: number;
  /** Of that, sideways: 0 as long as it flies where it looks but for the angle of its wing (degrees). */
  slip: number;
  /** How fast the nose comes up as the pilot sees it (rad/s). */
  rise: number;
  /** How fast the nose turns, whichever way (rad/s). */
  turn?: number;
  /** Between the nose and where the SAS wants it (degrees); null while that is off. */
  strayed?: number | null;
  /** What the pilot asked for: the stick back, and to a side (−1 to 1). */
  pull: number;
  side: number;
  /** Air's push (Pa). */
  pressure: number;
  thrust: boolean;
  /** Something left to burn; true for a craft without engines. */
  fuel: boolean;
  ground: boolean;
  stalled: boolean;
  /** An autopilot flew. */
  auto: boolean;
}
/** Kept so long (s), and noted so often. */
const KEPT = 90,
  EVERY = 0.1;
const records = new WeakMap<object, Moment[]>();
const RAD = 180 / Math.PI,
  sine = (v: number) => Math.asin(Math.max(-1, Math.min(1, v))) * RAD;
/** Writes down the moment, ten times a second at most. */
export function noteMoment(f: Flight, {pull, side, auto}: {pull: number; side: number; auto: boolean}): void {
  let list = records.get(f);
  if (!list) records.set(f, (list = []));
  const last = list.at(-1),
    at = f.universalTime;
  if (last && at < last.at) list.length = 0;
  else if (last && at - last.at < EVERY) return;
  const up = bodyUp(f.pos, at),
    ahead = (f.rocketAxes ? new T.Vector3(0, 1, 0) : new T.Vector3(0, 0, 1)).applyQuaternion(f.q),
    top = (f.rocketAxes ? new T.Vector3(0, 0, -1) : new T.Vector3(0, 1, 0)).applyQuaternion(f.q),
    way = surfaceRelativeVelocity(f.pos, f.vel, at),
    speed = way.length(),
    engines = f.parts.some(p => spec(p).thrust);
  list.push({
    at,
    altitude: f.orbit?.altitude ?? 0,
    speed,
    vertical: way.dot(up),
    nose: sine(ahead.dot(up)),
    top: top.dot(up),
    off: speed > 5 ? ahead.angleTo(way) * RAD : 0,
    slip:
      speed > 5 && !f.rocketAxes
        ? Math.abs(sine(way.dot(new T.Vector3(1, 0, 0).applyQuaternion(f.q)) / speed))
        : 0,
    rise: -f.omega.clone().applyQuaternion(f.q.clone().invert()).x,
    turn: f.omega.clone().addScaledVector(ahead, -f.omega.dot(ahead)).length(),
    strayed:
      f.sas && f.holdQ
        ? (f.rocketAxes ? new T.Vector3(0, 1, 0) : new T.Vector3(0, 0, 1))
            .applyQuaternion(f.holdQ)
            .angleTo(ahead) * RAD
        : null,
    pull,
    side,
    pressure: ((f.telemetry.atmosphere?.density ?? 0) * speed ** 2) / 2,
    thrust: f.lastThrust > 0,
    fuel: !engines || f.fuelRatio > 0.0005,
    ground: f.landed || !!f.telemetry.groundContact || f.telemetry.contacts > 0,
    stalled: (f.telemetry.stallCount ?? 0) > 0,
    auto
  });
  while (list.length && at - list[0].at > KEPT) list.shift();
}
export const recordOf = (f: object): readonly Moment[] => records.get(f) ?? [];

/** Whether a rocket has turned over in the air and does not come back, and since when it looks the other way (`Moment.at`). */
/** A part has given way to the air: noted when it does, since the flight may go on for long after it. */
export const brokeInAir = (record: readonly Moment[], event: FailureEvent): Cause => {
  const hands = record.filter(m => m.at > event.time - 1.5 && m.at <= event.time),
    most = (of: (m: Moment) => number) => Math.max(0, ...hands.map(of)),
    speed = nearest(record, event.time)?.speed ?? event.speed;
  return {
    kind: 'load',
    at: event.time,
    speed,
    broke: event,
    ...(most(m => Math.max(Math.abs(m.side), Math.abs(m.pull))) > 0.4 && {by: 'roll' as const})
  };
};
/** Whether it was turned by hand in the seconds before. */
export const byHand = (record: readonly Moment[], at: number): boolean =>
  record.filter(m => m.at > at - 5 && m.at <= at && (Math.abs(m.pull) > 0.5 || Math.abs(m.side) > 0.5))
    .length > 10;
export interface Overturn {
  over: boolean;
  since: number;
}
const LOST = {
  /** So far off its way (degrees), in air that pushes so hard (Pa). */
  off: 35,
  pressure: 400,
  /** While a key turns it only air that pushes so hard (Pa) can take it away. */
  felt: 1500,
  /** So far from where the SAS wants it (degrees), and so fast a turn (rad/s): nobody has asked for it. */
  strayed: 20,
  turn: 0.35,
  whirl: 2,
  /** A key belongs to what the craft does for so long (s) after it was let go. */
  hand: 1.5,
  /** With a key held against it: so long (s), and so far off its way (degrees) for most of that. */
  fought: 4,
  round: 60,
  /** Its nose so far (degrees) over the horizon, a craft that is pushed upwards is climbing, however its way points. */
  nose: 20,
  /** Upside down (degrees over the horizon): laid flat above the thick air it swings a little under it. */
  under: -15,
  back: 20,
  calm: 0.15,
  /** So long (s) before it is said, and before it is over. */
  begin: 0.7,
  end: 1
};
/**
 * Followed moment by moment on the way up. Not every nose far off its way has turned over: a heavy rocket that was leant
 * by hand while it was slow flies sideways for a while and climbs all the same. Out of control is one that turns on
 * though neither the pilot nor the SAS asks for it.
 */
export function followOverturn(record: readonly Moment[], was: Overturn | null): Overturn {
  const now = record.at(-1);
  if (!now) return was ?? {over: false, since: 0};
  const before = record.findLast(m => m.at <= now.at - 0.5) ?? record[0],
    state = was ?? {over: false, since: now.at},
    turn = now.turn ?? 0,
    hands = record.some(m => m.at > now.at - LOST.hand && (Math.abs(m.pull) > 0.1 || Math.abs(m.side) > 0.1)),
    climbing = now.thrust && now.vertical > 0 && now.nose > LOST.nose,
    strays =
      (now.strayed ?? 0) > LOST.strayed && (now.strayed ?? 0) > (before.strayed ?? 0) && now.off > before.off,
    // (On its way to where the SAS wants it, it is asked to turn; one that whirls round is past that.)
    // (Laid over above the thick air it flies far off its way for a while, and the SAS holds it there.)
    keeps = now.strayed != null && now.strayed < LOST.strayed && turn < LOST.calm,
    asked = now.strayed != null && (now.strayed < LOST.strayed || now.strayed < (before.strayed ?? 0)),
    spins = turn > LOST.whirl || (turn > LOST.turn && !asked),
    // Hands that work against it do not hide it for long: upside down on its way down, or whirling round for seconds on end.
    falls = now.nose < LOST.under && now.vertical < 0,
    late = hands ? record.filter(m => m.at > now.at - LOST.fought) : [],
    fought =
      late.length > 0 &&
      now.at - late[0].at > LOST.fought - 0.5 &&
      late.some(m => m.nose < LOST.under) &&
      late.filter(m => m.off > LOST.round).length > late.length / 2,
    lost =
      !now.ground &&
      now.off > LOST.off &&
      now.pressure > LOST.pressure &&
      // (Falling home it hangs as it likes.)
      (now.vertical > 0 || now.thrust) &&
      (hands ? now.pressure > LOST.felt && (falls || fought) : spins || (strays && !climbing)),
    well = (now.off < LOST.back && turn < LOST.turn) || (climbing && turn < LOST.calm) || keeps,
    other = state.over ? well : lost;
  if (!other) return {over: state.over, since: now.at};
  return now.at - state.since > (state.over ? LOST.end : LOST.begin)
    ? {over: !state.over, since: now.at}
    : state;
}
export type CauseKind =
  /** The nose of an aircraft went up by itself, and over. */
  | 'over'
  /** The tail of an aircraft swung round. */
  | 'swung'
  /** A rocket turned out of the way it flew. */
  | 'tumble'
  | 'stall'
  /** A part gave way to the air. */
  | 'load'
  | 'fuel'
  /** Down on its wheels or its belly, too fast; and flown into the ground. */
  | 'hard'
  | 'dive'
  /** Fallen to a side on the ground. */
  | 'tipped';
export interface Cause {
  kind: CauseKind;
  at: number;
  /** Through the air then (m/s); for 'hard' and 'dive' how fast it came down. */
  speed: number;
  /** The nose went on up with the stick let go. */
  alone?: boolean;
  /** What the pilot did as it broke. */
  by?: 'pull' | 'roll';
  /** What broke first. */
  broke?: FailureEvent;
}
/** A craft that has flown level for so long (s) after something has got over it. */
const STEADY = 8,
  /** So long (s) before the first break a loss of control belongs to it. */
  BEFORE = 45;
const steady = (m: Moment): boolean =>
  !m.ground && Math.abs(m.nose) < 25 && m.top > 0.7 && !m.stalled && m.off < 15;
/** The end of the last stretch of steady flight; what came before it is not what ended the flight. */
function lastSteady(list: readonly Moment[]): number {
  let from: number | null = null,
    end = -Infinity;
  for (const m of list) {
    if (!steady(m)) from = null;
    else {
      from ??= m.at;
      if (m.at - from >= STEADY) end = m.at;
    }
  }
  return end;
}
/** The nose beyond this (degrees off the way it flies) has let go of the air: no loop that is flown looks so. */
const LOOSE = 35;
function wentOver(list: readonly Moment[]): Cause | null {
  const i = list.findIndex(
    (m, k) =>
      !m.ground && m.off > LOOSE && (m.nose > 55 || m.top < 0.35) && (list[k - 1]?.rise ?? m.rise) > 0.5
  );
  if (i < 0) return null;
  // Back to where the nose began to come up.
  let from = i;
  while (from > 0 && list[from - 1].rise > 0.15 && list[i].at - list[from - 1].at < 6) from--;
  const swing = list.slice(from, i + 1),
    late = swing.slice(Math.floor(swing.length / 2));
  return {
    kind: 'over',
    at: list[from].at,
    speed: list[from].speed,
    alone: late.every(m => m.pull < 0.2)
  };
}
function swungRound(list: readonly Moment[]): Cause | null {
  const i = list.findIndex((m, k) => !m.ground && m.slip > 30 && (list[k - 1]?.slip ?? 0) > 25);
  return i < 0 ? null : {kind: 'swung', at: list[Math.max(0, i - 5)].at, speed: list[i].speed};
}
/** By the same rule as the hint in flight says it: a rocket that was leant and climbed has not tumbled. */
function tumbled(list: readonly Moment[]): Cause | null {
  let state: Overturn | null = null;
  const i = list.findIndex((_, k) => {
    state = followOverturn(list.slice(Math.max(0, k - 60), k + 1), state);
    return state.over;
  });
  if (i < 0) return null;
  // Turned by the pilot, for a second or more of the last five.
  const hands = list
    .slice(Math.max(0, i - 50), i)
    .filter(m => Math.abs(m.pull) > 0.5 || Math.abs(m.side) > 0.5);
  return {
    kind: 'tumble',
    at: list[i].at,
    speed: list[i].speed,
    ...(hands.length > 10 && {by: 'pull' as const})
  };
}
/** The key that was let go last before a rocket turned over: how long it was held and how long before (s); null: it was left alone. */
export function lastPress(record: readonly Moment[], at: number): {held: number; before: number} | null {
  const pressed = (m: Moment) => Math.abs(m.pull) > 0.1 || Math.abs(m.side) > 0.1,
    end = record.findLastIndex(m => m.at <= at && m.at > at - LET_GO && pressed(m));
  if (end < 0) return null;
  let begin = end;
  while (begin > 0 && pressed(record[begin - 1])) begin--;
  return {held: Math.max(0.1, record[end].at - record[begin].at + 0.1), before: at - record[end].at};
}
/** Seconds after a press in which a rocket turns over because of it. */
const LET_GO = 8;
function stalledFor(list: readonly Moment[]): Cause | null {
  for (let i = 0; i < list.length; i++) {
    let k = i;
    while (k < list.length && list[k].stalled && !list[k].ground && list[k].off > 12) k++;
    if (k > i && list[k - 1].at - list[i].at > 0.6 && list[k - 1].vertical < -3)
      return {kind: 'stall', at: list[i].at, speed: list[i].speed};
    i = k;
  }
  return null;
}
function ranDry(list: readonly Moment[]): Cause | null {
  const i = list.findIndex((m, k) => k > 0 && !m.ground && !m.fuel && list[k - 1].fuel);
  return i < 0 ? null : {kind: 'fuel', at: list[i].at, speed: list[i].speed};
}
function fellOver(list: readonly Moment[], end: number): Cause | null {
  const i = list.findIndex(
    (m, k) => m.ground && m.at <= end + 0.5 && m.top < 0.55 && Math.abs(m.nose) < 50 && !!list[k - 1]?.ground
  );
  return i < 0 ? null : {kind: 'tipped', at: list[i].at, speed: list[i].speed};
}
const nearest = (list: readonly Moment[], at: number): Moment | undefined =>
  list.findLast(m => m.at <= at + 1e-6);
/**
 * What ended a flight: the first thing that went wrong and was not got over. `failures`: of the flown craft, in any order;
 * null: nothing that this knows of (the result says what broke).
 */
export function causeOf(
  record: readonly Moment[],
  failures: readonly FailureEvent[],
  craft: 'rocket' | 'aircraft' | 'other',
  /** What the hall foresaw of the design (craft-findings.ts, plane-ails.ts): one craft, one cause. */
  foreseen: ReadonlySet<string> = new Set()
): Cause | null {
  if (record.length < 5) return null;
  const since = Math.max(lastSteady(record), record[0].at - 1),
    broken = [...failures].sort((a, b) => a.time - b.time).filter(e => e.time >= since - 0.2),
    [first] = broken,
    end = first?.time ?? record[record.length - 1].at,
    last = record.filter(m => m.at >= Math.max(since - 3, end - BEFORE) && m.at <= end + 0.05),
    before = nearest(record, end - 0.05);
  // (Its own stage rammed it: the event says so itself.)
  if (!last.length || first?.origin) return null;
  const found: (Cause | null)[] = craft === 'rocket' ? [tumbled(last)] : [];
  if (craft === 'aircraft') found.push(wentOver(last), swungRound(last), stalledFor(last), ranDry(last));
  if (first?.cause === 'structural' && before && !before.ground) {
    const hands = record.filter(m => m.at > end - 1.5 && m.at <= end),
      most = (of: (m: Moment) => number) => Math.max(0, ...hands.map(of));
    found.push({
      // (What breaks of a rocket that turns over as it was foreseen to has not been too weak.)
      kind: craft === 'rocket' && foreseen.has('tumbles') ? 'tumble' : 'load',
      at: end,
      speed: before.speed,
      broke: first,
      ...(most(m => Math.abs(m.side)) > 0.4
        ? {by: 'roll' as const}
        : most(m => Math.abs(m.pull)) > 0.4
          ? {by: 'pull' as const}
          : {})
    });
  }
  if (craft !== 'rocket') {
    found.push(fellOver(last, end));
    if (first && first.cause !== 'thermal' && before && first.cause !== 'structural') {
      const down = -record
        .filter(m => m.at > end - 0.6 && m.at <= end)
        .reduce((n, m) => Math.min(n, m.vertical), 0);
      if (craft === 'aircraft' && down > 5)
        found.push({
          kind: down > 25 || before.nose < -15 ? 'dive' : 'hard',
          at: end,
          speed: down,
          broke: first
        });
    }
  }
  return found.filter((c): c is Cause => !!c).sort((a, b) => a.at - b.at)[0] ?? null;
}
/** The cause in words, for the card at the end: what the craft did, in order and with its figures. */
export function tellCause(c: Cause): string {
  const speed = '（秒速 ' + Math.round(c.speed) + ' m）';
  switch (c.kind) {
    case 'over':
      return c.alone
        ? '手をはなしても機首がひとりでに上がりつづけ、宙返りして落ちました。'
        : '機首を上げたら止まらずに上がりつづけ、宙返りして落ちました。';
    case 'swung':
      return '尾が横に流れて、機体がぐるりと回り、落ちました。';
    case 'tumble':
      return (
        (c.by
          ? '上がっている途中で大きくかたむけて、転倒しました'
          : '上がっている途中で向きがくずれ、転倒しました') +
        speed +
        '。'
      );
    case 'stall':
      return '速さが落ちたまま機首が上がり、翼が空気をつかめなくなって（失速）落ちました' + speed + '。';
    case 'load':
      return (
        (c.by === 'roll'
          ? '速いまま大きくかたむけて'
          : c.by === 'pull'
            ? '速いまま機首を強く動かして'
            : '速い風を受けて') +
        '、空中で' +
        (c.broke ? spec(typeOnly(c.broke.type)).name : '翼') +
        'が折れました' +
        speed +
        '。'
      );
    case 'fuel':
      return '燃料がなくなって、エンジンが止まりました。';
    case 'hard':
      return '秒速 ' + Math.round(c.speed) + ' m で下りて、地面に当たりました。';
    case 'dive':
      return '秒速 ' + Math.round(c.speed) + ' m で下がりながら、地面に当たりました。';
    case 'tipped':
      return '地上で横に倒れました' + speed + '。';
  }
}
/** What of the hall's foresight (foresight.ts) speaks of it; null: nothing to change. */
export const cureOf = (
  kind: CauseKind,
  byHand = false
): 'margin' | 'yaw' | 'tumbles' | 'narrow' | 'torn' | null =>
  ({
    over: 'margin' as const,
    swung: 'yaw' as const,
    tumble: byHand ? null : ('tumbles' as const),
    load: 'torn' as const,
    tipped: 'narrow' as const,
    fuel: null,
    stall: null,
    hard: null,
    dive: null
  })[kind];
