// Can this design reach orbit from the launch pad? A rule of thumb for the workshop, from the home planet's
// own figures: the speed change of an ascent without losses, plus what gravity and the air take from a
// real one. No scene, no DOM; needs the loaded physics engine for the drag of the body.
import {carriesLight} from './kompeito.js';
import {PLANET} from './planet.js';
import {PRIMARY_ROTATION_RATE} from './surface-frame.js';
import {spec} from './catalog.js';
import * as T from 'three';
import {stagePerformance} from './resources.js';
import {createBodyAerodynamics, bodyDrag} from './body-drag.js';
import {atmosphere} from './planet.js';
import type {FlightPart} from './core.js';

/** The orbit the figure is for: 80 km, circular, eastward from the equatorial pad (the lowest the ascent autopilot flies). */
export const REFERENCE_ORBIT = 80000;
/**
 * What gravity, drag and steering cost on top of the ideal ascent, m/s. Measured by flying the seven examples
 * that reach that orbit with the game's ascent autopilot: they spent 3690–4032 m/s of vacuum Δv, which is
 * 1290–1640 above the ideal figure (tests/orbit-capability.test.mjs flies them again). The upper end is
 * taken, so that a design marked ✓ has it in hand.
 */
export const ASCENT_LOSSES = 1600;
/** Speed change (m/s) of a loss-free ascent to a circular orbit: up to its height on a transfer ellipse that starts at the surface, then circular, less the speed the turning surface gives. */
export function idealOrbitDeltaV(
  body: {radius: number; mu: number} = PLANET,
  altitude = REFERENCE_ORBIT,
  rotation = PRIMARY_ROTATION_RATE
): number {
  const low = body.radius,
    high = body.radius + altitude,
    depart = Math.sqrt((2 * body.mu * high) / (low * (low + high))),
    arrive = (depart * low) / high;
  return depart + Math.sqrt(body.mu / high) - arrive - rotation * low;
}
/** Δv (vacuum figure, as the workshop shows it) an ascent to orbit takes, rounded to 100 m/s. */
export const orbitDeltaV = (): number => Math.round((idealOrbitDeltaV() + ASCENT_LOSSES) / 100) * 100;

/**
 * Drag at 200 m/s in sea-level air as a share of the craft's weight above which the loss figure no longer
 * holds: such a craft spends its Δv pushing air. The examples that reach orbit are between 0.06 and 0.54;
 * Surveyor (0.93, its solar panels stand in the wind) and Hopper (2.5) run dry at about 12 km.
 */
export const DRAG_LIMIT = 0.75;
function dragShare(parts: readonly FlightPart[], mass: number): number {
  const air = atmosphere(0),
    body = createBodyAerodynamics([...parts], true);
  try {
    const {force} = bodyDrag(body, new T.Quaternion(), new T.Vector3(0, 200, 0), air.density, air.soundSpeed);
    return force.length() / (mass * 9.81);
  } finally {
    body.dispose();
  }
}
export interface OrbitCapability {
  /** Needed for orbit, and what the design has (m/s). */
  need: number;
  have: number;
  /** `short`: too little Δv; `heavy`: the first burn does not lift the craft off the pad; `drag`: too much of it stands in the wind. */
  verdict: 'enough' | 'short' | 'heavy' | 'drag';
}
/**
 * The design against that figure, or null when the question does not arise: it does not start from the
 * pad, or has no control part or no rocket stage.
 */
export function orbitCapability(parts: readonly FlightPart[], environment: string): OrbitCapability | null {
  if (environment !== 'land' || !parts.some(p => spec(p).control) || carriesLight(parts)) return null;
  const stages = stagePerformance(parts, undefined, null, {rocketOnly: true});
  if (!stages.length) return null;
  const need = orbitDeltaV(),
    have = stages.reduce((sum, s) => sum + s.dv, 0);
  return {
    need,
    have,
    verdict:
      stages[0].seaTwr <= 1
        ? 'heavy'
        : have < need
          ? 'short'
          : dragShare(parts, stages[0].mass) > DRAG_LIMIT
            ? 'drag'
            : 'enough'
  };
}
