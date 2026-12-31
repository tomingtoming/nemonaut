// Automatic ascent lifecycle: admission, the vessel's attitude held when it is given back, and the stop conditions
// (vessel change, loss of control, 20 minutes outside the coasts without reaching the target orbit).
import {partedText} from './tether.js';
import {AscentPrototype, type AscentTarget} from './ascent-prototype.js';
import {LunarLaunchPilot} from './lunar-launch-pilot.js';
import {onMoon, planLunarLaunch} from './lunar-launch.js';
import {lunarLaunchSettings} from './lunar-launch-settings.js';
import {spec} from './catalog.js';
import {ascentReadiness, inFlight} from './ascent-readiness.js';
import {ascentPlane, joinedPlane} from './ascent-plane.js';
import {bodyUp} from './celestial.js';
import {holdAttitude} from './attitude-hold.js';
import type {Flight} from './core.js';
import {AscentRecord} from './ascent-record.js';
import type * as T from 'three';
import {centerOfMass} from './center-of-mass.js';
export type AscentSettings = ReturnType<typeof import('./orbital-ascent-settings.js').orbitalAscentSettings>;
/** The guidance of the body the vessel is at: ascent-prototype.ts at home, lunar-launch-pilot.ts on the Moon. */
export type AscentPilot = AscentPrototype | LunarLaunchPilot;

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
  /** What the ascent spent and where it went; kept after its end for the readouts. */
  declare record: AscentRecord | null;
  constructor() {
    this.owner = null;
    this.pilot = null;
    this.state = 'idle';
    this.message = '';
    this.joined = false;
    this.manual = false;
    this.record = null;
  }
  /** `plane`: the normal of the orbital plane to steer into, a target's; else one of the inclination asked for. */
  start(f: Flight, settings?: AscentTarget, plane: T.Vector3 | null = null): void {
    if (this.owner) throw Error('Stop the current ascent first');
    if (partedText(f)) throw Error(partedText(f));
    const moon = onMoon(f);
    if (moon) {
      // Another target there (lunar-launch-settings.ts): `settings` is the one for home.
      const plan = planLunarLaunch(f, lunarLaunchSettings(f, moon));
      this.take(f, plan.pilot, plan.joined);
      return;
    }
    const pilot = new AscentPrototype(settings);
    const reason = ascentReadiness(f);
    if (reason) throw Error(reason);
    const up = bodyUp(centerOfMass(f), f.universalTime);
    const joined = inFlight(f);
    pilot.matchPlane = !!plane;
    pilot.plane = plane
      ? plane.clone().normalize()
      : joined
        ? joinedPlane(up, f.vel, pilot.inclination)
        : ascentPlane(up, pilot.inclination);
    this.take(f, pilot, joined);
  }
  /** The guidance for home while it flies: only that one has the detailed settings (ascent-options.ts). */
  get homePilot(): AscentPrototype | null {
    return this.pilot instanceof AscentPrototype ? this.pilot : null;
  }
  private take(f: Flight, pilot: AscentPilot, joined: boolean): void {
    this.joined = joined;
    this.manual = false;
    this.owner = f;
    this.pilot = pilot;
    this.elapsed = 0;
    this.record = new AscentRecord(f);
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
    if (f.crashed || !f.parts.some(p => spec(p).control)) {
      this.stop('failed', '機体の制御を失いました');
      return;
    }
    this.manual = manual;
    // Coasting to an apsis is waiting, not failing: only the powered part counts against the limit.
    if (!(this.pilot && (this.pilot.coastRemaining > 0 || this.homePilot?.waiting))) this.elapsed += dt;
    if (this.elapsed > 1200) {
      this.stop('failed', '目標軌道に到達できませんでした');
      return;
    }
    if (!this.pilot) throw TypeError('No ascent pilot');
    if (this.pilot instanceof LunarLaunchPilot) this.pilot.held = manual;
    this.record?.step(f, dt);
    this.pilot.update(f);
    this.message = this.pilot.message;
    if (this.pilot.done)
      this.stop(
        this.pilot.phase === '周回達成' || this.pilot.phase === '遠点到達' ? 'complete' : 'failed',
        this.pilot.completionMessage
      );
  }
}
