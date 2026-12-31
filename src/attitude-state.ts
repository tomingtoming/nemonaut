// What the SAS and the battery are doing, read from the flight for the HUD: whether the attitude is held,
// is being turned, cannot be held for want of electricity or of torque, how fast the craft turns, how much
// charge is left and for how long, and what would help this very craft. No DOM; steers nothing. The last
// reading of a vessel is remembered here, so the texts of the SAS button agree wherever they are written.
import * as T from 'three';
import {
  angularAcceleration,
  attitudeAuthority,
  tooWeak,
  turnCharge,
  turnTime,
  turnTimeLeft
} from './attitude-authority.js';
import {spec} from './catalog.js';
import {hangsFromChute} from './recovery.js';
import type {Flight, FlightPart} from './core.js';
import {noseOff} from './node-timing.js';
import {formatDuration} from './orbit-plan.js';
import type {Prompt} from './flight-prompt.js';
import {powerTotals} from './power.js';
import {motorDemand, motorsHeld, RESERVE} from './electric-motor.js';
import {powerReport} from './power-report.js';
import type {SpeedMode} from './speed-frame.js';
import {bodyAir} from './planet.js';
import {flightGrip, UNSTABLE} from './aero-stability.js';
import {instrumentForward} from './command-frame.js';
import {noseRate, pushText, thrustTurn, TURN_EARLIEST, turnWithin} from './thrust-turn.js';
import {surfaceAngularVelocity, surfaceRelativeVelocity} from './surface-frame.js';
import {inAirAsAircraft, steering, steeringError, type Steering} from './steered-attitude.js';
const DEG = 180 / Math.PI;
/**
 * off; manual: the player's keys steer; rails: fast time holds every attitude; power: the wheels have no
 * electricity and nothing else steers; thrust: they have none, and the swivelling engine steers; weak: the torque is too small for this mass (attitude-authority.ts);
 * turning: on its way; holding.
 */
export type SasState = 'off' | 'manual' | 'rails' | 'power' | 'thrust' | 'weak' | 'turning' | 'holding';
export interface BatteryReading {
  stored: number;
  capacity: number;
  /** Net EC/s, smoothed over a few seconds; what the store really gained or lost. */
  rate: number;
  /** Seconds until it is empty at that rate; null while it is not falling. */
  left: number | null;
  /** Nothing in store and the wheels got less than they asked for. */
  empty: boolean;
  /** Below a fifth, or empty within two minutes. */
  low: boolean;
  /** Falling fast enough to say why (drainText): while there is still time to do something about it. */
  draining: boolean;
}
export interface AttitudeReading {
  sas: SasState;
  /** Degrees off the attitude the SAS steers to; null with the SAS off. */
  error: number | null;
  /** The attitude it holds is a fixed one and the air pushes against it: a deviation is not a turn. */
  pushed: boolean;
  /** Rotation, °/s, against the turning ground while standing on it. */
  rate: number;
  /** How much of that moves the nose: without the rotation about the length. */
  noseRate: number;
  /** Null: the craft has neither a battery nor anything that uses one. */
  battery: BatteryReading | null;
  /** Seconds the SAS needs for a 90° turn with the torque there is now; null when it was not worked out. */
  turn: number | null;
  /** Seconds until the turn under way comes to rest; null while there is none, or it does not. */
  arrival: number | null;
  /** The charge ends before that turn does. */
  runsOut: boolean;
  /** A rocket whose controls have lost the nose to the air: it turns over (aero-stability.ts). */
  losing: boolean;
}
export interface AttitudeContext {
  /** An attitude key is held. */
  manual: boolean;
  /** Fast time above 50×: attitudes are fixed. */
  rails: boolean;
}
interface Memory {
  reading: AttitudeReading;
  time: number;
  stored: number;
  parts: unknown;
  /** Flight time since which the craft has been unsettled. */
  unsettledAt: number | null;
  /** Degrees between the nose and the flight through the air at that time; null out of the air. */
  flowAngle: number | null;
}
const memories = new WeakMap<object, Memory>();
const wheel = (p: FlightPart) => !!spec(p).reactionTorque && p.reactionEnabled !== false;
/**
 * Seconds over which the battery's rate is smoothed: a turn uses the full power, none and half of it one after
 * the other, and what is told is how long the charge lasts, not how long it would at this moment's use.
 */
