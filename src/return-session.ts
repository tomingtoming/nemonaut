import {ReturnPilot, type ReturnSettings} from './runway-return-pilot.js';
import {LandingSession} from './landing-session.js';
import type {LandingPlanClient} from './landing-plan-client.js';
import type {AutopilotCommands} from './takeoff-prototype.js';
import type {Flight} from './core.js';

/** Approaches flown before a return gives up and hands the aircraft back. */
export const RETURN_ATTEMPTS = 3;
/** Why an approach was broken off, as the player is told it (landing-prototype.ts gives the words of the reasons). */
const BROKEN_OFF: Readonly<Record<string, string | undefined>> = {
  'sink-rate': '降下が速すぎました',
  'cross-track': '滑走路の中心線から外れていました',
  heading: '機首が滑走路の向きに合いませんでした',
  'wheel-clearance': '滑走路の端に寄りすぎていました',
  'stopping-distance': '止まりきれる長さが残っていませんでした'
};
/** The landing's own words for a landing beside the runway are not for the player. */
const toldOf = (fault: string): string =>
  fault === 'off-runway touchdown'
    ? '滑走路の外に降りました'
    : fault === 'no longitudinal trim in search range'
      ? '着陸の計画が立ちませんでした'
      : fault;
// Owns one complete return/landing attempt. Promise completion never starts
// actuators: handoff occurs only on the next unpaused simulation step.
export class ReturnSession {
  declare settings: ReturnSettings | undefined;
  declare attempts: number;
  declare landing: LandingSession;
  declare generation: number;
  declare state: string;
  declare owner: Flight | null;
  declare pilot: ReturnPilot | null;
  declare pending: Promise<void> | null;
  declare message: string | null | undefined;
  /** Why the last approach was broken off; '' while none was. */
  declare why: string;
  declare telemetry: ReturnPilot['telemetry'] | LandingSession['telemetry'];
  constructor(client: LandingPlanClient) {
    this.landing = new LandingSession(client);
    this.generation = 0;
    this.state = 'idle';
    this.owner = null;
    this.pilot = null;
    this.pending = null;
  }
  start(f: Flight, settings?: ReturnSettings): ReturnPilot {
    if (this.owner) throw Error('現在の自動操縦を停止してください');
    const pilot = new ReturnPilot(f, settings);
    this.settings = settings;
    this.attempts = 1;
    this.why = '';
    this.generation++;
    this.owner = f;
    this.pilot = pilot;
    this.state = 'return';
    this.message = null;
    return pilot;
  }
  stop(reason = 'manual'): void {
    this.generation++;
    this.landing.stop(reason);
    this.pilot?.stop(reason);
    this.pilot = null;
    this.owner = null;
    this.pending = null;
    this.state = reason === 'fault' ? 'failed' : 'idle';
  }
  recover(message: string | undefined): void {
    this.generation++;
    this.landing.cancel();
    this.pending = null;
    this.why = message ?? '';
    this.message = message;
    this.pilot?.recover(message);
    this.state = 'recovery';
  }
  prepare(f: Flight): void {
    const generation = this.generation,
      pilot = this.pilot;
    this.state = 'planning';
    if (!pilot) throw TypeError('No return in progress');
    this.pending = this.landing
      .prepare(f, {end: pilot.end})
      .then(result => {
        if (generation !== this.generation || f !== this.owner) return;
        this.pending = null;
        if (result.status !== 'ready') this.recover('着陸の計画が立ちませんでした');
      })
      .catch(error => {
        if (generation !== this.generation || f !== this.owner) return;
        this.recover(error instanceof Error ? error.message : String(error));
      });
  }
  step(f: Flight, dt: number, {manual = false}: {manual?: boolean} = {}): AutopilotCommands {
    if (!this.owner) return {};
    if (f !== this.owner || manual) {
      this.stop(manual ? 'manual' : 'vessel changed');
      return {};
    }
    if (!Number.isFinite(dt) || dt < 0 || f.crashed) {
      this.stop('fault');
      return {};
    }
    if (dt === 0) return {};
    // After a go-around the landing climbs to 600 m and holds; the return flies the circuit again.
    if (this.landing.pilot?.phase === 'recovery-hold') return this.retry(f, dt);
    if (this.landing.pilot) {
      const commands = this.landing.step(f, dt);
      this.telemetry = this.landing.telemetry;
      const before = this.state;
      this.state = this.landing.pilot?.phase ?? this.landing.state;
      if (this.state === 'go-around' && before !== 'go-around') {
        this.why = BROKEN_OFF[this.landing.pilot?.abort?.reasons[0] ?? ''] ?? '';
        this.message = this.why;
      } else if (this.state === 'failed')
        this.message = this.landing.faultMessage ? toldOf(this.landing.faultMessage) : this.message;
      if (!this.landing.pilot) {
        this.owner = null;
        this.pilot = null;
        this.generation++;
      }
      return commands;
    }
    const pilot = this.pilot;
    if (this.landing.state === 'ready') {
      if (!this.landing.readyFor(f)) {
        this.recover('着陸の計画が間に合いませんでした');
      } else {
        if (!pilot) throw TypeError('No return in progress');
        pilot.stop('handoff');
        try {
          this.landing.start(f);
          this.state = 'approach';
          return this.landing.step(f, dt);
        } catch (error) {
          this.message = error instanceof Error ? error.message : String(error);
          this.stop('fault');
          return {};
        }
      }
    }
    if (!pilot) throw TypeError('No return in progress');
    const commands = pilot.update(f, dt);
    this.telemetry = pilot.telemetry;
    if (!pilot.running && pilot.reason === 'landed') {
      this.stop('landed');
      // (Nobody is at the stick: it stays where it has come down.)
      f.throttle = 0;
      f.brake = true;
      this.message = '滑走路の外に降りました';
      return {};
    }
    if (!pilot.running) {
      this.message = pilot.faultMessage;
      this.stop('fault');
      return {};
    }
    if (pilot.phase.startsWith('recovery')) {
      this.why = pilot.recoveryReason ?? '';
      this.message = this.why;
      if (this.pending || this.landing.state !== 'idle') this.recover(pilot.recoveryReason);
      else if (pilot.phase === 'recovery-hold') return this.retry(f, dt);
      this.state = pilot.phase;
      return commands;
    }
    if (pilot.phase === 'capture' && !this.pending && this.landing.state === 'idle') this.prepare(f);
    else if (!this.pending) this.state = pilot.phase;
    return commands;
  }
  /** Starts the return again from where the recovery holds, up to RETURN_ATTEMPTS approaches in all. */
  retry(f: Flight, dt: number): AutopilotCommands {
    if (this.attempts >= RETURN_ATTEMPTS) {
      this.message =
        `${RETURN_ATTEMPTS}回進入しても着陸できませんでした · 手動操縦へ` + (this.why && ` · ${this.why}`);
      this.stop('fault');
      return {};
    }
    this.landing.stop('manual');
    this.pilot?.stop('handoff');
    try {
      this.pilot = new ReturnPilot(f, this.settings);
    } catch (error) {
      this.message = (error instanceof Error ? error.message : String(error)) + ' · 再進入できません';
      this.stop('fault');
      return {};
    }
    this.attempts++;
    this.generation++;
    this.pending = null;
    this.state = 'return';
    this.message = `再進入 ${this.attempts}/${RETURN_ATTEMPTS}` + (this.why && ` · ${this.why}`);
    return this.pilot.update(f, dt);
  }
}
