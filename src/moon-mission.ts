// The way to the Moon and back as the map offers it: which of the three plans comes next for the piloted
// craft (the transfer from an orbit about the planet, the capture into an orbit about the Moon, the return),
// why it cannot be made now in terms of its orbit and engine, and the plan itself. The searches are those of
// the 機体 panel's guides (lunar-departure.ts, lunar-capture.ts, lunar-return.ts). No DOM.
import {captureBurnEstimate, captureNode, lunarCapturePlan} from './lunar-capture.js';
import {lunarDepartureNode, lunarDeparturePlan} from './lunar-departure.js';
import {lunarEscape, lunarReturnNode, lunarReturnPlan} from './lunar-return.js';
import {followEncounter} from './moon-encounter.js';
import {canControl} from './fleet.js';
import {PARTS} from './catalog.js';
import {MOON, PRIMARY, type OrbitState} from './celestial.js';
import {orbitInclination} from './ascent-plane.js';
import {altitudeText, untilText} from './map-rows.js';
import type {Flight} from './core.js';
import type {ManeuverNodeRecord} from './maneuver-node.js';

export type MoonStepKind = 'departure' | 'capture' | 'return';
export interface MoonStep {
  kind: MoonStepKind;
  /** The entry of the planner's list, and the button that makes the plan. */
  name: string;
  action: string;
  /** Why the plan cannot be made now; '' when it can. */
  refusal: string;
  /** What the step does, or what is awaited. */
  note: string;
  /** On the way to the Moon already: when it enters the Moon's sphere of influence. */
  arrival: number | null;
  /** This very step is planned already and not burnt yet. */
  planned: boolean;
}
const NAMES: Record<MoonStepKind, readonly [string, string]> = {
  departure: ['月へ移る', '月へ行く計画を作る'],
  capture: ['月を回る軌道に入る', '月を回る計画を作る'],
  return: ['母星へ帰る', '母星へ帰る計画を作る']
};
/**
 * The height above the planet at which an orbit that leaves the Moon passes the planet, null when it does not
 * leave or does not come back to it.
 */
