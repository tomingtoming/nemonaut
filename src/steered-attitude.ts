// The directions the SAS keeps that the core has no mode for: a heading and a pitch over the local horizon
// with, if wanted, a roll (MechJeb's Smart A.S.S., SURF), against the horizontal speed, away from the target
// and along the speed against it (straight up is the core's own 'radial'). One loop for all of them, outside the core: the SAS stands on
// 'hold' and before every physics step the attitude it holds is set anew from where the craft is by then, as
// the automatic burn does. So the direction goes on with the horizon under the craft. The player's keys fly
// the craft while they are held and the direction is taken up again after; an autopilot ends it for good.
// No DOM; the state belongs to the vessel and is saved with it (flight-save.ts).
import * as T from 'three';
import {bodyUp} from './celestial.js';
import {centerOfMass} from './center-of-mass.js';
import {instrumentForward} from './command-frame.js';
import type {Flight} from './core.js';
import {canControl} from './fleet.js';
import {attitudeTarget, compassFrame, compassHeading, navigationVelocity} from './navigation.js';
import {bodyAir} from './planet.js';
import {relativeState} from './relative-navigation.js';
import {worldReading, worldTarget} from './world-target.js';

/** 'towards': to a world that is the target; to a craft the core has a mode of its own. */
export type SteeredMode = 'surface' | 'horizontal' | 'antitarget' | 'relativePrograde' | 'towards';
export interface Steering {
  mode: SteeredMode;
  /** Compass heading, 0 ≤ h < 360, and pitch over the horizon, −90…90 (degrees); for 'surface'. */
  heading: number;
  pitch: number;
  /** Degrees the craft is rolled to the right of wings level, −180…180; null: left as it is. */
  roll: number | null;
}
interface Steered extends Steering {
  /** Where the nose was last sent; while the direction is undefined for a moment it stays there. */
  nose: T.Vector3 | null;
  /** What the craft has to be told beyond the direction to rest on it (rad, as a rotation vector). */
  lead: T.Vector3;
  /** The parts it was learnt with: another craft is left after a staging. */
  parts: unknown;
}
const RAD = Math.PI / 180;
/** Below this horizontal speed (m/s) there is nothing to steer against. */
export const STILL = 0.3;
const steered = new WeakMap<object, Steered>();
/** What the vessel's SAS is kept on by this loop, or null. */
export const steering = (f: object): Readonly<Steering> | null => steered.get(f) ?? null;
const wrap = (degrees: number, from: number): number => ((((degrees - from) % 360) + 360) % 360) + from;
/** The same attitude with its numbers in their ranges; throws on what is not a number. */
export function steeringOf(s: Steering): Steering {
  if (![s.heading, s.pitch, s.roll ?? 0].every(Number.isFinite)) throw Error('角度を数字で入力してください');
  return {
    mode: s.mode,
    heading: wrap(s.heading, 0),
    pitch: T.MathUtils.clamp(s.pitch, -90, 90),
    roll: s.roll === null ? null : wrap(s.roll, -180)
  };
}
/** Why the SAS cannot be kept on such a direction now; '' when it can. */
export function steeringRefusal(f: Flight, mode: SteeredMode): string {
  if (!canControl(f)) return '操縦可能な機体が必要です';
  if (mode !== 'surface' && inAirAsAircraft(f)) return AIRCRAFT;
  if (
    (mode === 'antitarget' && !f.navigationTarget && !worldTarget(f)) ||
    (mode === 'relativePrograde' && !f.navigationTarget) ||
    (mode === 'towards' && !worldTarget(f))
  )
    return '目標がありません。軌道マップで機体か天体を選んで「目標にする」を押してください';
  return '';
}
/** An aircraft (a rover, a boat) in the air: it steers with its surfaces and turns by banking. */
export const inAirAsAircraft = (f: Flight): boolean =>
  !f.rocketAxes && !!f.orbit && f.orbit.altitude < (f.orbit.body.atmosphereTop ?? 0);
