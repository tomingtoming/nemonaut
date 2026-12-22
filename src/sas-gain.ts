// SAS gains for craft that are heavy for their actuators.
//
// The SAS (core.ts) commands 4·sin(θ/2) − 1.5·ω of the full torque whatever the inertia. With the angular
// acceleration at full torque α (rad/s²) that is a spring of 2α and a damping of 1.5α: a damping ratio of
// 0.53·√α, which is 0.1 at 2.3°/s² and 0.03 at 0.2°/s². Such a craft swings about its target for minutes.
// Below WEAK_FROM the command is therefore taken from a cascade:
//   wanted rate v(θ) = k·θ near the target, √(2·m·α·(θ − θ₀/2)) further out (what a share m of the torque
//   can still stop), θ₀ = m·α/k²;   command = (4k/α)·(v − ω), critically damped,   k = 1.5·√α.
// Between WEAK_FULL and WEAK_FROM the two commands are mixed; above, the plain one stands untouched, so
// light craft fly as they always did. core.ts decides where it applies (not on the ground, not to an
// aircraft in the air) and what the attitude to hold is; what it does for a craft is told by
// attitude-authority.ts.
import * as T from 'three';
import {aeroPoint, controlDeflection, partCenter, partRotation} from './aero.js';
import {PARTS} from './catalog.js';
import type {FlightPart} from './core.js';
import type {RcsThruster} from './rcs.js';
const DEG = Math.PI / 180;
/** Angular acceleration at full torque (rad/s²): from WEAK_FROM up the plain command alone, from WEAK_FULL down the cascade alone. */
export const WEAK_FROM = 20 * DEG,
  WEAK_FULL = 10 * DEG;
/** Share of the torque the approach plans to brake with; the rest is margin for what the estimate misses. */
const BRAKING = 0.5,
  STIFFNESS = 1.5;
/** Lift coefficient per radian of deflection of a low-aspect fin. */
const FIN_SLOPE = 3;
const AXES = ['x', 'y', 'z'] as const,
  UNIT = {
    x: {pitch: 1, yaw: 0, roll: 0},
    y: {pitch: 0, yaw: 1, roll: 0},
    z: {pitch: 0, yaw: 0, roll: 1}
  };
export interface AuthorityState {
  parts: readonly FlightPart[];
  com: T.Vector3;
  /** Wheel torque that works now (N·m): switched on, times the share the electricity covered last step. */
  wheels: number;
  thrusters: readonly RcsThruster[];
  /** Thrust by engine id at the last step (N). */
  thrust: ReadonlyMap<string, number>;
  shrouded: ReadonlySet<string>;
  dynamicPressure: number;
  principal: T.Vector3;
  /** From the principal axes to the vessel's. */
  frame: T.Quaternion;
}
/** Angular acceleration (rad/s²) about the vessel's axes with every actuator that works now at full travel. */
export function controlAcceleration(s: AuthorityState): T.Vector3 {
  const torque = new T.Vector3().setScalar(s.wheels);
  for (const t of s.thrusters) {
    const c = t.position.clone().sub(s.com).cross(t.direction).multiplyScalar(t.thrust);
    // Each axis has jets both ways; half the sum of the magnitudes is one way's full torque.
    torque.x += Math.abs(c.x) / 2;
    torque.y += Math.abs(c.y) / 2;
    torque.z += Math.abs(c.z) / 2;
  }
  for (const p of s.parts) {
    const d = PARTS[p.type],
      force = s.thrust.get(p.id) ?? 0;
    if (d.gimbal && force && p.gimbalEnabled !== false && !s.shrouded.has(p.id)) {
      const rotation = partRotation(p),
        lever = Math.abs(
          partCenter(p)
            .sub(s.com)
            .dot(new T.Vector3(0, 1, 0).applyQuaternion(rotation))
        ),
        t = lever * force * Math.sin(d.gimbal * DEG);
      for (const v of [new T.Vector3(1, 0, 0), new T.Vector3(0, 0, 1)]) {
        v.applyQuaternion(rotation);
        torque.x += Math.abs(v.x) * t;
        torque.y += Math.abs(v.y) * t;
        torque.z += Math.abs(v.z) * t;
      }
    }
    if (d.controlAxis && d.wing && s.dynamicPressure > 1) {
      const moment = aeroPoint(p)
        .sub(s.com)
        .cross(new T.Vector3(0, 0, 1).applyQuaternion(partRotation(p)))
        .multiplyScalar(s.dynamicPressure * d.wing * FIN_SLOPE);
      for (const a of AXES) torque[a] += Math.abs(moment[a] * controlDeflection(p, s.com, UNIT[a]));
    }
  }
  const out = new T.Vector3();
  for (const a of AXES) {
    const r = new T.Vector3();
    r[a] = 1;
    r.applyQuaternion(s.frame.clone().invert());
    const inertia = s.principal.x * r.x * r.x + s.principal.y * r.y * r.y + s.principal.z * r.z * r.z;
    out[a] = inertia > 0 ? torque[a] / inertia : 0;
  }
  return out;
}
/** Share of the cascade in the command: 0 above WEAK_FROM, 1 below WEAK_FULL. 0 without any torque: nothing moves that axis. */
export const weakness = (alpha: number): number =>
  alpha > 0 ? T.MathUtils.clamp((WEAK_FROM - alpha) / (WEAK_FROM - WEAK_FULL), 0, 1) : 0;
const slope = (alpha: number, dt: number) => Math.min(STIFFNESS * Math.sqrt(alpha), 0.05 / dt);
/** The cascade's command about one axis: angle to go (rad), rate (rad/s), acceleration at full torque (rad/s²). */
export function heavyCommand(angle: number, rate: number, alpha: number, dt: number): number {
  const k = slope(alpha, dt),
    linear = (BRAKING * alpha) / (k * k),
    to = Math.abs(angle),
    wanted = to < linear ? k * to : Math.sqrt(2 * BRAKING * alpha * (to - linear / 2));
  return ((4 * k) / alpha) * (Math.sign(angle) * wanted - rate);
}
/** Rate (rad/s) at which a turn counts as stopped after the stick is let go, and the attitude is taken. */
export const CAPTURE_RATE = 0.1 * DEG;
/** A followed direction that turns faster (rad/s) jumped, or belongs to something nearly at rest. */
export const FOLLOW_LIMIT = 1 * DEG;
/** Seconds the brake may take: past them a steady push outweighs it and the attitude is taken as it is. */
export function brakingTime(rate: T.Vector3, alpha: T.Vector3, dt: number): number {
  let time = 0;
  for (const a of AXES)
    if (alpha[a] > 0) time = Math.max(time, Math.abs(rate[a]) / alpha[a] + 1.5 / slope(alpha[a], dt));
  return time;
}