const RATE_TIME = 10,
  /** Seconds before the charge runs out at which the screen says what uses it. */
  DRAIN_WARNING = 300;
function battery(f: Flight, known: Memory | undefined): BatteryReading | null {
  const {stored, capacity} = powerTotals(f.parts, f.charge),
    uses = f.parts.some(wheel);
  if (!capacity && !uses) return null;
  const elapsed = known && known.parts === f.parts ? f.universalTime - known.time : 0,
    before = known?.reading.battery ?? null,
    now = f.telemetry.power?.net ?? 0;
  // The difference of two samples, not the solver's momentary balance: the wheels' demand flickers.
  let rate = before && known?.parts === f.parts ? before.rate : now;
  if (known && elapsed > 0) {
    const measured = (stored - known.stored) / elapsed;
    rate += (measured - rate) * (1 - Math.exp(-elapsed / RATE_TIME));
  }
  if (Math.abs(rate) < 0.005) rate = 0;
  const share = capacity ? stored / capacity : 0,
    // Out until there is a little in store again: at the edge it would flicker with every sample.
    empty = capacity ? share < (before?.empty ? 0.02 : 0.002) : (f.telemetry.power?.ratio ?? 1) < 0.99,
    // Electric propellers leave the last of it; once they live on what is made there is no end to tell.
    kept = motorDemand(f.engineThrust) > 0 ? RESERVE * capacity : 0,
    left =
      rate < 0 && stored > kept && !(kept && motorsHeld(f.engineThrust)) ? (stored - kept) / -rate : null;
  // Once low it stays so until the charge lasts clearly longer.
  const low = share < 0.2 || (left !== null && left < (before?.low ? 240 : 120));
  return {
    stored,
    capacity,
    rate,
    left,
    empty,
    low,
    // Once said it stays until the charge lasts clearly longer: the wheels' demand comes and goes.
    draining: empty || (left !== null && (low || left < (before?.draining ? 480 : DRAIN_WARNING)))
  };
}
/** The nose off the flight from which a runaway is called one, and below which it is over (degrees), and the rate (°/s). */
const LOST_FROM = 10,
  LOST_UNTIL = 8,
  LOST_RATE = 10;
/**
 * Whether the air turns the climbing craft over: it is further off its flight than any steering needs, goes on
 * that way, and the air pushes harder than the SAS answers. Said until the nose is back or the air is thin.
 */
