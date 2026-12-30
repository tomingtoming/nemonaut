// What the automatic landing says: its phase, what comes next and when, its labelled numbers and the waits
// automatic time warp may skip. One place for the indicator, the window, the map and the warp. Pure.
import {MOON} from './bodies.js';
import {named} from './body-names.js';
import {homeShort, type HomeBudget} from './lunar-launch.js';
import {AirCapture} from './air-capture-pilot.js';
import type {AutoWarpPhase} from './auto-warp.js';
import {PHYSICAL_LEAD, SETTLED_ANGLE, SETTLED_RATE} from './auto-warp.js';
import {CapsuleLanding} from './capsule-landing.js';
import type {EntryPlan} from './capsule-plan.js';
import {PRIMARY, bodyState, referenceBody, sunward} from './celestial.js';
import type {Flight} from './core.js';
import {surfaceClearance} from './descent.js';
import {groundVelocity} from './lander-guidance.js';
import {altitudeText, untilText} from './map-rows.js';
import {burnStages} from './burn-estimate.js';
import {motionOf, type RocketLanding} from './rocket-landing.js';
import {placeAt} from './named-places.js';
import {overWater} from './surface-frame.js';
import {
  bodyOf,
  pointUnit,
  pointBelow,
  pointDistance,
  pointFromUnit,
  pointPosition,
  pointText,
  type SurfacePoint
} from './surface-point.js';
export type LandingPilot = RocketLanding | CapsuleLanding;
export interface LandingForecastView {
  /** Where it is expected to come down, metres from the target (NaN without one) and when (universal time). */
  place: SurfacePoint | null;
  miss: number;
  touchdown: number;
  /** Δv it still takes (m/s). */
  deltaV: number;
  /** On the Moon: what the way home takes from there. */
  home?: HomeBudget | null;
  /** What comes before the way down, when that is not simply the next pass; '' otherwise. */
  first?: string;
}
const isCapsule = (p: LandingPilot): p is CapsuleLanding => p instanceof CapsuleLanding;
/** The place of a craft on the ground, against the target it was given. */
export function touchedDown(f: Flight, target: SurfacePoint | null): LandingForecastView {
  const place = pointBelow(f.pos, f.universalTime, referenceBody(f.pos, f.universalTime).id);
  return {place, miss: missOf(place, target), touchdown: NaN, deltaV: 0};
}
const missOf = (place: SurfacePoint | null, target: SurfacePoint | null): number =>
  place && target && place.body === target.body ? pointDistance(place, target) : NaN;
/** '北緯 9.71° / 西経 24.90° · 目標から 1.2 km'. */
export function placeText({place, miss}: LandingForecastView): string {
  const name = place && placeAt(place.body, pointUnit(place))?.name;
  return place
    ? (name ? name + ' · ' : '') +
        pointText(place) +
        (Number.isFinite(miss) ? ' · 目標から ' + altitudeText(miss) : '')
    : '';
}
/** Said before the start when the way down begins with a turn of the orbit or a long wait. */
export function firstText(plan: EntryPlan, now: number): string {
  const {plane, burn} = plan,
    next = plane ?? burn;
  if (!next) return '';
  const late = lateText(next.time - now);
  if (plane)
    return (
      late +
      '軌道面を ' +
      plane.angle.toFixed(1) +
      '° 合わせる噴射（' +
      Math.round(plane.deltaV.length()).toLocaleString('en-US') +
      ' m/s）をしてから降ります'
    );
  return late && late + DOWN_THEN;
}
const lateText = (wait: number): string =>
    wait > LONG_WAIT ? '目標が軌道の下へ来るまで約' + (wait / 3600).toFixed(1) + '時間待ち、' : '',
  DOWN_THEN = 'それから降ります（待つ間の加速は「自動で時間加速」）';
