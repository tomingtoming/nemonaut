// What the flight HUD says after lift-off, beyond the launch keys of flight-prompt.ts: the next thing to
// do on the way up and on the way home, the goal of the flight, and the one-time arrival in space.
// Written for a first flight on the home planet; other starts (orbit, the Moon, boats) get nothing.
// Pure: no DOM, no state.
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
  /** Angle between the craft's nose and straight up (degrees). */
  tilt: number;
  apoapsis: number;
  periapsis: number;
  /** What the next Space press does; empty when nothing is left. */
  nextStage: readonly ('engine' | 'separate' | 'chute')[];
  /** none: no parachute aboard. */
  chute: 'none' | 'stowed' | 'armed' | 'open';
  /** The highest point of this flight so far (m). */
  maxAltitude: number;
  touch: boolean;
}
export type GuidePrompt = Prompt & {level?: 'warn'};
const km = (m: number) => Math.round(m / 1000) + ' km';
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
  const stageKey = i.touch ? '次段' : 'Space';
  if (i.vertical > 0) {
    if (i.thrusting && i.altitude < 10000 && i.tilt > 35)
      return {key: '', text: 'かたむきすぎ！ 機首を空（ナビボールの青い側）へもどそう', level: 'warn'};
    if (!i.thrusting && i.nextStage.includes('engine'))
      return {key: stageKey, text: '次の段のエンジンに点火'};
    if (i.altitude >= SPACE_ALTITUDE)
      return {key: i.touch ? '軌道マップ' : 'M', text: 'ここは宇宙！ 軌道マップで自分の道すじを見る'};
    if (!i.thrusting)
      return i.apoapsis >= SPACE_ALTITUDE
        ? {key: '', text: 'エンジンが止まっても、まだ上がります（最高点 ' + km(i.apoapsis) + '）'}
        : null;
    if (i.altitude < 10000) return {key: '', text: 'まっすぐ上へ。SASが姿勢をたもちます'};
    if (i.altitude < 30000) return {key: '', text: 'このまま上へ。宇宙は高度70 kmから'};
    return {key: '', text: '軌道に乗るなら、少しずつ東（ナビボールのE）へかたむける'};
  }
  if (i.vertical > -5) return null;
  // The way home.
  if (i.chute === 'open') return {key: '', text: 'パラシュートで降下中。そのまま着地を待とう'};
  if (!i.thrusting && i.nextStage.includes('separate'))
    return {key: stageKey, text: '帰り道：下の段を切り離す'};
  if (i.chute === 'stowed')
    return {
      key: i.nextStage.includes('chute') ? stageKey : i.touch ? 'パラシュート' : 'H',
      text: 'パラシュートを用意（安全な高さで自動でひらきます）'
    };
  if (i.chute === 'armed')
    return {key: '', text: 'パラシュート待機中：高度5 km・時速900 kmより下でひらきます'};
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
  if (i.maxAltitude < SPACE_ALTITUDE)
    return i.started && !i.onGround
      ? {
          text: '目標：高度70 kmで宇宙へ · あと ' + km(Math.max(0, SPACE_ALTITUDE - i.altitude)),
          action: null,
          done: false
        }
      : {text: '目標：宇宙へ行く（高度70 km）', action: i.started ? null : 'ascent', done: false};
  if (i.periapsis >= SPACE_ALTITUDE)
    return {text: '軌道に乗りました！ 地球を回りつづけます', action: null, done: true};
  return i.chute === 'none'
    ? {
        text: '宇宙に到達！ つぎの目標：軌道に乗る（いちばん低い点も70 kmより上に）',
        action: null,
        done: false
      }
    : {text: '宇宙に到達！ つぎの目標：ぶじに地上へ帰る', action: null, done: false};
}
/** True on the sample that first sees the craft above the edge of space. */
export function reachedSpace(previousMax: number | null, altitude: number): boolean {
  return previousMax !== null && previousMax < SPACE_ALTITUDE && altitude >= SPACE_ALTITUDE;
}
