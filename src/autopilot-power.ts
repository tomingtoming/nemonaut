// Electricity and the autopilots. An autopilot turns the craft on its reaction wheels: what a turn costs and
// whether the charge covers it (said before a burn is started), what the indicator, the map and the windows
// say once the charge is gone, and what automatic time warp may do meanwhile: not run on to an ignition that
// cannot come, but let the panels charge on rails, where nothing uses the electricity. No DOM; steers nothing.
import * as T from 'three';
import {
  angularAcceleration,
  attitudeAuthority,
  tooWeak,
  turnCharge,
  turnTimeLeft
} from './attitude-authority.js';
import {attitudeReading, attitudeWays, needsTurn, type AttitudeReading} from './attitude-state.js';
import type {AutoWarpPhase} from './auto-warp.js';
import {spec} from './catalog.js';
import type {Flight} from './core.js';
import {powerTotals} from './power.js';
export const POWERLESS = '電力切れで向きを変えられません';
const DEG = 180 / Math.PI;
/** Below this (EC/s) the panels are as good as in the dark. */
const TRICKLE = 0.05,
  /** What holding the nose until the end of the burn may take, as seconds of the wheels at full torque. */
  HOLD_SECONDS = 2;
/** What the turn to an attitude `angle` degrees away costs: EC and seconds; null when it needs no wheels, or they do not manage it. */
export function turnNeed(
  f: Flight,
  angle: number,
  coasting = true
): {charge: number; seconds: number} | null {
  const need = wheelNeed(f, angle, coasting);
  return need?.managed ? need : null;
}
/** The same with whether charged wheels manage it at all; null when something else turns the craft, or it has no wheels. */
function wheelNeed(
  f: Flight,
  angle: number,
  coasting = true
): {charge: number; seconds: number; managed: boolean; full: number} | null {
  if (!f.reactionEnabled) return null;
  const by = (wheels: number) => {
      const a = angularAcceleration(attitudeAuthority(f.parts, {fuel: f.fuel, wheels, rcs: f.rcsEnabled}));
      return Math.min(a.x, a.z);
    },
    acceleration = by(1),
    torque = f.parts.reduce(
      (sum, p) => sum + (p.reactionEnabled === false ? 0 : (spec(p).reactionTorque ?? 0)),
      0
    );
  if (!torque || !tooWeak(by(0))) return null;
  return {
    charge: turnCharge(angle, acceleration, torque, coasting),
    seconds: turnTimeLeft(angle, 0, acceleration, coasting),
    managed: !tooWeak(acceleration),
    full: torque / 1000
  };
}
interface Shortage {
  need: number;
  stored: number;
  made: number;
}
/** The charge that is missing for a turn of `angle` degrees with `wait` seconds to go; null while there is enough. */
function shortage(f: Flight, angle: number, wait: number): Shortage | null {
  const need = angle < 1 ? null : wheelNeed(f, angle);
  if (!need) return null;
  const {stored, capacity} = powerTotals(f.parts, f.charge),
    generation = f.telemetry.power?.generation ?? 0,
    made = generation * Math.max(need.seconds, Number.isFinite(wait) ? wait : 0);
  // Wheels too weak for this mass turn it slowly on any charge: only an empty store stops them.
  if (!need.managed) return batteryOut(f) && generation < TRICKLE ? {need: capacity, stored, made: 0} : null;
  // Flown to the ignition a turn takes up to an eighth more than told: the nose settles, and is held.
  const all = need.charge * 1.2 + need.full * HOLD_SECONDS;
  return all <= stored + made ? null : {need: all, stored, made};
}
/** Nothing in store: what the wheels get is what the panels make at this moment. */
export function batteryOut(f: Flight): boolean {
  const {stored, capacity} = powerTotals(f.parts, f.charge);
  return stored <= capacity * 0.002;
}
/**
 * The craft points, but its charge is not enough to keep it there for `seconds`: nothing in store, next to
 * nothing, or going fast enough to run out before. `settled`: the turn is long over, what goes now is the hold.
 */