/** The same for a landing on the engine, by the time of its first burn. */
export function waitText(time: number, now: number): string {
  const late = lateText(time - now);
  return late && late + DOWN_THEN;
}
/** Longer than an orbit or so (s): the wait is for the ground to turn under the orbit. */
const LONG_WAIT = 3600;
/** What the flying landing expects now; `asked`: the target the player set, also when it is given up. */
export function pilotForecast(p: LandingPilot, asked: SurfacePoint | null = p.target): LandingForecastView {
  // (Into an orbit: nothing touches down.)
  if (p instanceof AirCapture) return {place: null, miss: NaN, touchdown: NaN, deltaV: p.toCome};
  const forecast = p.look(),
    place =
      forecast && pointFromUnit(isCapsule(p) ? p.body.id : (p.goal?.body.id ?? MOON.id), forecast.place);
  return {
    place,
    miss: missOf(place, asked),
    touchdown: forecast?.touchdown ?? NaN,
    deltaV: isCapsule(p)
      ? (p.rest?.length() ?? 0) + p.after
      : p.forecast && p.phase !== 'down'
        ? p.forecast.deltaV
        : 0
  };
}
const speed = (v: number) => v.toFixed(v < 100 ? 1 : 0) + ' m/s',
  /** What a burn has left: a correction is a matter of centimetres. */
  rest = (v: number) => (v < 1 ? v.toFixed(2) + ' m/s' : speed(v));
