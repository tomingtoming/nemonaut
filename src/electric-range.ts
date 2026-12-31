// How long an aircraft on electric propellers stays up, worked out for the hall: the least it draws in level flight over the
// ground of the world it starts from, against what it makes there and what its batteries hold. Pure.
import type {FlightPart} from './core.js';
import type {BodyAerodynamics} from './body-drag.js';
import {PRIMARY, type CelestialBody} from './bodies.js';
import {spec} from './catalog.js';
import {isElectric, MOTOR_HEAT, motorThrust, RESERVE} from './electric-motor.js';
import {lastingPower} from './grain-power.js';
import {landingTrim} from './landing-trim.js';
import {bodyAir} from './planet.js';
import {sunStrength, bodyState} from './celestial.js';
import {createFuel, usesTankPropellant} from './resources.js';
import {plainGround} from './terrain.js';
import type {Vector3} from 'three';

export interface StaysUp {
  /** m/s at which it draws least, and that least (EC/s). */
  speed: number;
  draw: number;
  /** EC/s that it makes for good: its generators as its heat allows, its panels at half of their best. */
  made: number;
  /** The same with the sun straight above its panels, and how high (degrees) it has to stand for that to be enough; null: never. */
  noon: number;
  sunFrom: number | null;
  /** Seconds in the air; null: it need not come down. */
  seconds: number | null;
}
/** Speeds that are tried (m/s): each a sixteenth more than the last. */
const STEP = 1 / 16,
  FASTEST = 200;
/** Null: no electric aircraft, or one that cannot fly level there. In steps, between which the hall is drawn. */
export function* staysUpInSteps(
  parts: readonly FlightPart[],
  weight: {mass: number; com: Vector3},
  bodyAerodynamics: BodyAerodynamics,
  world: CelestialBody = PRIMARY
): Generator<void, StaysUp | null> {
  const motors = parts.filter(isElectric);
  // (Where fuel drives it as well, that decides.)
  if (!motors.length || parts.some(p => usesTankPropellant(p) && spec(p).thrustMedium === 'air')) return null;
  const air = bodyAir(world, plainGround(world)),
    {density, soundSpeed} = air,
    gravity = world.mu / (world.radius + plainGround(world)) ** 2,
    craft = {
      parts,
      bodyAerodynamics,
      stats: weight,
      fuel: createFuel(parts),
      active: new Set(motors.map(p => p.id))
    },
    area = parts.reduce((sum, p) => sum + (spec(p).controlAxis ? 0 : (spec(p).wing ?? 0)), 0);
  if (!(density > 0) || !area) return null;
  const drawAt = (speed: number): number | null => {
    const trim = landingTrim(craft, {speed, density, gravity, slope: 0});
    return (
      trim &&
      motors.reduce(
        (sum, p) => sum + motorThrust(p, trim.throttle, {density, soundSpeed, airspeed: speed}).draw,
        0
      )
    );
  };
  let best: {speed: number; draw: number} | null = null;
  for (
    let speed = Math.sqrt((2 * weight.mass * gravity) / (density * area * 1.2));
    speed < FASTEST;
    speed *= 1 + STEP
  ) {
    const draw = drawAt(speed);
    if (draw !== null && (!best || draw < best.draw)) best = {speed, draw};
    else if (best) break;
    yield;
  }
  if (!best) return null;
  const generators = lastingPower(parts, air, MOTOR_HEAT)?.rate ?? 0,
    sun = sunStrength(bodyState(world, 0).position, 0),
    panels = parts.reduce((sum, p) => sum + (spec(p).solarPower ?? 0), 0),
    made = generators + 0.5 * sun * panels,
    stored = (1 - RESERVE) * parts.reduce((sum, p) => sum + (spec(p).battery ?? 0), 0);
  // (In level flight what looks up gets the share of the sine of the sun's height.)
  const lacks = best.draw - generators,
    sunFrom = lacks < sun * panels ? (Math.asin(Math.max(0, lacks) / (sun * panels)) * 180) / Math.PI : null;
  return {
    ...best,
    made,
    noon: generators + sun * panels,
    sunFrom,
    seconds: made >= best.draw ? null : stored / (best.draw - made)
  };
}
export function staysUp(...of: Parameters<typeof staysUpInSteps>): StaysUp | null {
  const work = staysUpInSteps(...of);
  for (;;) {
    const {done, value} = work.next();
    if (done) return value;
  }
}
