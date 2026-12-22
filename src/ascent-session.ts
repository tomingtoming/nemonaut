// Automatic ascent lifecycle: admission, the vessel's attitude held when it is given back, and the stop conditions
// (vessel change, loss of control, 20 minutes outside the coasts without reaching the target orbit).
import {AscentPrototype, type AscentTarget} from './ascent-prototype.js';
import {PARTS} from './catalog.js';
import {ascentReadiness, inFlight} from './ascent-readiness.js';
import {ascentPlane, joinedPlane} from './ascent-plane.js';
import {bodyUp} from './celestial.js';
import {holdAttitude} from './attitude-hold.js';
import type {Flight} from './core.js';
import {centerOfMass} from './center-of-mass.js';
export interface AscentSettings {
  altitude: number;
  inclination: number;
}
export type AscentPilot = AscentPrototype;

export class AscentSession {
  declare owner: Flight | null;
  declare pilot: AscentPilot | null;
  declare state: string;
  declare message: string;
  // Assigned by start(); it describes the ascent only while owner is set.
  declare elapsed: number;
  /** The ascent was joined in flight rather than started from rest on the ground. */
  declare joined: boolean;
  /** The player is holding an attitude key (the last step): the core follows the player meanwhile. */
  declare manual: boolean;
  constructor() {
    this.owner = null;
    this.pilot = null;
    this.state = 'idle';
    this.message = '';
    this.joined = false;
    this.manual = false;
  }
  start(f: Flight, settings?: AscentTarget): void {
    if (this.owner) throw Error('Stop the current ascent first');
    const pilot = new AscentPrototype(settings);
    const reason = ascentReadiness(f);
    if (reason) throw Error(reason);
    const up = bodyUp(centerOfMass(f), f.universalTime);
    this.joined = inFlight(f);
    this.manual = false;
    pilot.plane = this.joined
      ? joinedPlane(up, f.vel, pilot.inclination)
      : ascentPlane(up, pilot.inclination);
    this.owner = f;
    this.pilot = pilot;
    this.elapsed = 0;
    this.state = 'running';
    this.message = '離昇';
  }
  stop(state = 'cancelled', message = '中止'): void {
    if (!this.owner) return;
    const f = this.owner;
    holdAttitude(f);
    f.throttle = 0;
    this.owner = null;
    this.pilot = null;
    this.state = state;
    this.message = message;
  }
  /**
   * `manual`: the player holds an attitude key this step. The guidance goes on (throttle, staging, the
   * attitude it wants); the core steers by the player's keys and takes the guided attitude again when
   * they are released.
   */
  step(f: Flight, dt: number, manual = false): void {
    if (!this.owner) return;
    if (f !== this.owner) {
      this.stop('cancelled', '機体切替');
      return;
    }
    if (!Number.isFinite(dt) || dt < 0) {
      this.stop('failed', '無効な時間刻み');
      return;
    }
    if (dt === 0) return;
    if (f.crashed || !f.parts.some(p => PARTS[p.type].control)) {
      this.stop('failed', '機体の制御を失いました');
      return;
    }
    this.manual = manual;
    // Coasting to an apsis is waiting, not failing: only the powered part counts against the limit.
    if (!(this.pilot && this.pilot.coastRemaining > 0)) this.elapsed += dt;
    if (this.elapsed > 1200) {
      this.stop('failed', '目標軌道に到達できませんでした');
      return;
    }
    if (!this.pilot) throw TypeError('No ascent pilot');
    this.pilot.update(f);
    this.message = this.pilot.message;
    if (this.pilot.done)
      this.stop(this.pilot.phase === '周回達成' ? 'complete' : 'failed', this.pilot.completionMessage);
  }
}