export function homePeriapsis(o: OrbitState): number | null {
  if (o.bodyId !== 'moon' || o.energy <= 0) return null;
  const exit = lunarEscape(
    o.r.clone().add(o.center),
    o.relativeVelocity.clone().add(o.bodyVelocity),
    o.universalTime
  );
  return exit && exit.orbit.energy < 0 ? exit.orbit.periapsis : null;
}
/** The Δv (m/s) that raises the orbit from its lowest point to the Moon's distance: the least a departure takes. */
export function transferDeltaV(o: OrbitState): number {
  const {mu, radius} = o.body,
    low = radius + o.periapsis;
  return Math.max(
    0,
    Math.sqrt(2 * mu * (1 / low - 1 / (low + MOON.orbitRadius))) - Math.sqrt(2 * (o.energy + mu / low))
  );
}
/** The engine that would burn: '' or what is missing for a burn of `dv` m/s. */
function engineRefusal(f: Flight, dv: number): string {
  if (f.throttle !== 0) return '噴射中です。推力を0%にしてください';
  try {
    const burn = captureBurnEstimate(f, dv);
    return burn.enough
      ? ''
      : 'Δv 約' +
          Math.round(dv) +
          ' m/s が要ります。今の段で出せるのは ' +
          Math.round(burn.achievableDeltaV) +
          ' m/s です';
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}
/** The return aims lower with a heat shield: the capsule then comes down at once. */
const returnAim = (f: Flight): number => (f.parts.some(p => PARTS[p.type].heatShield) ? 15000 : 35000);
/** What comes next on the way to the Moon and back, from orbit `o`. */
export function moonStep(f: Flight, o: OrbitState): MoonStep {
  const node = f.maneuver,
    step = (kind: MoonStepKind, refusal: string, note = '', arrival: number | null = null): MoonStep => ({
      kind,
      name: NAMES[kind][0],
      action: NAMES[kind][1],
      refusal: canControl(f) ? refusal : 'この機体は操縦できません',
      note: refusal ? '' : note,
      arrival,
      planned: !!node && !node.complete && !!node[kind === 'return' ? 'returnPlan' : kind]
    });
  if (o.bodyId === 'moon') {
    const closed = o.energy < 0 && o.body.radius + o.apoapsis < MOON.sphereOfInfluence;
    if (f.landed) return step('return', '月面にいます。先に離陸して月を回る軌道に乗せてください');
    if (closed)
      return step(
        'return',
        o.periapsis < 1000
          ? '近点 ' + altitudeText(o.periapsis) + ' は月面に近すぎます。1 km以上に上げてください'
          : engineRefusal(f, 1),
        '月を離れ、母星の大気へ近点 ' +
          returnAim(f) / 1000 +
          ' km を狙って入る噴射を探します。噴射に時間がかかるぶん、計画の近点は少しずれます'
      );
    const home = o.vertical >= 0 ? homePeriapsis(o) : null;
    if (home !== null && home < PRIMARY.atmosphereTop)
      return step(
        'return',
        '母星へ帰る道すじに乗っています（月を出たあとの母星近点 ' + altitudeText(home) + '）'
      );
    return step(
      'capture',
      o.vertical >= 0
        ? '月の近点を過ぎました。このままだと月の重力圏を出ます'
        : o.periapsis < 1000
          ? '近点 ' +
            altitudeText(o.periapsis) +
            ' では月面にぶつかります。先に近点を1 km以上に上げてください'
          : engineRefusal(f, 1),
      '近点 ' + altitudeText(o.periapsis) + ' で減速し、月を回る円軌道に入ります'
    );
  }
  if (f.landed) return step('departure', '地上にいます。先に母星を回る軌道に乗せてください（自動投入）');
  const encounter = followEncounter(o);
  if (encounter?.enter != null) {
    const wait = encounter.enter - o.universalTime;
    return {
      ...step('capture', '月の重力圏に入ると作れます（あと ' + untilText(wait) + '）'),
      arrival: encounter.enter
    };
  }
  if (!o.stable)
    return step(
      'departure',
      o.energy >= 0
        ? '母星を離れる軌道です。月へは母星を回る軌道から出ます'
        : '近点を大気（70 km）より上にしてください（今の近点 ' + altitudeText(o.periapsis) + '）'
    );
  if (o.body.radius + o.apoapsis >= MOON.orbitRadius - MOON.sphereOfInfluence)
    return step(
      'departure',
      '遠点 ' + altitudeText(o.apoapsis) + ' が月の軌道に近すぎます。遠点を下げてから作ってください'
    );
  const dv = transferDeltaV(o),
    tilt = orbitInclination(o.r, o.relativeVelocity) ?? 0;
  return step(
    'departure',
    engineRefusal(f, Math.max(1, dv)),
    // The least there is: from an ellipse the low point seldom looks the right way for the Moon.
    'Δv 少なくとも約' +
      Math.round(dv) +
      ' m/s。先の2周から、いちばん少ないΔvの出発を探します' +
      (o.eccentricity > 0.05
        ? '（楕円軌道なので、月の位置しだいで大きく増えます。円に近い軌道ほど確実です）'
        : '') +
      (tilt > 5 ? '（傾斜角 ' + tilt.toFixed(1) + '°：0°に近いほどΔvが減ります）' : '')
  );
}
/** The node of the next step, made for this moment; throws with the reason when there is none. */
export function moonStepNode(f: Flight, o: OrbitState, kind = moonStep(f, o).kind): ManeuverNodeRecord {
  if (kind === 'capture') return captureNode(lunarCapturePlan(f), f);
  if (kind === 'return') return lunarReturnNode(lunarReturnPlan(f, {targetPeriapsis: returnAim(f)}), f);
  try {
    return lunarDepartureNode(lunarDeparturePlan(f), f);
  } catch (error) {
    const tilt = orbitInclination(o.r, o.relativeVelocity) ?? 0;
    throw tilt > 5
      ? Error(
          (error instanceof Error ? error.message : String(error)) +
            '（傾斜角 ' +
            tilt.toFixed(1) +
            '°：赤道に近い軌道ほど見つかります）'
        )
      : error;
  }
}