function losesNose(
  f: Flight,
  known: Memory | undefined,
  grounded: boolean
): {now: boolean; angle: number | null} {
  const was = known?.reading.losing ?? false,
    speed = f.telemetry.surfaceSpeed ?? 0;
  if (grounded || !f.rocketAxes || !f.orbit?.body.atmosphereTop || speed < 30)
    return {now: false, angle: null};
  const angle =
    instrumentForward(true, f.instrumentRotation)
      .applyQuaternion(f.q)
      .angleTo(surfaceRelativeVelocity(f.pos, f.vel, f.universalTime)) * DEG;
  // Tumbling, the nose passes its flight again and again: it is back when it stays there.
  if (was ? angle < LOST_UNTIL && noseRate(f) < LOST_RATE : angle < LOST_FROM || f.orbit.vertical <= 0)
    return {now: false, angle};
  const grip = flightGrip(f);
  if (!grip || (was && f.orbit.vertical < 0 && f.throttle === 0)) return {now: false, angle};
  // A capsule that comes home blunt end first, or a craft with its engine off, is not steered into its flight.
  return {
    now:
      was ||
      // Between two stages nothing steers for a moment: that is no loss yet.
      ((f.telemetry.engineForce?.length() ?? 0) > 1 &&
        grip.share > UNSTABLE &&
        known?.flowAngle != null &&
        angle > known.flowAngle),
    angle
  };
}
/** An aircraft in the air steers with its surfaces: the wheels' torque says nothing about it. */
export {inAirAsAircraft};
/** Reads the flight (four times a second) and remembers the reading. */
export function readAttitude(f: Flight, {manual, rails}: AttitudeContext): AttitudeReading {
  const known = memories.get(f),
    grounded = f.landed || !!f.telemetry.groundContact,
    rate = (grounded ? f.omega.clone().sub(surfaceAngularVelocity()) : f.omega).length() * DEG,
    // Kept on a direction by numbers the angle is to that direction, not to what the SAS is told meanwhile.
    error = f.sas && f.holdQ ? (steeringError(f) ?? f.q.angleTo(f.holdQ) * DEG) : null,
    charge = battery(f, known),
    held = known?.reading.sas === 'holding',
    settled = (error ?? 0) < (held ? 5 : 2) && rate < (held ? 1 : 0.3),
    unsettledAt = settled || manual || rails ? null : (known?.unsettledAt ?? f.universalTime);
  let sas: SasState = !f.sas ? 'off' : rails ? 'rails' : manual ? 'manual' : settled ? 'holding' : 'turning',
    turn: number | null = null,
    arrival: number | null = null,
    runsOut = false;
  // Fins hold a rocket in dense air, and the ground holds any craft that stands on it.
  const density = f.orbit ? bodyAir(f.orbit.body, f.orbit.altitude).density : 0,
    air = (density * (f.telemetry.surfaceSpeed ?? 0) ** 2) / 2,
    judged = f.sas && !rails && !manual && !inAirAsAircraft(f) && !grounded && air < 50;
  if (judged && (sas === 'turning' || charge?.empty)) {
    // Only the axes that have to move, by the angle still to go and the angle turned in a second: a
    // rocket is always quick about its length.
    const rates = f.omega.clone().applyQuaternion(f.q.clone().invert()),
      off = f.holdQ ? f.q.clone().invert().multiply(f.holdQ) : new T.Quaternion(),
      moves = [
        2 * Math.abs(off.x) + Math.abs(rates.x),
        2 * Math.abs(off.y) + Math.abs(rates.y),
        2 * Math.abs(off.z) + Math.abs(rates.z)
      ],
      axes = ([0, 1, 2] as const).filter(i => moves[i] >= Math.max(...moves) * 0.3),
      by = (wheels: number) => {
        const a = angularAcceleration(
          attitudeAuthority(f.parts, {
            fuel: f.fuel,
            thrust: f.engineThrust,
            wheels: f.reactionEnabled ? wheels : 0,
            rcs: f.rcsEnabled
          })
        );
        return Math.min(...axes.map(i => a.getComponent(i)));
      },
      // With an empty store the wheels turn on what the panels make at this moment.
      full = f.parts.reduce((sum, p) => sum + (wheel(p) ? (spec(p).reactionTorque ?? 0) : 0), 0) / 1000,
      supplied = charge?.empty && full ? Math.min(1, (f.telemetry.power?.generation ?? 0) / full) : 1;
    // An engine that swivels turns the nose, not the craft about its length: that rotation is no reason to
    // say that it does not steer.
    const steers = (): boolean => {
      if (!(f.throttle > 0) || !f.rocketAxes) return false;
      const a = angularAcceleration(
        attitudeAuthority(f.parts, {fuel: f.fuel, thrust: f.engineThrust, wheels: 0})
      );
      return !tooWeak(Math.min(a.x, a.z));
    };
    if (charge?.empty && f.reactionEnabled && full && steers()) sas = 'thrust';
    else if (charge?.empty && f.reactionEnabled && full && tooWeak(by(supplied))) sas = 'power';
    else if (sas === 'turning') {
      const acceleration = by(supplied);
      turn = turnTime(acceleration);
      if (tooWeak(acceleration) && f.universalTime - (unsettledAt ?? f.universalTime) > 3) sas = 'weak';
      else {
        const axis = new T.Vector3(off.x, off.y, off.z).multiplyScalar(off.w < 0 ? -1 : 1).normalize();
        arrival = turnTimeLeft(error ?? 0, rates.dot(axis) * DEG, acceleration);
        // What the rest of the turn costs against what is left and comes in meanwhile. The estimate is within
        // a third of the turns flown, mostly too high: with a fifth missing nothing is said yet.
        if (charge && f.reactionEnabled && full && (error ?? 0) >= 2 && tooWeak(by(0))) {
          const rest =
            turnCharge(error ?? 0, acceleration, full * 1000) *
            Math.min(1, arrival / turnTimeLeft(error ?? 0, 0, acceleration));
          runsOut =
            rest * (known?.reading.runsOut ? 0.9 : 0.8) >
            charge.stored + (f.telemetry.power?.generation ?? 0) * arrival;
        }
      }
    }
  }
  const losing = losesNose(f, known, grounded),
    pushed = sas === 'turning' && f.sasMode === 'hold' && !grounded && air >= 50,
    reading = {
      sas,
      error,
      pushed,
      rate,
      noseRate: noseRate(f),
      battery: charge,
      turn,
      arrival,
      runsOut,
      losing: losing.now
    };
  memories.set(f, {
    reading,
    time: f.universalTime,
    stored: charge?.stored ?? 0,
    parts: f.parts,
    unsettledAt,
    flowAngle: losing.angle
  });
  return reading;
}
/** The last reading of this vessel; null before the first. */
export const attitudeReading = (f: object): AttitudeReading | null => memories.get(f)?.reading ?? null;
/** The words of the SAS button: on or off, or why it does nothing although it is on. */
export function sasCaption(f: {sas: boolean}): string {
  const sas = f.sas ? attitudeReading(f)?.sas : 'off';
  return sas === 'power'
    ? 'SAS 電力不足'
    : sas === 'weak'
      ? 'SAS トルク不足'
      : 'SAS ' + (f.sas ? 'ON' : 'OFF');
}
export const sasFails = (r: AttitudeReading | null): boolean => r?.sas === 'power' || r?.sas === 'weak';
const DIRECTIONS: Record<string, string> = {
  hold: '保持',
  prograde: '順行',
  retrograde: '逆行',
  radial: '天頂',
  antiradial: '天底',
  normal: '軌道＋',
  antinormal: '軌道−',
  maneuver: '噴射',
  target: '目標',
  relativeRetrograde: '相対逆行',
  dock: 'ポート'
};
const FRAMED: Record<'surface' | 'orbit', Record<string, string>> = {
  surface: {prograde: '対地順行', retrograde: '対地逆行'},
  orbit: {prograde: '軌道順行', retrograde: '軌道逆行'}
};
/**
 * The name of an SAS direction. Prograde and retrograde follow the flight's ground or orbit frame; while the
 * speed readout and the ball show the velocity against the target, the name says which frame that is.
 */
