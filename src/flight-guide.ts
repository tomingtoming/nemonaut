// What the flight HUD says after lift-off, beyond the launch keys of flight-prompt.ts: the next thing to
// do on the way up and on the way home, the goal of the flight, and the one-time arrival in space.
// Written for a first flight on the home planet; other starts (orbit, the Moon, boats) get nothing.
// Pure: no DOM, no state.
import {PARTS, type Part} from './catalog.js';
import type {Prompt} from './flight-prompt.js';
/** Space begins here on the home planet (its atmosphere ends). */
export const SPACE_ALTITUDE = 70000;
export interface GuideInput {
  /** A craft that launches upright (false: flown as an aircraft). */
  rocket: boolean;
  /** Not a rocket, and able to fly: wings and control surfaces (a rover or a boat is neither). */
  aircraft: boolean;
  /** Started from the pad or the runway of the home planet and still near it. */
  fromHome: boolean;
  /** Down again and at rest after having flown. */
  backHome: boolean;
  started: boolean;
  onGround: boolean;
  crashed: boolean;
  controllable: boolean;
  /** An autopilot flies: it needs no hints. */
  piloted: boolean;
  /** Height above sea level (m) and climb rate (m/s). */
  altitude: number;
  vertical: number;
  /** Speed over the ground (m/s). */
  speed: number;
  /** An engine is burning. */
  thrusting: boolean;
  /** The throttle is closed. */
  throttled: boolean;
  /** A lit engine of the current stage still has fuel: opening the throttle is enough. */
  engineReady: boolean;
  /** An autopilot was stopped short of its goal in this flight, and none flies since. */
  aborted: boolean;
  /** Angle between the craft's nose and straight up (degrees). */
  tilt: number;
  /** How far the nose leans toward the east (degrees, negative: to the west); left out: as `tilt`. */
  eastTilt?: number;
  /** Compass heading of the nose (degrees); null near straight up. */
  heading?: number | null;
  /** The key that leans the nose toward the climb's attitude, and the one that turns it back to the east at its present lean, as the prompt names them (steer-key.ts). */
  leanKey?: string;
  headingKey?: string;
  apoapsis: number;
  periapsis: number;
  /** What the next Space press does; empty when nothing is left. */
  nextStage: readonly ('engine' | 'separate' | 'chute')[];
  /** none: no parachute aboard. */
  chute: 'none' | 'stowed' | 'armed' | 'open';
  /** The part of the craft that stays after the next stage still carries a parachute and a cockpit. */
  chuteStays?: boolean;
  /** A maneuver plan is fixed: the pilot has seen the map and has work to do. */
  planned: boolean;
  /** That plan still has something to burn. */
  pending?: boolean;
  /** The orbit map has been opened in this flight. */
  mapSeen?: boolean;
  /** This flight has been in orbit (both ends of its path above the air). */
  orbited?: boolean;
  /** The automatic ascent could take over from here. */
  ascentReady?: boolean;
  /** The highest point of this flight so far (m). */
  maxAltitude: number;
  touch: boolean;
  /** False: the design cannot reach orbit (orbit-capability.ts), so orbit is neither offered nor advised. */
  reachesOrbit?: boolean;
}
export type GuidePrompt = Prompt & {level?: 'warn'};
/**
 * How far from straight up (degrees) a climb to orbit leans at this height: the programme the
 * automatic ascent flies (ascent-prototype.ts), 60° at 35 km.
 */
export function turnTilt(altitude: number): number {
  return 60 * Math.min(1, Math.max(0, (altitude - 800) / 34200));
}
/** The nose leans at least this far (degrees) before its heading means anything, and this far off east it is wrong. */
const HEADING_TILT = 6,
  HEADING_OFF = 20,
  /** The lean is asked for from this height (m); this many degrees beyond its target are too many. */
  TURN_FROM = 2000,
  LEAN_OVER = 10;
const compass = (degrees: number) => String(Math.round(degrees) % 360).padStart(3, '0') + '°';
const km = (m: number) => Math.round(m / 1000) + ' km';
/** Whether what stays on after the stage that follows `stage` still has a parachute and something to steer it by. */
export function chuteStays(
  parts: readonly Pick<Part, 'id' | 'type' | 'stage' | 'parent'>[],
  stage: number
): boolean {
  const gone = new Set(
    parts.filter(p => p.parent && PARTS[p.type].decoupler && p.stage === stage + 1).map(p => p.id)
  );
  for (let size = -1; size !== gone.size;) {
    size = gone.size;
    for (const p of parts) if (p.parent && gone.has(p.parent)) gone.add(p.id);
  }
  const kept = parts.filter(p => !gone.has(p.id));
  return kept.some(p => PARTS[p.type].parachute) && kept.some(p => PARTS[p.type].control);
}
/** Below this periapsis one pass through the air brings a craft down. */
const ENTRY_PERIAPSIS = 35000;
/**
 * The craft is coming home for certain: it sinks through the air, on a path one pass of it will end, with
 * the engine off and nothing left to burn a plan for. Only now is an engine no longer needed: a stage that
 * was dropped in orbit, or above the air before the next pass, cannot bring anybody home.
 */
