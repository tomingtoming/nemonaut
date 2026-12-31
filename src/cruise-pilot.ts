// Cruise guidance using the existing actuators. Takeoff and landing are separate modes.
// Uses the existing SAS and throttle; never changes physical pose or velocity.
import * as T from 'three';
import {bodyUp, bodyAltitude, bodyGravity, referenceBody} from './celestial.js';
import {compassFrame, compassHeading} from './navigation.js';
import {surfaceRelativeVelocity} from './surface-frame.js';
import {atmosphere, bodyAir} from './planet.js';
import {spec} from './catalog.js';
import {partRotation, controlDeflection, type ControlPart} from './aero.js';
import {
  fuelNetworks,
  engineMaxThrust,
  solidBurning,
  SOLID_BURNING,
  type ResourcePart,
  type EngineSet
} from './resources.js';
import {centerOfMass} from './center-of-mass.js';
import {isElectric, RESERVE} from './electric-motor.js';
import {powerTotals} from './power.js';
const clamp = T.MathUtils.clamp,
  rad = Math.PI / 180;
export type CruiseSettingsInput = {
  speed: number;
  altitude: number;
  heading: number;
  mode?: string;
  vertical?: number;
};
export interface CruiseSettings {
  speed: number;
  altitude: number;
  heading: number;
  mode: string;
  vertical: number;
}
export type CruisePart = ControlPart & ResourcePart;
export interface CruiseStats {
  mass: number;
  com: T.Vector3;
  aero: {weight: number};
}
export interface CruiseFlight {
  pos: T.Vector3;
  vel: T.Vector3;
  q: T.Quaternion;
  universalTime: number;
  stats: CruiseStats;
  parts: CruisePart[];
  crashed?: boolean;
  rocketAxes?: boolean;
  started?: boolean;
  telemetry: {contacts?: number; power?: {generation: number}};
  charge: ReadonlyMap<string, number>;
  fuel: ReadonlyMap<string, number>;
  active: EngineSet;
  vesselId: string;
  sas: boolean;
  sasMode: string;
  trim: number;
  throttle: number;
  holdQ?: T.Quaternion;
}
export interface CruisePrevious {
  sas: boolean;
  sasMode: string;
  trim: number;
}
export interface CruiseTelemetry {
  height: number;
  speed: number;
  vertical: number;
  heading: number;
  pitch: number;
  bank: number;
  throttle: number;
  liftAngle: number;
  liftMargin: number;
}
/** The slowest flight (m/s) it is meant for. */
export const SLOWEST = 11;
export function cruiseSettings(
  value: Partial<CruiseSettingsInput> | null | undefined,
  lowest = 300
): CruiseSettings {
  if (!value) throw Error('巡航目標の範囲を確認してください');
  const {speed, altitude, heading} = value;
  if (
    !['altitude', 'vertical'].includes(value.mode ?? 'altitude') ||
    typeof speed !== 'number' ||
    typeof altitude !== 'number' ||
    typeof heading !== 'number' ||
    !Number.isFinite(speed) ||
    !Number.isFinite(altitude) ||
    !Number.isFinite(heading) ||
    speed < SLOWEST ||
    speed > 350 ||
    altitude < lowest ||
    altitude > 15000 ||
    heading < 0 ||
    heading >= 360 ||
    !Number.isFinite(value.vertical ?? 0) ||
    Math.abs(value.vertical ?? 0) > 10
  )
    throw Error('巡航目標の範囲を確認してください');
  return {speed, altitude, heading, mode: value.mode ?? 'altitude', vertical: value.vertical ?? 0};
}
// Conservative pre-stall estimate at the requested altitude, including a
// 20-degree bank. This is an admission check, not a certified stall speed.
/** The slowest the cruise pilot flies at a height: the wing at 12° in a 20° bank. */
export function minimumCruiseSpeed(
  f: Pick<CruiseFlight, 'pos' | 'universalTime' | 'stats'>,
  height: number
): number {
  const density = atmosphere(height).density,
    area = f.stats.aero.weight;
  return Math.sqrt(
    (2 * f.stats.mass * bodyGravity(f.pos, f.universalTime).length()) /
      (density * area * 4.5 * (12 * rad) * Math.cos(20 * rad))
  );
}
/** The speed (m/s) from which it may take over: 40, or less for a craft whose wing carries it well below that. */
export const slowestCruise = (f: Pick<CruiseFlight, 'pos' | 'universalTime' | 'stats'>): number =>
  Math.round(clamp(minimumCruiseSpeed(f, bodyAltitude(f.pos, f.universalTime)), SLOWEST, 40));
