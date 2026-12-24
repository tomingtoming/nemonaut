// The capture by air as the map's planner offers it: the panel of the automatic landing, which flies it, registers
// it here. A place of its own, so that the map need not know the panels.
import type {Flight} from './core.js';
export interface AirDoor {
  /** What it would be like from here, or why it cannot be; null where nothing of the kind is offered. */
  look(f: Flight, gently: boolean): {words: string; refusal: string} | null;
  /** Starts it; '' or why it does not. */
  start(f: Flight, gently: boolean): string;
}
let door: AirDoor | null = null;
export const registerAirDoor = (d: AirDoor): void => {
  door = d;
};
export const airDoor = (): AirDoor | null => door;