/** Against its own flight an aircraft stalls: in the air it has the numbers only. */
export const AIRCRAFT = '空気の中の飛行機では使えません（失速します）。方位・仰角の数値は使えます';
/** Puts the SAS on that direction, from the next physics step on. */
export function steer(f: Flight, s: Steering): void {
  const refusal = steeringRefusal(f, s.mode);
  if (refusal) throw Error(refusal);
  // Other numbers do not change what the air asks for: a craft on its way keeps what it learnt.
  const lead = steered.get(f)?.lead ?? new T.Vector3();
  steered.set(f, {...steeringOf(s), nose: null, lead, parts: f.parts});
  f.sas = true;
  f.sasMode = 'hold';
}
/** Leaves the SAS holding what it holds now. */
export function endSteering(f: object): void {
  steered.delete(f);
}
/** Where the nose belongs now, and with a forced roll the top of the craft; null while that is undefined. */
export function steeredDirection(f: Flight, s: Steering): {nose: T.Vector3; top: T.Vector3 | null} | null {
  const com = centerOfMass(f),
    time = f.universalTime,
    up = bodyUp(com, time);
  if (s.mode === 'horizontal') {
    // As the speed readout and the SAS have it: over the ground low down, of the orbit high up. (Far out the ground turns
    // away faster than the craft moves: against that speed a burn would raise the lowest point, not lower it.)
    const over = navigationVelocity(com, f.vel, time, f.navigationFrame);
    over.addScaledVector(up, -over.dot(up));
    return over.length() < STILL ? null : {nose: over.normalize().negate(), top: null};
  }
  const world = s.mode === 'towards' || s.mode === 'antitarget' ? worldReading(f) : null;
  if (world) return {nose: s.mode === 'towards' ? world.direction : world.direction.negate(), top: null};
  if (s.mode === 'antitarget' || s.mode === 'relativePrograde') {
    const r = relativeState(f, f.navigationTarget),
      to = s.mode === 'antitarget' ? r?.direction : r?.braking;
    return to ? {nose: to.clone().negate(), top: null} : null;
  }
  const compass = compassFrame(com, time);
  if (!compass) return null;
  const level = compass.north
      .multiplyScalar(Math.cos(s.heading * RAD))
      .addScaledVector(compass.east, Math.sin(s.heading * RAD)),
    sin = Math.sin(s.pitch * RAD),
    cos = Math.cos(s.pitch * RAD),
    nose = level.clone().multiplyScalar(cos).addScaledVector(up, sin);
  if (s.roll === null) return {nose, top: null};
  const top = up.clone().multiplyScalar(cos).addScaledVector(level, -sin),
    right = nose.clone().cross(top);
  return {
    nose,
    top: top.multiplyScalar(Math.cos(s.roll * RAD)).addScaledVector(right, Math.sin(s.roll * RAD))
  };
}
/** The instrument axes' top: with the nose along +Y it is −Z, along +Z it is +Y (navigation.ts navFrame). */
const topAxis = (f: Pick<Flight, 'rocketAxes' | 'instrumentRotation'>): T.Vector3 =>
  (f.rocketAxes ? new T.Vector3(0, 0, -1) : new T.Vector3(0, 1, 0)).applyQuaternion(f.instrumentRotation);
/** The heading, pitch and roll the craft has now; the heading and the roll are null with the nose straight up or down. */
export function presentAttitude(f: Flight): {heading: number | null; pitch: number; roll: number | null} {
  const com = centerOfMass(f),
    up = bodyUp(com, f.universalTime),
    nose = instrumentForward(f.rocketAxes, f.instrumentRotation).applyQuaternion(f.q),
    top = topAxis(f).applyQuaternion(f.q),
    pitch = Math.asin(T.MathUtils.clamp(nose.dot(up), -1, 1)) / RAD,
    steep = Math.abs(pitch) > 88,
    right = nose.clone().cross(top);
  return {
    heading: steep ? null : compassHeading(nose, com, f.universalTime),
    pitch,
    roll: steep ? null : Math.atan2(-right.dot(up), top.dot(up)) / RAD
  };
}
/** The bank (degrees) of an aircraft's turn to a heading, most and per degree still to go: as the cruise turns. */
const BANK_MOST = 20,
  BANK_GAIN = 0.7,
  /** With the roll forced it turns flat, and the nose leads the flight by no more than this. */
  LEAD_HEADING = 5;
/** An aircraft in the air does not swing its nose to a heading, it would slide sideways: it banks into the turn. */
function banked(f: Flight, s: Steering): Steering {
  const now = presentAttitude(f).heading;
  if (now === null) return s;
  const left = wrap(s.heading - now, -180);
  return {
    ...s,
    heading: now + T.MathUtils.clamp(left, -LEAD_HEADING, LEAD_HEADING),
    roll: s.roll ?? T.MathUtils.clamp(left * BANK_GAIN, -BANK_MOST, BANK_MOST)
  };
}
/**
 * What is left of an error is added to what the craft is told: in so many seconds, from an error of `from` (rad)
 * down, and `most` (rad) of it. In the air the SAS alone stays 5 to 15° off a slanted climb (its law has no memory);
 * in space only a heavy craft trails, by up to 4°, and swings for minutes when it is hurried.
 */
const LEAD_AIR = {time: 3, from: 20 * RAD, most: 15 * RAD},
  LEAD_SPACE = {time: 20, from: 8 * RAD, most: 6 * RAD},
  /** Dynamic pressure (Pa) from which the air counts. */
  LEAD_PRESSURE = 50;
const vectorOf = (q: T.Quaternion): T.Vector3 => {
  const v = new T.Vector3(q.x, q.y, q.z).multiplyScalar(q.w < 0 ? -1 : 1),
    half = v.length();
  return half < 1e-9 ? v.multiplyScalar(2) : v.multiplyScalar((2 * Math.asin(Math.min(1, half))) / half);
};
/**
 * Before a physics step: sets the attitude the SAS holds. `manual`: the player holds an attitude key (the core
 * follows the player). `flown`: an autopilot has the attitude. Returns why it ended for a reason the player
 * did not give, else ''.
 */
