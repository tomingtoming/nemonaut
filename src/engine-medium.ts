import type {Shaped} from './shape.js';
import {overWater} from './surface-frame.js';
import {spec} from './catalog.js';
import {partCenter, type AeroPart} from './aero.js';
import {referenceBody, bodyAltitude} from './celestial.js';
import {bodyAir} from './planet.js';
export interface MediumFlight {
  pos: import('three').Vector3;
  q: import('three').Quaternion;
  universalTime: number;
}
export interface EngineMedium {
  density: number;
  /** The density of the air an engine there can burn its fuel with. */
  oxygen: number;
  submersion: number;
}
export function hasVacuumEngine(parts: readonly Shaped[]): boolean {
  return parts.some(p => spec(p).thrustMedium === 'independent');
}

// Match the reference body and vessel altitude used by the flight solver.
export function engineMedium(f: MediumFlight, p: AeroPart, time: number = f.universalTime): EngineMedium {
  const body = referenceBody(f.pos, time),
    height = bodyAltitude(f.pos, time, body);
  const {density, oxygen} = bodyAir(body, height);
  return {
    density,
    oxygen,
    submersion: engineSubmersion(f, p, time, body)
  };
}

export function engineSubmersion(
  f: MediumFlight,
  p: AeroPart,
  time = f.universalTime,
  body = referenceBody(f.pos, time)
): number {
  const point = partCenter(p).applyQuaternion(f.q).add(f.pos);
  return overWater(point, time, body)
    ? Math.max(0, Math.min(1, (0.1 - bodyAltitude(point, time, body)) / 0.25))
    : 0;
}
