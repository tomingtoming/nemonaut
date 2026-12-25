// What the air of a body lets a craft do. Pure.
import {hasAir, type CelestialBody} from './bodies.js';
import {bodyAir} from './planet.js';
/** Air as thick as home's: a parachute alone brings a craft down in it. */
export const landsByChute = (body: CelestialBody): boolean => hasAir(body) && bodyAir(body, 0).pressure > 5e4;