export function sasDirectionName(
  mode: string,
  shown: SpeedMode,
  frame: 'surface' | 'orbit' = 'orbit'
): string {
  return (shown === 'target' && FRAMED[frame][mode]) || (DIRECTIONS[mode] ?? mode);
}
const degrees = (v: number, digits: number): string =>
  String(Math.round(Math.abs(v))).padStart(digits, '0') + '°';
/** A direction the SAS is kept on by numbers, e.g. 'HDG 090° PIT +45° ROL 0°', or by its name. */
export function steeringName({mode, heading, pitch, roll}: Steering): string {
  if (mode !== 'surface') return STEERED[mode];
  return (
    'HDG ' +
    degrees(Math.round(heading) % 360, 3) +
    ' PIT ' +
    signed(pitch) +
    (roll === null ? '' : ' ROL ' + signed(roll))
  );
}
/** The same where there is little room: 'H090° P+45° R0°'. */
export const steeringShort = (s: Steering): string =>
  steeringName(s).replace('HDG ', 'H').replace('PIT ', 'P').replace('ROL ', 'R');
const signed = (v: number): string => (Math.round(v) ? (v < 0 ? '−' : '+') : '') + degrees(v, 1);
const STEERED: Record<Exclude<Steering['mode'], 'surface'>, string> = {
  horizontal: '水平逆行',
  antitarget: '反目標',
  relativePrograde: '相対順行',
  towards: '目標'
};
/**
 * The state of an SAS kept on such a direction: like any other's, but a key only interrupts it, and in the
 * air it may never get there.
 */
