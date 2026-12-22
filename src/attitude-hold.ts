// What every autopilot leaves behind when it gives a craft back: the SAS on, holding the attitude of that
// moment, whatever direction it followed before (as KSP and MechJeb leave it). A craft that still turns is
// braked first and held where it comes to rest, by the same capture as after a released attitude key.
import type {Flight} from './core.js';
/** The settings of that hold, for a record taken while an autopilot flies. */
export const HELD = {sas: true, sasMode: 'hold'} as const;
export function holdAttitude(f: Flight): void {
  Object.assign(f, HELD);
  f.holdQ = f.q.clone();
  // The core's own state of a stick just let go (core.ts step); it is private there, and frozen.
  f['capture'] = {hold: f.holdQ, until: null};
}