export function stepSteering(f: Flight, dt: number, manual: boolean, flown: boolean): string {
  const s = steered.get(f);
  if (!s || !(dt > 0)) return '';
  if (flown || !f.sas || f.sasMode !== 'hold') {
    steered.delete(f);
    return '';
  }
  const refusal = steeringRefusal(f, s.mode);
  if (refusal) {
    steered.delete(f);
    f.holdQ = f.q.clone();
    return refusal === AIRCRAFT
      ? '空気の中に入ったので、SASは今の向きを保ちます'
      : canControl(f)
        ? '目標がなくなったので、SASは今の向きを保ちます'
        : '';
  }
  // Standing on the ground it would only tip itself over: it turns once it is off it.
  if (manual || f.landed || f.telemetry.groundContact) {
    s.lead.set(0, 0, 0);
    return '';
  }
  const winged = inAirAsAircraft(f),
    to = steeredDirection(f, winged ? banked(f, s) : s);
  if (to) s.nose = to.nose;
  if (!s.nose) s.nose = instrumentForward(f.rocketAxes, f.instrumentRotation).applyQuaternion(f.q);
  let target: T.Quaternion | null;
  if (to?.top) {
    const across = to.top.clone().cross(to.nose),
      basis = f.rocketAxes
        ? new T.Matrix4().makeBasis(across, to.nose, to.top.clone().negate())
        : new T.Matrix4().makeBasis(across, to.top, to.nose);
    target = new T.Quaternion()
      .setFromRotationMatrix(basis)
      .multiply(f.instrumentRotation.clone().invert())
      .normalize();
  } else target = attitudeTarget(f.q, instrumentForward(f.rocketAxes, f.instrumentRotation), s.nose);
  if (!target) return '';
  // In the air an aircraft has trims of its own (sas-trim.ts).
  if (winged) {
    f.holdQ = target;
    return '';
  }
  // A heavy craft trails behind a direction that turns with the horizon, and the air pushes any craft off a
  // slanted one: once near, what is left is made up for slowly.
  const flow = navigationVelocity(centerOfMass(f), f.vel, f.universalTime, 'surface').lengthSq(),
    density = f.orbit ? bodyAir(f.orbit.body, f.orbit.altitude).density : 0,
    law = (density * flow) / 2 > LEAD_PRESSURE ? LEAD_AIR : LEAD_SPACE,
    off = vectorOf(target.clone().multiply(f.q.clone().invert()));
  if (s.parts !== f.parts) {
    s.parts = f.parts;
    s.lead.set(0, 0, 0);
  } else if (off.length() < law.from)
    s.lead.addScaledVector(off, (off.dot(s.lead) < 0 ? 3 * dt : dt) / law.time).clampLength(0, law.most);
  else s.lead.multiplyScalar(Math.exp(-dt));
  const lead = s.lead.length();
  f.holdQ = lead
    ? new T.Quaternion()
        .setFromAxisAngle(s.lead.clone().divideScalar(lead), lead)
        .multiply(target)
        .normalize()
    : target;
  return '';
}
/** Degrees between the nose and the direction, and with a forced roll the whole attitude's; null while undefined. */
export function steeringError(f: Flight): number | null {
  const s = steered.get(f),
    to = s ? steeredDirection(f, s) : null;
  if (!to) return null;
  const nose = instrumentForward(f.rocketAxes, f.instrumentRotation).applyQuaternion(f.q),
    off = nose.angleTo(to.nose);
  if (!to.top) return off / RAD;
  // The roll that is left once the nose is there.
  const top = topAxis(f)
    .applyQuaternion(f.q)
    .applyQuaternion(new T.Quaternion().setFromUnitVectors(nose, to.nose));
  return Math.hypot(off, top.angleTo(to.top)) / RAD;
}
const MODES: readonly string[] = ['surface', 'horizontal', 'antitarget', 'relativePrograde', 'towards'];
/** For the flight record; undefined while the SAS is not steered this way. */
export function savedSteering(f: Pick<Flight, 'sas' | 'sasMode'>): Steering | undefined {
  const s = steered.get(f);
  if (!s || !f.sas || f.sasMode !== 'hold') return undefined;
  const {mode, heading, pitch, roll} = s;
  return {mode, heading, pitch, roll};
}
/** Takes it from a flight record; throws on values no game wrote. */
export function restoreSteering(
  f: Pick<Flight, 'sas' | 'sasMode'>,
  value: Steering | null | undefined
): void {
  if (value == null) return;
  const {mode, heading, pitch, roll} = value,
    within = (v: unknown, from: number, to: number) => typeof v === 'number' && v >= from && v <= to;
  if (
    !MODES.includes(mode) ||
    !within(heading, 0, 360) ||
    !within(pitch, -90, 90) ||
    (roll !== null && !within(roll, -180, 180))
  )
    throw Error('姿勢の数値指定の保存値が不正です');
  if (f.sas && f.sasMode === 'hold')
    steered.set(f, {mode, heading, pitch, roll, nose: null, lead: new T.Vector3(), parts: null});
}
