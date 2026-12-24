// What the automatic ascent from the Moon shows of itself: the phase, what comes next and when, and the numbers
// of its window, before the start and in flight. Pure: reads the pilot and the vessel, steers nothing.
import {formatAltitude, stageLeft, type AscentReadout} from './ascent-status.js';
import {named} from './body-names.js';
import {bodyOrbitState} from './celestial.js';
import {centerOfMass} from './center-of-mass.js';
import type {Flight} from './core.js';
import type {PlannedLaunch, WayHome} from './lunar-launch.js';
import type {LunarLaunchPilot} from './lunar-launch-pilot.js';
import {formatDuration} from './orbit-plan.js';
import {orbitReadout} from './orbit-readout.js';
import {spec} from './catalog.js';
import {deltaVLeft} from './way-home.js';
type Row = readonly [label: string, value: string];
const until = (seconds: number): string => (Number.isFinite(seconds) ? formatDuration(seconds) : '—'),
  speed = (dv: number): string =>
    Number.isFinite(dv) ? Math.round(dv).toLocaleString('en-US') + ' m/s' : '—';
const DEG = 180 / Math.PI;
/** '090°' */
export const headingText = (degrees: number): string =>
  Number.isFinite(degrees) ? String(Math.round(degrees) % 360).padStart(3, '0') + '°' : '—';
/** The way home as a value: what it takes, or when the Moon stands right for it. */
export const homeText = (home: WayHome | null): string =>
  !home
    ? '—'
    : home.wait > 0
      ? 'あと約 ' + until(Math.ceil(home.wait / 600) * 600) + ' 待つ'
      : Number.isFinite(home.deltaV)
        ? '約 ' + speed(home.deltaV)
        : '見つかりません';
function phaseText(p: LunarLaunchPilot): string {
  const off = p.off * DEG;
  if (p.leg === 'coast' && (p.turning || (off > 20 && !p.byThrust))) return p.phase + '（向き合わせ中）';
  if (p.leg === 'coast' && p.ignitionIn <= 0) return '円軌道化へ向き合わせ中';
  if (p.leg === 'climb' && !p.falling && off > 12) return p.phase + '（向き合わせ中）';
  return p.phase;
}
/** The stage that runs dry before the phase ends. */
function stagingText(f: Flight, ends: number): string {
  const left = stageLeft(f);
  if (!(left < (Number.isFinite(ends) ? ends : Infinity))) return '';
  const next = f.parts.some(p => p.stage > f.stage && spec(p).thrust);
  return '今の段が燃え尽き → ' + (next ? '次の段に点火' : '残りの段なし') + ' あと約 ' + until(left);
}
function nextText(p: LunarLaunchPilot, f: Flight): string {
  if (p.leg === 'rise') return '地面から離れて加速へ · あと約 ' + until(p.nextIn);
  if (p.leg === 'climb') return stagingText(f, p.nextIn) || '噴射停止まで約 ' + until(p.nextIn);
  if (p.leg === 'coast') return '円軌道化噴射まで ' + until(p.ignitionIn);
  if (p.leg === 'circle') return '噴射終了まで ' + until(p.nextIn);
  return '';
}
/** The readout of a flying ascent. */
export function launchReadout(p: LunarLaunchPilot, f: Flight): AscentReadout {
  const o = bodyOrbitState(centerOfMass(f), f.vel, f.universalTime),
    orbit = orbitReadout(o, f.landed || !!f.telemetry.groundContact),
    dv = Number.isFinite(p.circleDv) ? p.circleDv : (p.forecast?.circle ?? NaN),
    burning = p.leg === 'circle';
  return {
    phase: phaseText(p),
    next: nextText(p, f),
    rows: [
      [
        '遠点 現在 / 目標',
        formatAltitude(o.energy < 0 ? o.apoapsis : NaN) + ' / ' + formatAltitude(p.altitude)
      ],
      ['遠点まで', orbit.toApoapsis],
      ['近点', formatAltitude(o.periapsis)],
      ['傾斜角 現在 / 目標', orbit.inclination + ' / ' + p.inclination.toFixed(1) + '°'],
      ['円軌道化 Δv', Number.isFinite(dv) ? dv.toFixed(1) + ' m/s' : '—'],
      ['円軌道化 噴射時間', Number.isFinite(p.circleBurn) ? p.circleBurn.toFixed(1) + ' 秒' : '—'],
      ['円軌道化 点火まで', burning ? '噴射中' : until(p.ignitionIn)],
      ['残り Δv', speed(deltaVLeft(f))]
    ]
  };
}
/** Before the start: what the way up takes and leaves. */
export function plannedRows(plan: PlannedLaunch | null, home: WayHome | null): readonly Row[] {
  return [
    ['軌道まで / 残り Δv', plan ? '約 ' + speed(plan.need) + ' / ' + speed(plan.available) : '—'],
    ['投入後の残り Δv', plan ? '約 ' + speed(plan.available - plan.need) : '—'],
    ['母星へ帰る噴射', homeText(home)],
    [
      '帰るまで合計 / 残り Δv',
      plan && home && Number.isFinite(home.deltaV)
        ? '約 ' + speed(plan.need + home.deltaV) + ' / ' + speed(plan.available)
        : '—'
    ]
  ];
}
/** Shown while it flies: the whole way home as it was estimated; what is left now stands in the rows. */
export function startNote(plan: PlannedLaunch, home: WayHome | null): string {
  if (!home || !Number.isFinite(home.deltaV)) return '';
  const all = plan.need + home.deltaV;
  return (
    '離陸前の見積り：母星へ帰るまで 約 ' +
    speed(all) +
    '（軌道まで ' +
    speed(plan.need) +
    '・帰る噴射 ' +
    speed(home.deltaV) +
    '）' +
    (all > plan.available ? ' · 離陸前の残り ' + speed(plan.available) + ' では足りません' : '')
  );
}
/** What a player should know before going up although it can be flown; '' when nothing. */
export function launchWarning(plan: PlannedLaunch, home: WayHome | null): string {
  if (!home) return '';
  // The shortage first: no waiting mends it.
  if (Number.isFinite(home.deltaV) && plan.available - plan.need < home.deltaV)
    return '軌道には乗れますが、そのあと母星へ帰るΔv（約 ' + speed(home.deltaV) + '）が残らない見込みです';
  return home.wait > 0
    ? named('この傾斜角の軌道からは、モナカの位置が合う約 ', plan.pilot.body) +
        until(Math.ceil(home.wait / 600) * 600) +
        ' 後まで母星へ帰る噴射を作れません'
    : '';
}