export function cruiseTargetReadiness(
  f: Pick<CruiseFlight, 'pos' | 'universalTime' | 'stats'>,
  target: {speed: number; altitude: number; mode?: string; heading?: number | null; vertical?: number}
): string | null {
  const height = Math.max(
    bodyAltitude(f.pos, f.universalTime),
    target.mode === 'vertical' ? 0 : target.altitude
  );
  const minimum = minimumCruiseSpeed(f, height);
  return !Number.isFinite(minimum) || target.speed < minimum
    ? '巡航速度不足 · 目安 ' +
        (Number.isFinite(minimum) ? Math.ceil(minimum) + ' m/s以上' : '大気・翼面積を確認')
    : null;
}
export function hasCruiseHardware(f: CruiseFlight): boolean {
  return !f.crashed && !f.rocketAxes && f.parts.some(p => spec(p).control) && f.stats.aero.weight > 0;
}
export function cruiseAuthority(f: CruiseFlight | null | undefined): string | null {
  if (!f || !hasCruiseHardware(f)) return '前方操縦・指令部品・揚力を生む翼が必要';
  // Cruise, take-off, landing and runway return all set the throttle: not over a burning solid.
  if (solidBurning(f)) return SOLID_BURNING;
  if (
    !['pitch', 'roll'].every(name =>
      f.parts.some(
        p => spec(p).controlAxis && Math.abs(controlDeflection(p, f.stats.com, {[name]: 1})) > 1e-6
      )
    )
  )
    return '昇降舵・補助翼の制御が必要';
  return null;
}
/** `floor` (m) is the lowest altitude to take over at: 300 m, or less for a departure levelling off just below a 300 m target. */
export function cruiseReadiness(f: CruiseFlight, floor = 300): string | null {
  const authority = cruiseAuthority(f);
  if (authority) return authority;
  const up = bodyUp(f.pos, f.universalTime),
    forward = new T.Vector3(0, 0, 1).applyQuaternion(f.q),
    top = new T.Vector3(0, 1, 0).applyQuaternion(f.q);
  if (referenceBody(f.pos, f.universalTime).id !== 'planet') return '大気圏内の巡航用';
  if (!f.started || f.telemetry.contacts || bodyAltitude(f.pos, f.universalTime) < floor)
    return `離陸後、高度${floor} m以上で開始`;
  const v = surfaceRelativeVelocity(f.pos, f.vel, f.universalTime),
    vertical = v.dot(up),
    pitch = Math.asin(clamp(forward.dot(up), -1, 1)) / rad;
  // What is wrong, how much, and what to do about it.
  const least = slowestCruise(f);
  if (v.length() < least)
    return `遅すぎます（${Math.round(v.length())} m/s）。${least} m/s 以上に加速してから、もう一度押してください`;
  if (vertical > 15)
    return `上昇が速すぎます（毎秒 ${Math.round(vertical)} m）。機首を水平近くまで下げ、毎秒 15 m 以内になったら、もう一度押してください`;
  if (vertical < -15)
    return `降下が速すぎます（毎秒 ${Math.round(-vertical)} m）。機首を起こし、毎秒 15 m 以内になったら、もう一度押してください`;
  if (top.dot(up) < 0.75) return '機体が傾きすぎています。翼を水平に戻してから、もう一度押してください';
  if (pitch < -10 || pitch > 30)
    return `機首の向きが急です（${Math.round(pitch)}°）。水平近くに戻してから、もう一度押してください`;
  return cruisePropulsion(f);
}
/**
 * The thrust the autopilots fly with: the lit air-breathing engines still on the vessel. An engine stopped
 * or started by hand, failed or broken away changes it, and the aircraft autopilots stop on that change.
 */
