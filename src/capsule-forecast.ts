// A capsule's way home flown ahead: along the orbit to the air, through it on the drag the flight model gives
// the capsule falling heat shield first, and down under its parachute (recovery.ts). It says where and when
// it comes down; the capsule landing (capsule-landing.ts) aims its burns with it and the window shows it.
// Relative to the home planet's centre, in axes that do not turn. Pure.
import * as T from 'three';
import type {BodyAerodynamics} from './body-drag.js';
import {PRIMARY} from './celestial.js';
import {keplerDrift} from './coast-orbit.js';
import {groundVelocity, type Motion} from './lander-guidance.js';
import {bodyAir} from './planet.js';
import {highestGround, reliefAt} from './terrain.js';
import type {CelestialBody} from './bodies.js';
import {parachuteStep, type ParachuteState} from './recovery.js';
import {surfaceOrientation} from './surface-frame.js';
/** What falls: its mass (kg), its drag area (m²) by Mach number and its parachutes' area (m²). */
export interface Capsule {
  mass: number;
  drag: readonly (readonly [mach: number, area: number])[];
  chute: number;
  /** The push (m/s, along the nose, against the flight) of the separation still to come. */
  kick?: number;
  /** Where it comes down (the home planet when absent). */
  body?: CelestialBody;
  /** The parachutes are let go only below this height over the ground (m): in hot air they keep a craft in the heat. */
  release?: number;
}
/** Seconds before the air at which the stages under the capsule are left. */
export const SEPARATE = 75;
export const MACHS = [0, 0.3, 0.6, 0.8, 0.95, 1.05, 1.2, 1.5, 2, 3, 5, 8, 12];
export const dragTable = (body: BodyAerodynamics): Capsule['drag'] =>
  MACHS.map(mach => [mach, body.dragArea(new T.Vector3(0, -1, 0), mach)] as const);
export function dragAt(table: Capsule['drag'], mach: number): number {
  for (let i = 1; i < table.length; i++) {
    const [m1, a1] = table[i];
    if (mach <= m1) {
      const [m0, a0] = table[i - 1];
      return a0 + ((a1 - a0) * (mach - m0)) / (m1 - m0);
    }
  }
  return table.at(-1)?.[1] ?? 0;
}
export interface EntryForecast {
  /** Universal times: into the air (null: already in it), the parachute fully open, the touchdown. */
  air: number | null;
  open: number;
  touchdown: number;
  /** The touchdown's direction in the planet's fixed frame. */
  place: T.Vector3;
  /** Greatest deceleration (g) and the speed of the touchdown (m/s). */
  load: number;
  speed: number;
}
const LONGEST = 8000;
/** Seconds until the orbit reaches the air going down; null when it does not. */
export function airIn(m: Motion, body: CelestialBody = PRIMARY): number | null {
  const {mu} = body,
    TOP = body.radius + body.atmosphereTop,
    radius = m.r.length();
  if (radius <= TOP) return 0;
  const energy = m.v.lengthSq() / 2 - mu / radius,
    h = m.r.clone().cross(m.v).lengthSq(),
    e = Math.sqrt(Math.max(0, 1 + (2 * energy * h) / (mu * mu))),
    p = h / mu,
    climb = m.r.dot(m.v);
  if (p / (1 + e) >= TOP || (energy >= 0 && climb > 0)) return null;
  const time = (r: number) => {
      const nu = Math.acos(T.MathUtils.clamp((p / r - 1) / Math.max(e, 1e-12), -1, 1));
      if (energy >= 0) {
        const H = 2 * Math.atanh(Math.min(1 - 1e-12, Math.sqrt((e - 1) / (e + 1)) * Math.tan(nu / 2)));
        return Math.sqrt((mu / (2 * energy)) ** 3 / mu) * (e * Math.sinh(H) - H);
      }
      const E = Math.atan2(Math.sqrt(1 - e * e) * Math.sin(nu), e + Math.cos(nu));
      return Math.sqrt((-mu / (2 * energy)) ** 3 / mu) * (E - e * Math.sin(E));
    },
    here = time(radius),
    there = time(TOP);
  if (climb <= 0) return Math.max(0, here - there);
  const period = 2 * Math.PI * Math.sqrt((-mu / (2 * energy)) ** 3 / mu);
  return Math.max(0, period - here - there);
}
/**
 * The fall from `start` to the ground; null when the orbit does not come down. `chutes`: how far they are
 * already, armed when absent.
 */
