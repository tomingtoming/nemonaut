// How far a rounded section reaches in a direction. Pure.
import type {Section} from './shape.js';

/** Distance of a section's edge from its middle in the direction (x, z) of length one. */
export function edgeOf({w, h, n}: Section, x: number, z: number): number {
  return (Math.abs((2 * x) / w) ** n + Math.abs((2 * z) / h) ** n) ** (-1 / n);
}
