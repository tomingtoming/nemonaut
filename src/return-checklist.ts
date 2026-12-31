// The conditions of the aircraft landing assist (帰投・着陸: return to the runway and land) as a list with
// the live value of each, instead of one refusal sentence at a time. The limits repeat those of
// cruiseReadiness (cruise-pilot.ts) and returnReadiness (runway-return-pilot.ts), which stay the judges:
// `other` carries their message when every listed condition holds and they still refuse. Pure.
import * as T from 'three';
import {bodyAltitude, bodyUp} from './celestial.js';
import {surfaceRelativeVelocity} from './surface-frame.js';
import {runwayApproach} from './runway-navigation.js';
import {slowestCruise} from './cruise-pilot.js';
import {returnReadiness} from './runway-return-pilot.js';
import {approachShape} from './slow-approach.js';
import {forecastText, type HomeForecast} from './home-forecast.js';
import type {Flight} from './core.js';
export interface CheckRow {
  ok: boolean;
  /** The condition. */
  label: string;
  /** The value now. */
  value: string;
}
/** `forecast`: how long the return takes and what is in the way of it (home-forecast.ts). */
export function returnChecklist(
  f: Flight,
  speed: number,
  end: string,
  forecast: HomeForecast | null = null
): CheckRow[] {
  const up = bodyUp(f.pos, f.universalTime),
    velocity = surfaceRelativeVelocity(f.pos, f.vel, f.universalTime),
    vertical = velocity.dot(up),
    forward = new T.Vector3(0, 0, 1).applyQuaternion(f.q),
    top = new T.Vector3(0, 1, 0).applyQuaternion(f.q),
    pitch = T.MathUtils.radToDeg(Math.asin(T.MathUtils.clamp(forward.dot(up), -1, 1))),
    altitude = bodyAltitude(f.pos, f.universalTime),
    approach = runwayApproach(f.pos, f.universalTime, end),
    least = slowestCruise(f),
    {floor} = approachShape(f, speed),
    airborne = f.started && !f.telemetry.contacts;
  const rows: CheckRow[] = [
    {ok: airborne, label: '離陸している', value: airborne ? '飛行中' : '地上'},
    {
      ok: altitude >= floor && altitude <= 1500,
      label: `高度 ${floor}〜1500 m`,
      value: Math.round(altitude) + ' m' + (altitude < floor ? '（低い）' : altitude > 1500 ? '（高い）' : '')
    },
    {
      ok: !!approach && approach.distance <= 40000,
      label: '滑走路まで 40 km 以内',
      value: approach ? (approach.distance / 1000).toFixed(1) + ' km' : '—'
    },
    {
      ok: velocity.length() >= least,
      label: '速度 ' + least + ' m/s 以上',
      value: Math.round(velocity.length()) + ' m/s'
    },
    {
      ok: Math.abs(vertical) <= 15,
      label: '昇降率 ±15 m/s 以内',
      value: (vertical >= 0 ? '+' : '−') + Math.abs(vertical).toFixed(1) + ' m/s'
    },
    {
      ok: top.dot(up) >= 0.75 && pitch >= -10 && pitch <= 30,
      label: '姿勢：ほぼ水平（機首 −10°〜+30°）',
      value:
        '機首 ' +
        (pitch >= 0 ? '+' : '−') +
        Math.abs(pitch).toFixed(0) +
        '°' +
        (top.dot(up) < 0.75 ? ' · かたむきすぎ' : '')
    }
  ];
  const refusal = returnReadiness(f, speed, end);
  if (refusal && rows.every(r => r.ok)) rows.push({ok: false, label: '機体の条件', value: refusal});
  if (forecast) rows.push({ok: !forecast.warning, label: '着陸まで', value: forecastText(forecast)});
  return rows;
}