export function steeredStateText(f: Flight, reading: AttitudeReading): string {
  if (f.landed || f.telemetry.groundContact) return '離れたら向ける';
  if (reading.sas === 'manual') return '手動（離すと戻る）';
  if (reading.sas === 'rails') return '姿勢固定（後で向ける）';
  if (reading.pushed && reading.noseRate < 0.7 && (reading.error ?? 0) >= 2)
    return '空気で ずれ ' + Math.round(reading.error ?? 0) + '°';
  // Without electricity the angle that is left stands beside the reason, as for any direction of the player's.
  return sasStateText(reading, reading.pushed);
}
/** °/s of the nose above which a craft in the air is not called held. */
export const STILL_TURNING = 3;
/** The state in words, with how far off the nose is while it is on its way. `guided`: an autopilot moves the attitude it holds. */
export function sasStateText(
  {sas, error, pushed, arrival, runsOut, losing, noseRate}: AttitudeReading,
  guided = false
): string {
  if (losing && sas !== 'off' && sas !== 'rails') return '舵が負けて回転中';
  // Let go in the middle of a turn: held is what stands still.
  if (pushed && !guided && noseRate >= STILL_TURNING) return '回転を止めています';
  // An autopilot that waits without electricity steers nothing: the angle to what the SAS once held says nothing.
  if (guided && sas === 'power') return '電力切れ';
  // Short: beside it stands the direction it turns to.
  if (runsOut && error !== null) return error.toFixed(1) + '° · 途中で電力切れ';
  const off = error === null ? '' : ' ' + error.toFixed(1) + '°',
    // Under a few seconds, or a turn that follows a moving direction, the angle says enough.
    until =
      // A turn the charge does not cover has no end to count to.
      sas === 'turning' && !pushed && (error ?? 0) >= 2 && arrival !== null && arrival < LONGEST
        ? ' · あと ' + (arrival < 99.5 ? Math.round(arrival) + '秒' : formatDuration(arrival))
        : '';
  return sas === 'off'
    ? 'OFF'
    : sas === 'manual'
      ? '手動操縦中'
      : sas === 'rails'
        ? '姿勢固定'
        : sas === 'holding'
          ? '保持中'
          : pushed && !guided && error !== null
            ? (error > 15 ? '大きなずれ（' : '保持（ずれ ') + Math.round(error) + '°）'
            : (sas === 'power'
                ? '電力切れ'
                : sas === 'thrust'
                  ? '噴射で操舵中'
                  : sas === 'weak'
                    ? 'トルク不足'
                    : '回頭中') +
              off +
              until;
}
/** Longest wait worth a number: beyond it the craft counts as one that does not stop. */
const LONGEST = 3600;
/** Rocket engines that swivel, are lit and have propellant, with the throttle closed: a push from them steers. */
const pushSteers = (f: Flight): boolean =>
  f.throttle === 0 &&
  f.parts.some(
    p =>
      spec(p).gimbal &&
      p.gimbalEnabled !== false &&
      f.active.has(p.id) &&
      !!f.networks.network.get(p.id)?.tanks.some(t => (f.fuel.get(t.id) ?? 0) > 0.001)
  );
const rcsReady = (f: Flight): boolean =>
  !f.rcsEnabled &&
  f.parts.some(p => spec(p).rcsThrust && p.fuelEnabled !== false && (f.fuel.get(p.id) ?? 0) > 0);
const PUSH = '弱い噴射';
/** The nose is off where the SAS points it, or on its way out of there: there is something to turn. */
export const needsTurn = (r: AttitudeReading | null): boolean =>
  (r?.error ?? 0) > 2 || (r?.noseRate ?? 0) > 0.3;
/** The way of a weak burn, with its cost and, for a plan, its time: long before the ignition it moves the orbit under it. */
function pushWay(f: Flight): string {
  const planned = f.maneuver && !f.maneuver.complete ? f.maneuver : null,
    angle = (planned && noseOff(f)) ?? attitudeReading(f)?.error ?? 90,
    turn = pushSteers(f) ? thrustTurn(f, angle, turnWithin(TURN_EARLIEST)) : null,
    space = (f.orbit?.altitude ?? 0) > (f.orbit?.body.atmosphereTop ?? 0);
  if (!turn) return '';
  const cost = PUSH + pushText(turn);
  return !space
    ? PUSH + 'でも回せる'
    : planned && planned.universalTime - f.universalTime > TURN_EARLIEST + 10
      ? '点火の直前（60秒前から）に' + cost + 'で回せる'
      : cost + 'で回せる' + (planned ? '' : '（軌道も少し変わる）');
}
/**
 * What helps when the SAS cannot turn the craft, from what is aboard and works now, the best first: RCS with
 * propellant, sunlight on the panels, a lit engine that steers. Empty: nothing does. `power`: for want of
 * electricity rather than of torque.
 */