export function holdRunsOut(f: Flight, seconds: number, settled: boolean): boolean {
  const need = wheelNeed(f, 1);
  if (!need) return false;
  const {stored} = powerTotals(f.parts, f.charge),
    generation = f.telemetry.power?.generation ?? 0,
    left = settled ? (attitudeReading(f)?.battery?.left ?? Infinity) : Infinity;
  return stored + generation * seconds < need.full * HOLD_SECONDS || left < seconds;
}
/** The wheels will not finish a turn of `angle` degrees with what is stored and made in `wait` seconds. */
export const wheelsFallShort = (f: Flight, angle: number, wait: number): boolean =>
  !!shortage(f, angle, wait);
/** Degrees between the thrust axis and a direction. */
export const degreesTo = (f: Pick<Flight, 'q'>, direction: T.Vector3): number =>
  new T.Vector3(0, 1, 0).applyQuaternion(f.q).angleTo(direction) * DEG;
/**
 * The charge does not cover the turn to `direction`, '' while it does: a warning, the burn may be started all
 * the same. `wait`: seconds until the ignition, in which the panels go on making what they make now.
 */
export function turnShortage(f: Flight, direction: T.Vector3, wait = 0): string {
  if (!direction.lengthSq()) return '';
  const short = turnNeed(f, 1) && shortage(f, degreesTo(f, direction), wait);
  return !short
    ? ''
    : '電力が足りない見込み：回頭と保持に約' +
        Math.ceil(short.need) +
        ' EC・残り' +
        Math.floor(short.stored) +
        ' EC' +
        (short.made >= 1 ? '・それまでの発電 約' + Math.floor(short.made) + ' EC' : '');
}
/** Nothing turns the craft, and it is not where it should point. */
const stranded = (r: AttitudeReading | null): boolean => r?.sas === 'power' && needsTurn(r);
/** What helps this craft now, in one line. */
export const powerWays = (f: Flight, touch: boolean): string =>
  attitudeWays(f)
    .slice(0, touch ? 1 : 2)
    .join(' · ') || '充電する手段がない';
/** The vessel automatic warp keeps on rails until its panels have made `need` EC. */
let charging: {flight: Flight; need: number} | null = null;
export interface PowerTrouble {
  phase: string;
  next: string;
}
/** What an autopilot that cannot turn its craft says instead of its phase; null while it can. */
export function powerTrouble(f: Flight, touch: boolean): PowerTrouble | null {
  const reading = attitudeReading(f);
  if (charging?.flight === f && reading?.sas === 'rails')
    return {
      phase: POWERLESS,
      next:
        '充電を待っています：回頭に約' +
        Math.ceil(charging.need) +
        ' EC・いま ' +
        Math.floor(powerTotals(f.parts, f.charge).stored) +
        ' EC'
    };
  return stranded(reading) ? {phase: POWERLESS, next: powerWays(f, touch)} : null;
}
/**
 * The wait of an autopilot before a burn, with the electricity in it: a craft that cannot turn is not warped
 * to an ignition it would miss. While its panels make something it may go on rails until the turn is paid for.
 */
export function waitForPower(f: Flight, phase: AutoWarpPhase | null): AutoWarpPhase | null {
  const reading = attitudeReading(f),
    generation = f.telemetry.power?.generation ?? 0;
  if (
    charging &&
    (charging.flight !== f ||
      !phase ||
      generation < TRICKLE ||
      powerTotals(f.parts, f.charge).stored >= charging.need ||
      (reading?.sas !== 'rails' && reading?.sas !== 'power'))
  )
    charging = null;
  // The automatic burn that turns the craft with its engine needs no charge for it.
  if (phase?.byThrust) {
    charging = null;
    return phase;
  }
  if (!phase || (!charging && !stranded(reading))) return phase;
  if (!charging && generation >= TRICKLE) {
    const {capacity} = powerTotals(f.parts, f.charge),
      need = turnNeed(f, reading?.error ?? 180)?.charge ?? capacity;
    // Some more than the turn: the attitude is held until the ignition, too.
    charging = {flight: f, need: Math.min(capacity * 0.9, need * 1.2 + 2)};
  }
  return charging
    ? {...phase, rails: '', physical: 0, hold: ''}
    : {...phase, coast: 0, physical: 0, hold: '電力切れ'};
}
