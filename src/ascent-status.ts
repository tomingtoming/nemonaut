// What the automatic ascent shows of itself: the phase, what comes next and when, and the numbers a
// pilot watches during an insertion (apoapsis against the target, time to it, the circularisation burn).
// Pure: reads the pilot and the vessel, steers nothing.
import * as T from 'three';
import {INSERTION_LAW, type AscentPrototype} from './ascent-prototype.js';
import {burnStages, guidedBurn} from './burn-estimate.js';
import {centerOfMass} from './center-of-mass.js';
import type {Flight} from './core.js';
import {bodyOrbitState} from './celestial.js';
import {formatDuration} from './orbit-plan.js';
import {orbitReadout} from './orbit-readout.js';
import {compassHeading} from './navigation.js';
import {separationFuelLevels} from './stage-fuel.js';
import {PLANET, atmosphere, localUp, orbitState} from './planet.js';
import {PARTS} from './catalog.js';
import {availableEngineForce} from './descent.js';
import {raiseTime} from './ascent-estimate.js';
export interface AscentReadout {
  phase: string;
  /** What comes next and when ('' when nothing is known). */
  next: string;
  /** Label and value rows for the window; a value that does not apply is '—'. */
  rows: readonly (readonly [label: string, value: string])[];
}
/** km with one decimal above 10 km, whole metres below. */
export function formatAltitude(m: number): string {
  if (!Number.isFinite(m)) return '—';
  return Math.abs(m) >= 10000 ? (m / 1000).toFixed(1) + ' km' : Math.round(m) + ' m';
}
const until = (seconds: number): string => (Number.isFinite(seconds) ? formatDuration(seconds) : '—');
/** The orbit numbers of the insertion: where the apsides are, and what circularising at the apoapsis costs. */
export function insertionNumbers(f: Flight, acceleration = 0) {
  const o = orbitState(centerOfMass(f), f.vel),
    bound = o.energy < 0,
    // Circularising pays off only at an apoapsis in space.
    apsis = bound && o.apoapsis > PLANET.atmosphereTop ? o.apoapsis + PLANET.radius : NaN,
    semiMajor = bound ? -PLANET.mu / (2 * o.energy) : NaN,
    circularDv =
      Math.sqrt(PLANET.mu / apsis) - Math.sqrt(Math.max(0, PLANET.mu * (2 / apsis - 1 / semiMajor)));
  return {
    apoapsis: bound ? o.apoapsis : NaN,
    periapsis: o.periapsis,
    circularDv,
    // Through the stages it empties and with its easing off at the end, as the ascent flies it.
    circularBurn:
      acceleration > 0 && circularDv > 0
        ? (guidedBurn(burnStages(f), circularDv, INSERTION_LAW)?.duration ?? circularDv / acceleration)
        : NaN
  };
}
/** Seconds until the raising burn ends, from the state of the vessel and its lit stage. */
function raiseLeft(f: Flight, target: number): number {
  const o = orbitState(centerOfMass(f), f.vel),
    air = atmosphere(o.altitude),
    acceleration = availableEngineForce(f, air.density, air.pressure).length() / f.stats.mass;
  let thrust = 0,
    flow = 0;
  for (const p of f.parts) {
    const d = PARTS[p.type];
    if (!f.active.has(p.id) || !d.thrust || !d.isp) continue;
    thrust += d.thrust;
    flow += d.thrust / (d.isp * 9.81);
  }
  if (!(acceleration > 0) || !(flow > 0)) return NaN;
  return raiseTime(
    {
      radius: o.radius,
      vertical: o.vertical,
      horizontal: Math.sqrt(Math.max(0, f.vel.lengthSq() - o.vertical * o.vertical)),
      acceleration,
      exhaust: thrust / flow
    },
    target
  );
}
/**
 * Seconds until the ascent stages: its lit engines run dry at the present throttle, or the drop tanks that
 * are emptied first do. NaN without a lit engine.
 */
export function stageLeft(f: Flight): number {
  const drop = separationFuelLevels(f.parts, f.fuel).get(f.stage + 1),
    seen = new Set<string>();
  let fuel = 0,
    flow = 0;
  for (const p of f.parts) {
    const d = PARTS[p.type],
      network = f.active.has(p.id) && d.thrust && d.isp ? f.networks.network.get(p.id) : null;
    if (!network || !d.thrust || !d.isp || !network.tanks.some(t => (f.fuel.get(t.id) || 0) > 0)) continue;
    flow += ((d.thrust * (p.thrustLimit ?? 1)) / (d.isp * 9.81)) * (f.throttle || 1);
    for (const t of network.tanks) {
      if (seen.has(t.id)) continue;
      seen.add(t.id);
      fuel += f.fuel.get(t.id) || 0;
    }
  }
  if (!(flow > 0)) return NaN;
  return (drop && drop.remaining > 0 ? Math.min(drop.remaining, fuel) : fuel) / flow;
}
/** What the staging ahead does, when it comes before `phaseEnds` (seconds); '' otherwise. */
function stagingNext(f: Flight, phaseEnds: number): string {
  const left = stageLeft(f);
  if (!(left < (Number.isFinite(phaseEnds) ? phaseEnds : Infinity))) return '';
  const lit = Math.max(
      0,
      ...f.parts.filter(p => f.active.has(p.id) && PARTS[p.type].thrust).map(p => p.stage)
    ),
    ahead = f.parts.filter(p => p.stage > f.stage),
    ignites = ahead.some(p => PARTS[p.type].thrust),
    drops = ahead.some(p => PARTS[p.type].decoupler && p.stage === f.stage + 1);
  return (
    '段 ' +
    String(lit).padStart(2, '0') +
    ' 燃え尽き → ' +
    (ignites ? (drops ? '切り離し・次段点火' : '次段点火') : drops ? '切り離し' : '残りの段なし') +
    ' あと約 ' +
    until(left)
  );
}
/** Compass headings of the nose and of the target orbit while the ascent still turns from one to the other. */
function headingChange(f: Flight, plane: T.Vector3 | null): string {
  if (!plane) return '';
  const com = centerOfMass(f),
    up = localUp(com),
    nose = new T.Vector3(0, 1, 0).applyQuaternion(f.q);
  if (nose.angleTo(up) < HEADING_TILT) return '';
  const now = compassHeading(nose, com, f.universalTime),
    wanted = compassHeading(plane.clone().cross(up), com, f.universalTime);
  if (now === null || wanted === null) return '';
  const off = Math.abs(((now - wanted + 540) % 360) - 180),
    text = (degrees: number) => String(Math.round(degrees) % 360).padStart(3, '0') + '°';
  return off < HEADING_OFF ? '' : '針路を戻しています（方位 ' + text(now) + ' → ' + text(wanted) + '）';
}
/** Lean (rad) from which the nose has a heading worth reading, and degrees off the orbit's that count as a correction. */
const HEADING_TILT = (12 * Math.PI) / 180,
  HEADING_OFF = 15;