/** What it does now and what comes next. */
export function landingPhase(p: LandingPilot, f: Flight): {phase: string; next: string} {
  const until = (t: number) => untilText(Math.max(0, t - f.universalTime)),
    turning = p.turning ? '弱い噴射で向き合わせ' : p.slewing ? '噴射の向きへ回頭中' : '';
  if (p instanceof AirCapture) {
    if (p.stage === 'air')
      return {
        phase: p.turned ? '大気の外へ戻る噴射' : p.burning ? '大気の中：エンジンも噴射' : '大気で減速中',
        next: Number.isFinite(p.expected)
          ? 'この通過のあとの遠点 ' + altitudeText(p.expected)
          : 'まだ回る軌道に入っていません'
      };
    const lifting = p.stage === 'lift';
    return p.phase === 'burn'
      ? {
          phase: lifting ? '近点を大気の外へ上げる噴射' : '通る高さを合わせる噴射',
          next: '残り ' + rest(p.burns[0]?.deltaV ?? 0)
        }
      : p.phase === 'wait'
        ? {
            phase: turning || (lifting ? '近点を上げる噴射待ち' : '通る高さを合わせる噴射待ち'),
            next: '点火まで ' + until(p.event)
          }
        : {phase: turning || '大気へ向けて慣性飛行', next: '次の動作まで ' + until(p.event)};
  }
  if (isCapsule(p)) {
    const trim = p.leaving;
    switch (p.phase) {
      case 'wait':
        return {
          phase:
            turning ||
            (p.plane ? '軌道面を合わせる噴射待ち' : trim ? '進路補正の噴射待ち' : '軌道を離れる噴射待ち'),
          next: '点火まで ' + until(p.event)
        };
      case 'burn':
        return {
          phase: p.plane ? '軌道面を合わせる噴射' : trim ? '進路補正の噴射' : '軌道を離れる噴射',
          next: '残り ' + rest(p.rest?.length() ?? 0)
        };
      case 'coast':
        return {
          phase: p.separated ? '大気へ向けて降下中' : '大気へ向けて降下中（分離前）',
          next: (p.separated ? '再突入の姿勢まで ' : 'カプセル分離まで ') + until(p.event)
        };
      case 'entry':
        return {
          phase: '再突入（耐熱面を前へ）',
          next: 'パラシュート全開まで 約' + until(p.forecast?.open ?? NaN)
        };
      case 'chute':
        return {phase: 'パラシュート降下', next: '着地まで 約' + until(p.forecast?.touchdown ?? NaN)};
      default:
        return {phase: '接地', next: '静止を確認しています'};
    }
  }
  const burn = p.burns[0];
  switch (p.phase) {
    case 'wait':
      return {
        phase:
          turning ||
          (burn?.kind === 'plane'
            ? '軌道面を合わせる噴射待ち'
            : p.lowered
              ? '進路補正の噴射待ち'
              : '降下を始める噴射待ち'),
        next: '点火まで ' + until(p.event)
      };
    case 'burn':
      return {
        phase:
          burn?.kind === 'plane' ? '軌道面を合わせる噴射' : p.lowered ? '進路補正の噴射' : '降下を始める噴射',
        next: '残り ' + rest(burn?.deltaV ?? 0)
      };
    case 'coast':
      return {phase: turning || '減速噴射まで慣性飛行', next: '減速噴射まで ' + until(p.event)};
    case 'brake':
      return {phase: '減速噴射', next: '最終降下まで ' + untilText(Math.max(0, p.time))};
    case 'final':
      return {
        phase: '最終降下',
        next:
          '対地 ' +
          Math.max(0, surfaceClearance(f).clearance).toFixed(0) +
          ' m · 着地まで ' +
          until(p.forecast?.touchdown ?? NaN)
      };
    default:
      return {phase: '接地', next: '噴射を止め、静止を確認しています'};
  }
}
/** The numbers of the window and the map panel, always the same rows. */
export function landingRows(f: Flight, expected: LandingForecastView | null): [string, string][] {
  const body = referenceBody(f.pos, f.universalTime),
    m = motionOf(f, body),
    up = m.r.clone().normalize(),
    v = m.v.clone().sub(groundVelocity(body, m.r)),
    vertical = v.dot(up),
    left = burnStages(f).reduce((sum, s) => sum + s.dv, 0),
    count = (n: number) => Math.round(n).toLocaleString('en-US'),
    wait = (expected?.touchdown ?? NaN) - f.universalTime,
    place = expected?.place ?? null;
  return [
    [f.landed ? '着地点（いまいる所）' : '予測着地点', place ? pointText(place) : '—'],
    ['着地点のようす', place ? groundText(place, expected?.touchdown || f.universalTime) : '—'],
    ['目標からのずれ', expected && Number.isFinite(expected.miss) ? altitudeText(expected.miss) : '—'],
    ['着地までの時間', wait >= 0 ? untilText(wait) : '—'],
    ['Δv 必要 / 残り', (expected ? count(expected.deltaV) : '—') + ' / ' + count(left) + ' m/s'],
    ...(expected?.home
      ? [
          pair(
            named('モナカから帰る分 / 着陸後の残り Δv', f.orbit?.body),
            '約 ' +
              count(expected.home.ascent + expected.home.burn) +
              ' / ' +
              count(expected.home.left) +
              ' m/s'
          )
        ]
      : []),
    ['対地高度', altitudeText(Math.max(0, surfaceClearance(f).clearance))],
    [
      '対地速度 水平 / 鉛直',
      speed(v.addScaledVector(up, -vertical).length()) +
        ' / ' +
        (vertical < -0.05 ? '−' : '') +
        speed(Math.abs(vertical))
    ]
  ];
}
const pair = (label: string, value: string): [string, string] => [label, value];
/** Said before a landing on the Moon the craft would not come home from; '' otherwise. */
export const homeWarning = (home: HomeBudget | null | undefined): string =>
  home && homeShort(home)
    ? '着陸はできますが、そのあと母星へ帰るΔvが足りない見込みです（離陸 約' +
      Math.round(home.ascent) +
      ' + 帰る噴射 約' +
      Math.round(home.burn) +
      ' m/s）'
    : '';
/** Land or water, day or night at the touchdown. */
export function groundText(p: SurfacePoint, time: number): string {
  const body = bodyOf(p.body),
    at = pointPosition(p, time),
    sunny = at.clone().sub(bodyState(body, time).position).dot(sunward(at, time)) > 0;
  return (
    (p.body === 'planet' ? (overWater(at, time, PRIMARY) ? '水面・' : '陸地・') : '') +
    (sunny ? '昼の側' : '夜の側')
  );
}
/** How near the touchdown comes to the prediction, as flown (tests/rocket-landing.test.mjs). */
export const accuracyText = (capsule: boolean): string =>
  capsule
    ? '予測着地点の誤差の目安は約1 km。大気の中では向きを変えられず、流されるままです'
    : '予測着地点の誤差の目安は数十 m。向きが遅れる機体や大気の中ではこれより大きくなります';
