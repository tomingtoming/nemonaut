// The wheel one sees behind the cut-outs of a reaction wheel's drum: it runs up while it turns the craft and down again after.
// Drawn only: the torque and its electricity are the core's (reactionTorque), which knows no speed of the wheel and no limit to
// it. No import-time side effects.
import * as T from 'three';
import {spec} from './catalog.js';
import type {Flight, FlightPart} from './core.js';

/** rad/s: how it idles while it is ready to turn the craft, and what it reaches at full torque. */
export const IDLE = 1.2,
  FULL = 22;
/** Seconds in which it gathers speed and loses it: the craft is turned while it gathers. */
const UP = 0.6,
  DOWN = 2.5;
interface Spinning {
  rotor: T.Object3D;
  speed: number;
  time: number | null;
}
const fitted = new WeakMap<T.Object3D, Spinning>();
/** Finds the wheel of a part's model, if it has one. */
export function fitWheel(o: T.Object3D, visual: T.Object3D): void {
  const rotor = visual.getObjectByName('Rotor');
  if (rotor) fitted.set(o, {rotor, speed: 0, time: null});
}
type Turning = Pick<Flight, 'universalTime' | 'crashed' | 'reactionEnabled'> & {
  telemetry: Partial<Pick<Flight['telemetry'], 'commands' | 'power'>>;
};
/** What a part's wheels give of their torque now (0 to 1): the stick or the SAS, as far as the electricity goes. */
export function wheelShare(f: Turning, p: Pick<FlightPart, 'type' | 'shape' | 'reactionEnabled'>): number {
  if (f.crashed || !f.reactionEnabled || p.reactionEnabled === false || !spec(p).reactionTorque) return 0;
  const {pitch = 0, yaw = 0, roll = 0} = f.telemetry.commands ?? {};
  return Math.min(1, Math.hypot(pitch, yaw, roll)) * (f.telemetry.power?.ratio ?? 1);
}
/** One frame of a flight. */
export function updateWheel(o: T.Object3D | undefined, f: Turning, p: FlightPart): void {
  const wheel = o && fitted.get(o);
  if (!wheel) return;
  const dt = wheel.time === null ? 0 : T.MathUtils.clamp(f.universalTime - wheel.time, 0, 0.1),
    ready =
      !f.crashed &&
      f.reactionEnabled &&
      p.reactionEnabled !== false &&
      (f.telemetry.power?.stored ?? 1) + (f.telemetry.power?.generation ?? 0) > 0,
    target = ready ? IDLE + (FULL - IDLE) * wheelShare(f, p) : 0;
  wheel.time = f.universalTime;
  wheel.speed = target + (wheel.speed - target) * Math.exp(-dt / (target > wheel.speed ? UP : DOWN));
  if (wheel.speed > 1e-3)
    wheel.rotor.rotation.y = (wheel.rotor.rotation.y + wheel.speed * dt) % (2 * Math.PI);
}
/** rad/s, for checks; null for a part without a wheel to be seen. */
export const rotorSpeed = (o: T.Object3D): number | null => fitted.get(o)?.speed ?? null;