export function forecastEntry(
  start: Motion,
  capsule: Capsule,
  chutes: Readonly<ParachuteState> = {
    status: capsule.release === undefined ? 'armed' : 'stowed',
    fraction: 0
  }
): EntryForecast | null {
  const body = capsule.body ?? PRIMARY,
    wait = airIn(start, body);
  if (wait === null) return null;
  if (capsule.kick) {
    const before = Math.max(0, wait - SEPARATE),
      m =
        before > 0 ? keplerDrift(start.r, start.v, body.mu, before) : {position: start.r, velocity: start.v},
      nose = groundVelocity(body, m.position).sub(m.velocity).normalize();
    return forecastEntry(
      {
        r: m.position,
        v: m.velocity.clone().addScaledVector(nose, capsule.kick),
        t: start.t + before
      },
      {...capsule, kick: 0},
      chutes
    );
  }
  const at = wait > 0 ? keplerDrift(start.r, start.v, body.mu, wait) : null,
    r = (at?.position ?? start.r).clone(),
    v = (at?.velocity ?? start.v).clone(),
    chute = {...chutes};
  if (chute.status === 'stowed' && capsule.release === undefined) chute.status = 'armed';
  let t = start.t + wait,
    opened = NaN,
    load = 0,
    speed = 0;
  const end = t + LONGEST,
    a = new T.Vector3(),
    wind = new T.Vector3();
  // (Over hills the ground counts, as soon as it can be near.)
  const tops = highestGround(body);
  while (t < end) {
    const radius = r.length(),
      over = radius - body.radius,
      height =
        tops && over < tops + 6000
          ? over - reliefAt(r.clone().applyQuaternion(surfaceOrientation(t, body).invert()).normalize(), body)
          : over;
    wind.copy(v).sub(groundVelocity(body, r));
    speed = wind.length();
    if (height <= 0) break;
    // Out of the air again (a shallow pass): on along the orbit to the next one.
    if (over > body.atmosphereTop + 10 && r.dot(v) > 0) {
      const rest = forecastEntry({r, v, t}, capsule, chute);
      return rest && {...rest, air: wait > 0 ? start.t + wait : null, load: Math.max(load, rest.load)};
    }
    if (chute.status === 'stowed' && height < (capsule.release ?? Infinity)) chute.status = 'armed';
    const air = bodyAir(body, over),
      vertical = wind.dot(r) / radius,
      dt = Math.min(
        height > 25000 ? 1 : chute.fraction >= 0.999 ? 0.5 : 0.25,
        Math.max(0.02, vertical < 0 ? height / -vertical : 1)
      );
    parachuteStep(chute, {altitude: height, speed, vertical, density: air.density, landed: false}, dt);
    if (Number.isNaN(opened) && chute.fraction >= 0.999) opened = t;
    // Half a step of the way, the forces of its middle, half a step. The drag slows what is left of the speed
    // (exponentially), so that an opened parachute cannot throw the capsule back.
    r.addScaledVector(v, dt / 2);
    a.copy(r).multiplyScalar(-body.mu / r.length() ** 3);
    const middle = bodyAir(body, Math.max(0, r.length() - body.radius)),
      braking = (at: number) =>
        (0.5 *
          middle.density *
          at *
          (dragAt(capsule.drag, at / middle.soundSpeed) + capsule.chute * 1.5 * chute.fraction)) /
        capsule.mass,
      open = chute.fraction > 0,
      brake = braking(open ? speed : speed / (1 + (braking(speed) * dt) / 2));
    load = Math.max(load, (brake * speed) / 9.81);
    // Under a parachute the fall is steady: taken so that a steady fall stays one.
    wind
      .copy(v)
      .sub(groundVelocity(body, r))
      .addScaledVector(a, open ? dt : dt / 2);
    v.addScaledVector(a, dt).addScaledVector(
      wind,
      open ? 1 / (1 + brake * dt) - 1 : Math.exp(-brake * dt) - 1
    );
    r.addScaledVector(v, dt / 2);
    t += dt;
  }
  if (t >= end) return null;
  return {
    air: wait > 0 ? start.t + wait : null,
    open: opened,
    touchdown: t,
    place: r.applyQuaternion(surfaceOrientation(t, body).invert()).normalize(),
    load,
    speed
  };
}