/** Between the thrust axis and where the guidance wants it (rad). */
const noseOff = (f: Flight, command: T.Vector3 | null): number =>
  command?.lengthSq() ? new T.Vector3(0, 1, 0).applyQuaternion(f.q).angleTo(command) : 0;
/** The circularisation while the nose is still on its way: a low thrust then turns the craft, it is not the burn. */
function turningPhase(f: Flight, command: T.Vector3 | null, burning: boolean): string {
  const off = noseOff(f, command);
  if (burning && off < TURNING) return '';
  return f.throttle > 0
    ? '向き合わせ中（推力' + Math.max(1, Math.round(f.throttle * 100)) + '%で回頭）'
    : off < TURNING / 2
      ? '円軌道化の点火待ち'
      : '円軌道化へ向き合わせ中';
}
/** Off the commanded direction by this much (rad) the guidance keeps the thrust at its floor. */
const TURNING = (20 * Math.PI) / 180;
/** The readout of a flying ascent, or, without a pilot, of the arc the vessel is on. */
export function ascentReadout(
  flying:
    | (Pick<AscentPrototype, 'phase' | 'nextIn' | 'ignitionIn' | 'burnAcceleration'> &
        Partial<Pick<AscentPrototype, 'plane' | 'command'>>)
    | null,
  f: Flight,
  target: number
): AscentReadout {
  const pilot = flying ?? {phase: '—', nextIn: NaN, ignitionIn: NaN, burnAcceleration: 0, plane: null},
    n = insertionNumbers(f, pilot.burnAcceleration),
    // The same rows as beside the navball.
    orbit = orbitReadout(
      bodyOrbitState(centerOfMass(f), f.vel, f.universalTime),
      f.landed || !!f.telemetry.groundContact
    ),
    burning = pilot.phase === '円軌道化' && !(pilot.ignitionIn > 0),
    // Burning, the time to the cut-off that the line above counts.
    burn = burning ? pilot.nextIn : n.circularBurn,
    raising = pilot.phase === '遠点上昇',
    powered = raising || pilot.phase === '垂直上昇' || pilot.phase === '重力ターン' || burning,
    raise = raising ? raiseLeft(f, target) : NaN,
    next =
      (powered && stagingNext(f, raising ? raise : pilot.nextIn)) ||
      (pilot.phase === '垂直上昇'
        ? '高度800 mで重力ターンへ · あと約 ' + until(pilot.nextIn)
        : pilot.phase === '重力ターン'
          ? '高度35 kmで遠点上昇へ · あと約 ' + until(pilot.nextIn)
          : pilot.phase === '遠点上昇'
            ? '目標遠点で噴射停止まで ' + until(raise)
            : pilot.phase === '遠点へ慣性飛行'
              ? '円軌道化噴射まで ' + until(pilot.ignitionIn)
              : pilot.phase === '円軌道化'
                ? burning
                  ? '噴射終了まで ' + until(pilot.nextIn)
                  : '点火まで ' + until(pilot.ignitionIn)
                : '');
  return {
    phase:
      ((raising || pilot.phase === '重力ターン') && headingChange(f, pilot.plane ?? null)) ||
      (pilot.phase === '遠点へ慣性飛行' && noseOff(f, pilot.command ?? null) > TURNING
        ? pilot.phase + '（向き合わせ中）'
        : '') ||
      (pilot.phase === '円軌道化' && turningPhase(f, pilot.command ?? null, burning)) ||
      pilot.phase,
    next,
    rows: [
      ['遠点 現在 / 目標', formatAltitude(n.apoapsis) + ' / ' + formatAltitude(target)],
      ['遠点まで', orbit.toApoapsis],
      ['近点', formatAltitude(n.periapsis)],
      ['円軌道化 Δv', Number.isFinite(n.circularDv) ? n.circularDv.toFixed(1) + ' m/s' : '—'],
      ['円軌道化 噴射時間', Number.isFinite(burn) ? burn.toFixed(1) + ' 秒' : '—'],
      ['円軌道化 点火まで', burning ? '噴射中' : until(pilot.ignitionIn)]
    ]
  };
}
