// The light of the frame that is being drawn. Everything that is lit (the ground, the sky, the clouds, the
// rocks, the craft) reads one vector, which the frame loop turns to the Sun before it draws: the shaders hold
// it as a uniform, so nothing has to be handed round. What the flight itself needs of the Sun (panels, shadow)
// it works out for its own place and time (power.ts).
import type {Vector3} from 'three';
import {sunward} from './celestial.js';

/** The direction to the Sun, from the point last given to `faceSun`; at first that at the launch pad, UT 0. */
export const SUNLIGHT: Vector3 = sunward();
export function faceSun(position: Vector3, time: number): void {
  SUNLIGHT.copy(sunward(position, time));
}