/** Seconds before an ignition or a separation from which only 1× and physical warp are left. */
const LEAD = 30,
  /** A capsule is let go with its shield to the wind, and on rails its craft does not turn: the turn wants its time after
   * them (flown: with 45 s it comes down 400 to 700 m off, with this 30 m). */
  TURN_LEAD = 90;
/** The fastest warp in a pass through thin air (air-capture-pilot.ts): the same steps of 1/120 s as at 1×, so the same pass. */
export const THIN_WARP = 10;
/** The wait automatic time warp may skip; null while the landing burns or steers. */
export function landingWait(p: LandingPilot, f: Flight): AutoWarpPhase | null {
  if (p.owner !== f || p.turning) return null;
  // Tail first through thin air, or turning for it: every step is flown, only more of them in a picture.
  const thin = p instanceof AirCapture ? p.thinAir(f.universalTime) : null;
  if (thin !== null && p instanceof AirCapture) {
    const inside = p.stage === 'air';
    return {
      key: 'landing-air-' + p.stage + p.flown,
      event: inside ? '大気を出るまで' : '大気に入るまで',
      eventIn: thin,
      coast: thin,
      rails: inside ? '大気の中です' : '姿勢合わせ中',
      physical: thin,
      hold: '',
      most: THIN_WARP
    };
  }
  if (p instanceof AirCapture && p.stage === 'air') return null;
  const left = p.event - f.universalTime,
    settled = p.off < SETTLED_ANGLE && f.omega.length() < SETTLED_RATE,
    // Its attitude in the air follows the wind: that needs every step.
    airy = (f.telemetry.atmosphere?.density ?? 0) > 1e-6;
  if (isCapsule(p) && (p.phase === 'entry' || p.phase === 'chute'))
    return {
      key: 'landing-entry',
      event: '着地まで',
      eventIn: (p.forecast?.touchdown ?? Infinity) - f.universalTime,
      coast: 0,
      rails: '再突入中です',
      physical: Infinity,
      hold: ''
    };
  if ((p.phase !== 'wait' && p.phase !== 'coast') || !(left > 0)) return null;
  const separating = isCapsule(p) && p.phase === 'coast';
  return {
    key:
      'landing-' +
      p.phase +
      '-' +
      (p.phase === 'wait'
        ? p instanceof CapsuleLanding
          ? p.plane
            ? 'plane'
            : p.leaving
          : p.burns.length
        : ''),
    event: separating
      ? p.separated
        ? '再突入の姿勢まで'
        : 'カプセル分離まで'
      : p.phase === 'wait'
        ? '点火まで'
        : p instanceof AirCapture
          ? '大気の手前まで'
          : '減速噴射まで',
    eventIn: left,
    coast: airy
      ? 0
      : Math.max(0, Math.min(left - (separating ? TURN_LEAD : LEAD), isCapsule(p) ? Infinity : p.steersIn)),
    rails: p.byThrust || settled ? '' : '姿勢合わせ中',
    physical: Math.max(0, left - (separating ? 3 : PHYSICAL_LEAD)),
    hold: '',
    ...(p.byThrust ? {byThrust: true} : {})
  };
}
/** Why the landing refuses this warp; '' when it does not. */
export function landingWarpRefusal(p: LandingPilot, f: Flight, level: number): string {
  if (p.owner !== f || level <= 4) return '';
  const wait = landingWait(p, f);
  if (wait?.most && level > wait.most) return '大気ブレーキ中は ' + wait.most + '× までです';
  if (!wait) return '自動着陸の噴射中は4倍まで';
  return wait.coast > 0 || wait.eventIn === Infinity
    ? level > 50
      ? wait.rails && '自動着陸：' + wait.rails
      : ''
    : '自動着陸：4倍まで · ' + wait.event + ' ' + untilText(wait.eventIn);
}