export function attitudeWays(f: Flight, power = true): string[] {
  const reading = attitudeReading(f),
    turn = reading?.turn ?? Infinity,
    sun = power ? powerReport(f).sun : 'none';
  return [
    rcsReady(f) ? 'RCSを入れて向きを保つ' : '',
    sun === 'shadow' && (f.orbit?.periapsis ?? 0) > (f.orbit?.body.atmosphereTop ?? 0)
      ? '日なたに出るまで時間加速で待つと充電'
      : sun === 'lit'
        ? '充電されるまで待つ'
        : !power && turn < LONGEST && (reading?.battery?.left ?? Infinity) > turn
          ? 'そのまま待てば向く'
          : '',
    pushWay(f),
    sun === 'edge' ? 'パネルが太陽を向けば充電' : '',
    sun === 'folded' ? '太陽翼をひらいて充電' : ''
  ].filter(Boolean);
}
/** The hint about an SAS that cannot hold the craft: why, and what helps. Null while the SAS does its work. */
export function attitudeHelp(f: Flight, touch: boolean): (Prompt & {level: 'warn'}) | null {
  // Under a parachute it hangs as it hangs: neither the SAS nor the battery matters.
  if (hangsFromChute(f)) return null;
  const reading = attitudeReading(f);
  // Flown out of a full turn-over with four finless stacks and Surveyor: upright by the SAS at half thrust all
  // five were righted within 8 to 35 s, though the shortest and Surveyor were lost again later; at full thrust
  // four were; with the engine off all five fell to the ground.
  // (Without thrust none of it can be done.)
  if (reading?.losing && f.lastThrust > 0)
    return {
      key: '',
      text: touch
        ? '舵が空気に負けた：SAS「天頂」・推力は半分（切らない）'
        : '舵が空気に負けています：SAS「天頂」・推力は半分くらいに（エンジンは切らない）',
      level: 'warn'
    };
  if (reading?.runsOut)
    return {
      key: '',
      text: ['電力が足りず途中で止まります', attitudeWays(f)[0] ?? ''].filter(Boolean).join('：'),
      level: 'warn'
    };
  if (!reading || !sasFails(reading) || (reading.sas === 'power' && !needsTurn(reading))) return null;
  const power = reading.sas === 'power',
    turn = reading.turn ?? Infinity,
    reached = turn < LONGEST ? '（90°回すのに ' + formatDuration(turn) + '）' : '',
    planned = !!f.maneuver && !f.maneuver.complete,
    ways = attitudeWays(f, power),
    // A phone has room for the cause in a word and the first way.
    cause = touch
      ? power
        ? '電力切れ'
        : 'トルク不足'
      : power
        ? '電力切れでSASが効かない'
        : f.reactionEnabled && f.parts.some(wheel)
          ? 'この重さを止めるにはトルクが足りない' + reached
          : 'ホイールが働いていないのでSASが効かない',
    none = power ? '充電する手段がない' : 'SASでは止めきれない';
  return {
    // Only a way without a price is put on a key; a push is one while nothing else helps and no plan waits.
    key: rcsReady(f)
      ? touch
        ? 'RCS'
        : 'R'
      : ways[0]?.startsWith(PUSH) && !planned
        ? touch
          ? '推力'
          : 'Shift'
        : '',
    text: cause + '：' + (ways.length ? ways.slice(0, touch ? 1 : 2).join(' · ') : none),
    level: 'warn'
  };
}
/** The battery's line: how long it lasts while it drains, else what it gains. */
export function batteryRateText({rate, left, empty, stored, capacity}: BatteryReading): string {
  if (empty) return rate > 0 ? '充電中' : '残量なし';
  if (left !== null && left < LONGEST) return '空まで ' + formatDuration(left);
  if (rate > 0 && stored < capacity * 0.999) return '+' + rate.toFixed(rate < 10 ? 2 : 1) + '/s';
  return rate < 0 ? '−' + (-rate).toFixed(2) + '/s' : '±0/s';
}