export function thrustSignature(f: Pick<CruiseFlight, 'parts' | 'active'>): string {
  return f.parts
    .filter(p => spec(p).thrustMedium === 'air' && f.active.has(p.id))
    .map(p => p.id)
    .sort()
    .join(',');
}
/** Whether there is electricity for its propellers: something in store over what is kept back, or something that makes it. */
function hasPower(f: CruiseFlight): boolean {
  const {stored, capacity} = powerTotals(f.parts, f.charge);
  return stored > RESERVE * capacity || (f.telemetry.power?.generation ?? 0) > 1;
}
export function cruisePropulsion(f: CruiseFlight): string | null {
  let thrust = 0,
    forward = 0;
  let unpowered = false;
  for (const group of fuelNetworks(f.parts).groups) {
    const fed = group.tanks.some(t => (f.fuel.get(t.id) || 0) > 0),
      motors = group.parts.filter(p => isElectric(p) && f.active.has(p.id)),
      powered = motors.length > 0 && hasPower(f);
    unpowered ||= motors.length > 0 && !powered;
    for (const p of [...(fed ? group.engines : []), ...(powered ? motors : [])]) {
      if (spec(p).thrustMedium !== 'air' || !f.active.has(p.id)) continue;
      const force = engineMaxThrust(p);
      thrust += force;
      forward += force * new T.Vector3(0, 1, 0).applyQuaternion(partRotation(p)).z;
    }
  }
  if (!thrust)
    return unpowered
      ? '電動プロペラに電気が足りません'
      : f.parts.some(isElectric)
        ? '電動プロペラが止まっています。先に点火してください'
        : '点火済みの航空エンジンと燃料供給が必要';
  if (forward <= thrust * 1e-8) return '機体の前方へ推力を出すエンジン配置が必要';
  return null;
}
export class CruisePilot {
  declare duration: number;
  declare elapsed: number;
  declare faultMessage: string | undefined;
  declare owner: string;
  declare pitchBias: number;
  declare powerBias: number;
  declare previous: CruisePrevious;
  declare reason: string | undefined;
  declare running: boolean;
  declare settled: number;
  declare status: string;
  declare target: CruiseSettings;
  declare telemetry: CruiseTelemetry | undefined;
  /** The lowest height (m) it may be told: 300, or less on the circuit of a slow craft (slow-approach.ts). */
  lowest = 300;
  /** The bank (rad) the way itself asks for, over what the heading asks: a turn flown along a circle. */
  lean = 0;
  constructor(f: CruiseFlight, settings: CruiseSettingsInput = {speed: 90, altitude: 1000, heading: 90}) {
    const {speed, altitude, heading, mode, vertical} = cruiseSettings(settings);
    if (!f.parts.length || !(f.stats.mass > 0)) throw Error('Empty aircraft');
    this.target = {speed, altitude, heading, mode, vertical};
    this.owner = f.vesselId;
    this.running = true;
    this.status = '捕捉中';
    this.duration = 0;
    this.settled = 0;
    // Given back, the craft holds its attitude: a direction followed before does not come back.
    this.previous = {sas: f.sas, sasMode: 'hold', trim: f.trim};
    this.pitchBias = 0;
    this.powerBias = f.throttle;
    this.elapsed = 0.1;
  }
  stop(f: CruiseFlight, reason = 'manual'): void {
    this.running = false;
    this.reason = reason;
    if (f.vesselId === this.owner) {
      Object.assign(f, this.previous);
      f.holdQ = f.q.clone();
      if (reason === 'fault') f.throttle = 0;
    }
  }
  update(f: CruiseFlight, dt: number, {manual = false}: {manual?: boolean} = {}): void {
    if (!this.running) return;
    if (f.vesselId !== this.owner) {
      this.running = false;
      this.reason = 'vessel changed';
      return;
    }
    if (manual) {
      this.stop(f);
      return;
    }
    if (!Number.isFinite(dt) || dt < 0 || f.crashed) {
      this.stop(f, 'fault');
      return;
    }
    if (dt === 0) return;
    // Cruise starts in the air (cruiseReadiness): touching the ground means it is no longer flying.
    if (f.telemetry.contacts) {
      this.stop(f, 'fault');
      this.faultMessage = '飛行中に接地しました';
      return;
    }
    const authority = cruiseAuthority(f) || cruisePropulsion(f);
    if (authority) {
      this.stop(f, 'fault');
      this.faultMessage = authority;
      return;
    }
    this.elapsed += dt;
    if (this.elapsed < 0.1) return;
    const elapsed = Math.min(this.elapsed, 0.2);
    this.elapsed = 0;
    const center = centerOfMass(f);
    const up = bodyUp(center, f.universalTime),
      frame = compassFrame(center, f.universalTime);
    if (!frame) {
      this.stop(f, 'fault');
      return;
    }
    const v = surfaceRelativeVelocity(center, f.vel, f.universalTime),
      speed = v.length(),
      vertical = v.dot(up);
    const height = bodyAltitude(center, f.universalTime),
      wanted =
        this.target.mode === 'vertical'
          ? this.target.vertical
          : clamp((this.target.altitude - height) * 0.08, -5, 5),
      // What electricity pulls is slow, and has less and less to spare toward evening: it keeps its speed and gives up
      // height for it.
      slow = f.parts.some(isElectric) ? 1.31 * minimumCruiseSpeed(f, height) : 0,
      // Down again it goes no faster than its wing bears: a glider told to lose 5 m a second would dive.
      desiredVertical = slow
        ? Math.min(
            Math.max(wanted, Math.min(0, 0.5 * (speed - 1.2 * Math.max(slow, this.target.speed)))),
            0.5 * (speed - 0.88 * slow)
          )
        : wanted;
    try {
      cruiseSettings(this.target, this.lowest);
    } catch {
      this.stop(f, 'fault');
      return;
    }
    if (![height, speed, vertical].every(Number.isFinite)) {
      this.stop(f, 'fault');
      return;
    }
    const error = desiredVertical - vertical;
    const currentHeading = compassHeading(
      new T.Vector3(0, 0, 1).applyQuaternion(f.q),
      center,
      f.universalTime
    );
    if (currentHeading === null) {
      this.stop(f, 'fault');
      return;
    }
    const headingError = ((this.target.heading - currentHeading + 540) % 360) - 180;
    // (The slower it flies, the faster a bank turns it.)
    const bank =
      clamp(headingError * 0.7 * (slow ? Math.min(1, speed / 90) : 1) + this.lean / rad, -20, 20) * rad;
    // Feed forward the lift needed to carry current mass. This uses the game's
    // pre-stall lift slope and projected wing area, not a per-preset trim angle.
    // It is an estimate: tail trim, drag and thrust moments still need feedback.
    const density = bodyAir(referenceBody(center, f.universalTime), height).density,
      area = f.stats.aero.weight;
    const liftSlope = 0.5 * density * speed * speed * area * 4.5;
    if (!(liftSlope > 0)) {
      this.stop(f, 'fault');
      return;
    }
    const gravity = bodyGravity(center, f.universalTime).length();
    const liftAngle = (f.stats.mass * gravity) / (liftSlope * Math.cos(bank));
    // What a slow craft's wing needs less or more than reckoned it has flown with until now: found out anew, it would climb a minute.
    if ((slow || this.lowest < 300) && !this.telemetry) {
      const nose = Math.asin(clamp(new T.Vector3(0, 0, 1).applyQuaternion(f.q).dot(up), -1, 1)),
        path = Math.asin(clamp(vertical / Math.max(speed, 1), -1, 1));
      this.pitchBias = clamp((nose - path - liftAngle) / rad, -6, 6);
    }
    this.pitchBias = clamp(this.pitchBias + error * 0.04 * elapsed, -6, 6);
    const highest = slow ? clamp(12 - (slow - speed) * 1.5, 0, 12) : 18,
      pitch = clamp(liftAngle / rad + this.pitchBias + error * 0.4, -10, highest) * rad;
    // Bound yaw demand to let a banked aircraft turn instead of commanding a snap yaw.
    const heading = (currentHeading + clamp(headingError, -5, 5)) * rad;
    const forward = frame.north
      .clone()
      .multiplyScalar(Math.cos(heading))
      .addScaledVector(frame.east, Math.sin(heading));
    const right = up.clone().cross(forward).normalize();
    forward.multiplyScalar(Math.cos(pitch)).addScaledVector(up, Math.sin(pitch));
    const top = forward.clone().cross(right).normalize();
    f.holdQ = new T.Quaternion()
      .setFromRotationMatrix(new T.Matrix4().makeBasis(right, top, forward))
      .multiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 0, 1), bank));
    const speedError = this.target.speed - speed;
    // (What has climbed on all it had would run away on that once it is level.)
    const eases = slow && speedError < 0 ? 0.03 : 0.005;
    this.powerBias = clamp(this.powerBias + speedError * eases * elapsed, 0, 1);
    f.throttle = clamp(this.powerBias + speedError * 0.025, 0, 1);
    f.sas = true;
    f.sasMode = 'hold';
    f.trim = 0;
    this.telemetry = {
      height,
      speed,
      vertical,
      heading: currentHeading,
      pitch: pitch / rad,
      bank: bank / rad,
      throttle: f.throttle,
      liftAngle: liftAngle / rad,
      liftMargin: (12 * rad) / Math.max(liftAngle, 0.0001)
    };
    this.duration += elapsed;
    const verticalReady =
      this.target.mode === 'vertical'
        ? Math.abs(error) < 0.5
        : Math.abs(this.target.altitude - height) < 10 && Math.abs(vertical) < 0.5;
    this.settled =
      verticalReady && Math.abs(speedError) < 2 && Math.abs(headingError) < 2 ? this.settled + elapsed : 0;
    this.status = this.settled >= 3 ? '保持' : this.duration > 60 ? '目標未達' : '捕捉中';
  }
}