export const returning = (i: GuideInput): boolean =>
  i.vertical < -5 &&
  i.altitude < SPACE_ALTITUDE &&
  (i.apoapsis < SPACE_ALTITUDE || i.periapsis < ENTRY_PERIAPSIS) &&
  !i.thrusting &&
  !i.pending;
/** The next thing to do once the craft has left the ground; null when there is nothing useful to say. */
export function guidePrompt(i: GuideInput): GuidePrompt | null {
  if (!i.fromHome || !i.started || i.crashed || !i.controllable || i.piloted) return null;
  if (!i.rocket && !i.aircraft) return null;
  if (!i.rocket) {
    // An aircraft on its take-off run: say which key lifts the nose.
    if (i.onGround && i.speed > 25)
      return {key: i.touch ? 'スティック' : 'S', text: i.touch ? '手前に引いて機首上げ' : '機首上げ（離陸）'};
    return null;
  }
  if (i.onGround) return null;
  const stageKey = i.touch ? '次段' : 'Space',
    dry = !i.thrusting && !i.engineReady && i.nextStage.includes('engine');
  // In orbit the pilot has a map and plans: the one thing the flight can add is that the lit stage is
  // empty while a burn is planned.
  if (i.periapsis >= SPACE_ALTITUDE)
    return dry && i.pending ? {key: stageKey, text: '次の段のエンジンに点火'} : null;
  if (i.vertical > 0 && !i.orbited) return climbPrompt(i, stageKey, dry);
  // After an orbit no way up is advised: it may sink, or skip along the top of the air on its way home.
  if (i.vertical > -5) return null;
  return i.orbited ? returnPrompt(i, stageKey) : (fallPrompt(i, stageKey, dry) ?? returnPrompt(i, stageKey));
}
/** The way up: the throttle, the stages and the lean of the nose, always with its target and what it is now. */
function climbPrompt(i: GuideInput, stageKey: string, dry: boolean): GuidePrompt | null {
  const want = turnTilt(i.altitude),
    tilt = Math.round(i.tilt),
    aim = ' · 目標 ' + Math.round(want) + '° · いま ';
  if (i.thrusting && i.altitude < 10000 && i.tilt > 35)
    return {
      key: i.leanKey ?? '',
      text: 'かたむきすぎ！ 機首を空（ナビボールの青い側）へ' + aim + tilt + '°',
      level: 'warn'
    };
  // The throttle is closed on a stage that can still burn (after an autopilot's stop, a cut-off): the
  // next stage is not due yet.
  if (i.throttled && i.engineReady && i.altitude < SPACE_ALTITUDE)
    return {
      key: i.touch ? '全推力' : 'Z',
      text:
        '推力0% · ' +
        (i.touch ? '全開で上昇を続ける' : '全開（Shiftで少しずつ）') +
        (i.apoapsis >= SPACE_ALTITUDE ? ' · このままでも最高点 ' + km(i.apoapsis) : '')
    };
  if (dry) return {key: stageKey, text: '次の段のエンジンに点火'};
  // Once, on the way out: not over a burn or a plan.
  if (i.altitude >= SPACE_ALTITUDE)
    return i.thrusting || i.planned
      ? null
      : {key: i.touch ? '軌道マップ' : 'M', text: 'ここは宇宙！ 軌道マップで自分の道すじを見る'};
  if (!i.thrusting)
    return i.apoapsis >= SPACE_ALTITUDE
      ? {key: '', text: 'エンジンが止まっても、まだ上がります（最高点 ' + km(i.apoapsis) + '）'}
      : null;
  if (i.reachesOrbit === false)
    return {
      key: '',
      text: i.altitude < 10000 ? 'まっすぐ上へ。SASが姿勢をたもちます' : 'このまま上へ。宇宙は高度70 kmから'
    };
  const now = Math.round(i.eastTilt ?? i.tilt),
    key = i.leanKey ?? '';
  // Leaning another way is not progress: first the heading, then the lean.
  if (i.altitude >= TURN_FROM && i.heading != null && i.tilt > HEADING_TILT)
    if (Math.abs(i.heading - 90) > HEADING_OFF)
      return {
        key: i.headingKey ?? '',
        text: '機首の方位 ' + compass(i.heading) + ' → 東 090° へもどす · かたむき' + aim + tilt + '°',
        level: 'warn'
      };
  if (i.tilt > want + LEAN_OVER && i.altitude < 35000) return {key, text: '寝かせすぎ' + aim + tilt + '°'};
  if (i.altitude < TURN_FROM)
    return {
      key: '',
      text: 'まっすぐ上へ。高度2 kmから東へかたむけはじめます' + (key ? '。使うのは ' + key : '')
    };
  if ((i.eastTilt ?? i.tilt) < want - Math.max(4, want * 0.2))
    return {key, text: '東（方位 090°）へかたむける' + aim + now + '°'};
  return {key: '', text: '東へよい傾き' + aim + now + '°'};
}
/** Falling back out of a climb that never reached space, with an engine left: the climb is not lost yet. */
function fallPrompt(i: GuideInput, stageKey: string, dry: boolean): GuidePrompt | null {
  if (
    i.maxAltitude >= SPACE_ALTITUDE ||
    !(i.aborted || i.reachesOrbit === true) ||
    i.chute === 'open' ||
    i.chute === 'armed'
  )
    return null;
  if (i.throttled && i.engineReady)
    return {
      key: i.touch ? '全推力' : 'Z',
      text: '降下中 · 推力0% · 機首を上げて全開で上昇へ戻す',
      level: 'warn'
    };
  return dry ? {key: stageKey, text: '降下中 · 次の段のエンジンに点火して上昇へ戻す', level: 'warn'} : null;
}
/** The way home, once it is one (`returning`). */
function returnPrompt(i: GuideInput, stageKey: string): GuidePrompt | null {
  if (i.chute === 'open') return {key: '', text: 'パラシュートで降下中。そのまま着地を待とう'};
  if (!returning(i)) return null;
  if (i.nextStage.includes('separate') && i.chuteStays)
    return {
      key: stageKey,
      text: i.nextStage.includes('engine')
        ? '帰り道：下の段を切り離す（推力0%のまま）'
        : '帰り道：下の段を切り離す'
    };
  if (i.chute === 'stowed')
    return {
      key: i.nextStage.includes('chute') ? stageKey : i.touch ? 'パラシュート' : 'H',
      text: 'パラシュートを用意（安全な高さで自動でひらきます）'
    };
  if (i.chute === 'armed')
    return {key: '', text: 'パラシュート待機中：高度5 km・速度250 m/sより下でひらきます'};
  if (i.altitude < 20000 && i.vertical < -60)
    return {key: '', text: 'パラシュートがありません。エンジンで減速しないと着地できません', level: 'warn'};
  return null;
}
export interface Goal {
  text: string;
  /** A helper the HUD can offer beside the goal: the automatic ascent on the pad, the landing assist in the air. */
  action: 'ascent' | 'landing' | null;
  /** The goal is reached. */
  done: boolean;
}
/** The goal of a flight from the home pad or runway; null for every other flight. */
export function flightGoal(i: GuideInput): Goal | null {
  if (!i.fromHome || i.crashed || (!i.rocket && !i.aircraft)) return null;
  if (i.backHome)
    return {
      text: i.maxAltitude >= SPACE_ALTITUDE ? '宇宙からぶじに帰ってきました！' : 'ぶじに帰ってきました！',
      action: null,
      done: true
    };
  if (!i.rocket) {
    const airborne = i.started && !i.onGround && i.maxAltitude > 0;
    return airborne
      ? {text: '目標：滑走路へもどって着陸する', action: 'landing', done: false}
      : {text: '目標：離陸する', action: null, done: false};
  }
  // The way to the automatic ascent stays in sight until the craft is in orbit.
  const action = i.ascentReady && !i.piloted ? 'ascent' : null;
  if (i.maxAltitude < SPACE_ALTITUDE)
    return i.started && !i.onGround
      ? {
          // Beside the button a phone has room for the figure alone.
          text:
            (i.touch && action ? '宇宙まで ' : '目標：高度70 kmで宇宙へ · あと ') +
            km(Math.max(0, SPACE_ALTITUDE - i.altitude)),
          action,
          done: false
        }
      : {
          text: '目標：宇宙へ行く（高度70 km）',
          action: i.started || i.reachesOrbit === false ? null : 'ascent',
          done: false
        };
  if (i.periapsis >= SPACE_ALTITUDE)
    // Until the map has been seen, what there is to do from here; then the pilot knows the way.
    return {
      text:
        i.mapSeen || i.planned
          ? '軌道に乗りました！ 母星を回りつづけます'
          : i.touch
            ? '軌道に乗りました！ つぎは軌道マップで噴射の計画や月へ'
            : '軌道に乗りました！ つぎは軌道マップ（M）で噴射の計画や月へ',
      action: null,
      done: true
    };
  if (i.orbited) return {text: '目標：ぶじに地上へ帰る', action: null, done: false};
  return i.chute === 'none' || i.reachesOrbit
    ? {
        text:
          i.touch && action
            ? '目標：軌道'
            : '宇宙に到達！ つぎの目標：軌道に乗る（いちばん低い点も70 kmより上に）',
        action,
        done: false
      }
    : {text: '宇宙に到達！ つぎの目標：ぶじに地上へ帰る', action: null, done: false};
}
/** True on the sample that first sees the craft above the edge of space. */
export function reachedSpace(previousMax: number | null, altitude: number): boolean {
  return previousMax !== null && previousMax < SPACE_ALTITUDE && altitude >= SPACE_ALTITUDE;
}
