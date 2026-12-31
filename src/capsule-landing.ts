// The capsule's landing on the home planet: a burn off the orbit aimed at the target with the drag of the
// air in it (capsule-plan.ts), a small correction, the service stage left behind, heat shield first through
// the air, and down under the parachute, which opens by its own safe conditions (recovery.ts). It commands
// what the player commands. An attitude key overrides it while it is held.
import {partedText} from './tether.js';
import * as T from 'three';
import {returnStages, type ReturnStages} from './return-stages.js';
import {holdAttitude} from './attitude-hold.js';
import {angularAcceleration, attitudeAuthority, turnTimeLeft} from './attitude-authority.js';
import {wheelsFallShort} from './autopilot-power.js';
import {SEPARATE, forecastEntry, airIn, type Capsule, type EntryForecast} from './capsule-forecast.js';
import {aimEntry, planEntry, type EntryPlan} from './capsule-plan.js';
import {spec} from './catalog.js';
import {PRIMARY, bodyState, referenceBody, type CelestialBody} from './celestial.js';
import {landsByChute} from './planet-air.js';
import {groundHeight} from './terrain.js';
import type {Flight} from './core.js';
import {availableEngineForce} from './descent.js';
import {canControl} from './fleet.js';
import {burnPace} from './lander-forecast.js';
import {LandingRefusal} from './landing-reach.js';
import {fall, groundVelocity, type Motion} from './lander-guidance.js';
import {attitudeTarget} from './navigation.js';
import {burnStages, stagedBurnTime} from './burn-estimate.js';
import type {LandingSettings} from './lander-settings.js';
import {SLEW, SLEWED, motionOf} from './rocket-landing.js';
import {overWater} from './surface-frame.js';
import {bodyOf, pointBelow, pointFromUnit, pointUnit, type SurfacePoint} from './surface-point.js';
import {probeRelease} from './probe-release.js';
import {solidBurning, SOLID_BURNING} from './resources.js';
import {noseRate, thrustTurn, turnLead} from './thrust-turn.js';
const DEG = 180 / Math.PI;
export type CapsulePhase = 'wait' | 'burn' | 'coast' | 'entry' | 'chute' | 'down';
export interface PlannedEntry {
  plan: EntryPlan;
  stages: ReturnStages;
  diverted: boolean;
  lead: number;
}
export class CapsuleLanding {
  owner: Flight | null = null;
  state = 'idle';
  message = '';
  phase: CapsulePhase = 'wait';
  target: SurfacePoint | null = null;
  unit = new T.Vector3(0, 1, 0);
  /** Where it comes down. */
  body: CelestialBody = PRIMARY;
  forecast: EntryForecast | null = null;
  manual = false;
  diverted = false;
  spent = 0;
  /** Universal time of what the wait ends with: the burn, the separation or the air. */
  event = NaN;
  aim: T.Vector3 | null = null;
  off = 0;
  /** On a large turn that is not over yet. */
  slewing = false;
  turning = false;
  byThrust = false;
  /** The Δv of the burn that is next or on (m/s). */
  rest: T.Vector3 | null = null;
  /** The orbit is left; what is burnt now corrects the place. */
  leaving = false;
  /** The burn that is next or on turns the orbit over the target; the way down is begun after it. */
  plane = false;
  /** Δv of the burn that begins the way down, while the orbit is still to be turned (m/s). */
  after = 0;
  separated = false;
  capsule: Capsule | null = null;
  private stages: ReturnStages | null = null;
  private lead = 60;
  private judged = -Infinity;
  private looked = -Infinity;
  private contact = NaN;
  private refined = false;
  private trimmed = false;
  private harm = 0;
  private lasting = 0;
  /** The way home from here, planned and flown ahead without touching the craft; throws why there is none. */
  static plan(f: Flight, settings: LandingSettings, fallback = false): PlannedEntry {
    if (!canControl(f)) throw Error('操縦できる機体が必要です');
    if (partedText(f)) throw Error(partedText(f));
    if (f.landed || f.telemetry.groundContact) throw Error('すでに地上にいます');
    if (solidBurning(f)) throw Error(SOLID_BURNING);
    const body = referenceBody(f.pos, f.universalTime);
    if (!landsByChute(body))
      throw Error('パラシュートで降りられるのは、大気の濃い惑星（母星とオボロ）だけです');
    if (settings.target && settings.target.body !== body.id)
      throw Error(
        body.id === PRIMARY.id
          ? '目標地点は' + bodyOf(settings.target.body).name + 'です。いまは母星の近くにいます'
          : '目標地点は' + bodyOf(settings.target.body).name + 'です。いまは' + body.name + 'の近くにいます'
      );
    const stages = returnStages(f, body);
    if (typeof stages === 'string') throw Error(stages);
    const m = motionOf(f, body),
      a = angularAcceleration(attitudeAuthority(f.parts, {fuel: f.fuel, rcs: f.rcsEnabled})),
      turn = turnTimeLeft(180, 0, Math.min(a.x, a.z)),
      lead = Math.min(150, 20 + (Number.isFinite(turn) ? turn * 1.2 : 80)),
      burning = burnStages(f),
      left = burning.reduce((sum, s) => sum + s.dv, 0),
      ask = (unit: T.Vector3 | null) =>
        planEntry(m, unit, stages.capsule, lead, left * 0.95, {
          lasting: v => stagedBurnTime(burning, v) ?? 0
        });
    let plan = ask(settings.target ? pointUnit(settings.target) : null),
      diverted = false;
    if ('refusal' in plan && settings.target && fallback) {
      const other = ask(null);
      if (!('refusal' in other)) [plan, diverted] = [other, true];
      else plan = other;
    }
    if ('refusal' in plan) throw new LandingRefusal(plan.refusal, plan.near);
    return {plan, stages, diverted, lead};
  }
  start(f: Flight, settings: LandingSettings, fallback = false): void {
    if (this.owner) throw Error('実行中の自動着陸を停止してください');
    const {plan, stages, diverted, lead} = CapsuleLanding.plan(f, settings, fallback),
      body = referenceBody(f.pos, f.universalTime),
      m = motionOf(f, body);
    this.body = body;
    f.throttle = 0;
    f.maneuver = null;
    f.transferGuide = null;
    this.owner = f;
    this.state = 'running';
    this.message = '';
    this.target = diverted ? null : settings.target;
    this.unit = plan.unit;
    this.forecast = plan.forecast;
    this.diverted = diverted;
    this.stages = stages;
    this.capsule = stages.capsule;
    this.separated = !stages.presses;
    this.lead = lead;
    this.spent = 0;
    this.manual = this.turning = this.byThrust = this.refined = this.leaving = this.trimmed = false;
    this.aim = null;
    this.judged = this.looked = -Infinity;
    this.contact = NaN;
    this.harm = f.failureEvents.length;
    this.take(f, plan, m);
  }
  private take(f: Flight, plan: EntryPlan, m: Motion): void {
    const next = plan.plane ?? plan.burn;
    this.plane = !!plan.plane;
    this.after = plan.plane ? (plan.burn?.deltaV.length() ?? 0) : 0;
    this.forecast = plan.forecast;
    this.rest = next?.deltaV ?? null;
    this.lasting = this.rest ? (stagedBurnTime(burnStages(f), this.rest.length()) ?? 0) : 0;
    this.phase = next ? 'wait' : 'coast';
    this.event = next
      ? next.time - this.lasting / 2
      : m.t + Math.max(0, (airIn(m, this.body) ?? 0) - SEPARATE);
  }
  stop(state = 'cancelled', message = '中止'): void {
    const f = this.owner;
    if (!f) return;
    f.throttle = 0;
    holdAttitude(f);
    this.owner = null;
    this.state = state;
    this.message = message;
    this.turning = false;
  }
  get place(): SurfacePoint {
    return pointFromUnit(this.body.id, this.unit);
  }
  get miss(): number {
    return this.forecast ? this.forecast.place.angleTo(this.unit) * this.body.radius : NaN;
  }
  /** Flies the rest ahead again, for the readouts. */
  look(): EntryForecast | null {
    const f = this.owner;
    // Until the orbit is turned the plan stands: from this orbit there is no way down yet.
    if (!f || !this.capsule || this.plane || this.phase === 'down' || f.universalTime === this.looked)
      return this.forecast;
    this.looked = f.universalTime;
    let m = motionOf(f, this.body);
    if (this.rest && (this.phase === 'wait' || this.phase === 'burn')) {
      m = this.phase === 'wait' ? fall(m, Math.max(0, this.event + this.lasting / 2 - m.t), this.body) : m;
      m.v.add(this.rest);
    }
    const chute = [...f.chutes.values()].sort((a, b) => b.fraction - a.fraction)[0];
    this.forecast = forecastEntry(m, this.capsule, this.separated ? chute : undefined) ?? this.forecast;
    return this.forecast;
  }
  step(f: Flight, dt: number, manual = false): void {
    if (!this.owner) return;
    if (f !== this.owner) return this.stop('cancelled', '機体の切り替え');
    if (!Number.isFinite(dt) || dt < 0) return this.stop('failed', '無効な時間刻み');
    if (dt === 0) return;
    if (f.crashed || f.failureEvents.length > this.harm) return this.stop('failed', '機体が損傷しました');
    if (!canControl(f)) return this.stop('failed', '機体の制御を失いました');
    if (referenceBody(f.pos, f.universalTime).id !== this.body.id)
      return this.stop(
        'failed',
        this.body.id === PRIMARY.id ? '母星の重力圏を離れました' : this.body.name + 'の重力圏を離れました'
      );
    this.manual = manual;
    this.spent += (f.lastThrust / f.stats.mass) * dt;
    f.sas = true;
    f.sasMode = 'hold';
    const m = motionOf(f, this.body),
      height = m.r.length() - this.body.radius - groundHeight(f.pos, f.universalTime, this.body),
      wind = m.v.clone().sub(groundVelocity(this.body, m.r));
    if (this.phase === 'wait') this.wait(f, m);
    else if (this.phase === 'burn') this.burn(f, m, dt);
    else if (this.phase === 'coast') this.coast(f, m, height, wind);
    else if (this.phase !== 'down') this.fly(f, m, height, wind);
    else this.settle(f, wind);
  }
  private point(f: Flight, direction: T.Vector3): number {
    this.aim = direction.clone().normalize();
    f.holdQ = attitudeTarget(f.q, new T.Vector3(0, 1, 0), this.aim) ?? f.q.clone();
    this.off = new T.Vector3(0, 1, 0).applyQuaternion(f.q).angleTo(this.aim);
    this.slewing = this.off > (this.slewing ? SLEWED : SLEW);
    return this.off;
  }
  /** Points the nose for the burn; wheels without electricity leave it to a weak burn just before (thrust-turn.ts). */
  private prepare(f: Flight, direction: T.Vector3, left: number): void {
    const angle = this.point(f, direction) * DEG;
    f.throttle = 0;
    if (this.manual) {
      this.turning = false;
      return;
    }
    if (Math.abs(f.universalTime - this.judged) < 1 && !this.turning) return;
    this.judged = f.universalTime;
    const turn =
      this.turning || (angle > 1.5 && wheelsFallShort(f, angle, left))
        ? thrustTurn(f, Math.max(angle, 5))
        : null;
    this.turning = !!turn && left < turnLead(turn) + 5 && left > -60 && !(angle < 1.5 && noseRate(f) < 0.3);
    this.byThrust = !!turn;
    if (turn && !this.turning && angle > 1.5) f.holdQ = f.q.clone();
    if (turn && this.turning) f.throttle = turn.throttle;
  }
  /** The stage that burns is lit; false when none is left before the capsule stands alone. */
  private lit(f: Flight): boolean {
    for (let i = 0; i < 9 && !availableEngineForce(f, 0, 0).lengthSq(); i++) {
      if (!this.stages || !this.stages.presses) break;
      const ahead = f.parts.some(p => spec(p).thrust && p.stage > f.stage);
      if (f.started && !ahead) break;
      const before = f.stage;
      f.stageNext();
      this.stages.presses -= f.stage - before;
    }
    return availableEngineForce(f, 0, 0).lengthSq() > 0;
  }
  /**
   * A probe with a braking stage of its own is let go before anything burns: the ship that brought it stays in its
   * orbit. The nose points the way of the burn by then, so that the probe leaves it behind.
   */
  private letGo(f: Flight, left: number): void {
    const at = probeRelease(f.parts, f.stage);
    if (at === null || !this.stages || (this.off > 2 / DEG && left > 20)) return;
    for (let before = f.stage - 1; f.stage < at && f.stage > before;) {
      before = f.stage;
      f.stageNext();
      this.stages.presses -= f.stage - before;
    }
    // Its own engine is weaker or stronger than the ship's: the burn stays centred on its moment.
    if (this.rest) {
      const lasting = stagedBurnTime(burnStages(f), this.rest.length()) ?? this.lasting;
      this.event += (this.lasting - lasting) / 2;
      this.lasting = lasting;
    }
  }
  private wait(f: Flight, m: Motion): void {
    const left = this.event - m.t;
    if (!this.rest) {
      this.phase = 'coast';
      return;
    }
    if (left < 40 && !this.plane) this.letGo(f, left);
    if (left < 40 && !this.lit(f)) return this.stop('failed', '減速噴射に使えるエンジンと燃料がありません');
    // Aimed once more from the orbit as it is shortly before the burn, when nothing pushes any more.
    if (!this.refined && !this.plane && left < 30 && this.capsule && this.target) {
      this.refined = true;
      const at = fall(m, Math.max(0, left + this.lasting / 2), this.body),
        aimed = aimEntry(at, this.unit, this.capsule, this.rest);
      if (aimed && aimed.off < 3000) this.rest = aimed.deltaV;
    }
    this.prepare(f, this.rest, left);
    if (left <= 0 && !this.manual && (this.off < 2 / DEG || left < -90)) {
      this.phase = 'burn';
      this.turning = false;
    }
  }
  private burn(f: Flight, m: Motion, dt: number): void {
    if (!this.rest) throw TypeError('No entry burn');
    const full = f.lastThrust / f.stats.mass,
      nose = new T.Vector3(0, 1, 0).applyQuaternion(f.q),
      most = availableEngineForce(f, 0, 0).length() / f.stats.mass;
    // What the engine gave in the last step is off the rest.
    if (full) this.rest.addScaledVector(nose, -full * dt);
    const size = this.rest.length(),
      along = this.rest.dot(nose);
    if (!most && size > 1) {
      if (this.lit(f)) return;
      return this.stop('failed', '燃料切れ · 降下噴射が終わっていません');
    }
    if (size > 0.8 || !this.aim) this.point(f, this.rest);
    else this.point(f, this.aim);
    if (size < 0.004 || along <= 0.001 || !most) {
      f.throttle = 0;
      if (this.plane) return this.onward(f, m);
      const first = !this.leaving;
      this.leaving = true;
      this.rest = null;
      this.phase = 'coast';
      this.aim = null;
      this.looked = -Infinity;
      // Lighter by the propellant: the separation pushes otherwise.
      const now = this.separated ? '' : returnStages(f, this.body);
      if (typeof now !== 'string') [this.stages, this.capsule] = [now, now.capsule];
      this.look();
      // Without a target the capsule was aimed at the place where this burn leads.
      if (!this.target && first && this.forecast) this.unit = this.forecast.place;
      this.event = m.t + Math.max(0, (airIn(m, this.body) ?? 0) - SEPARATE);
      return;
    }
    const pace = Math.min(burnPace(along, most), Math.max(0.04, along)) / most,
      off = this.off * DEG;
    f.throttle = this.manual && off > 6 ? 0 : off < 12 ? pace : off < 60 ? 0.02 : 0;
  }
  /** The orbit is turned: the way down is worked out from the orbit the burn has left. */
  private onward(f: Flight, m: Motion): void {
    const now = returnStages(f, this.body);
    if (typeof now === 'string') return this.stop('failed', now);
    const burning = burnStages(f),
      plan = planEntry(
        m,
        this.unit,
        now.capsule,
        this.lead,
        burning.reduce((sum, s) => sum + s.dv, 0) * 0.95,
        {lasting: v => stagedBurnTime(burning, v) ?? 0, until: this.lead + 2 * bodyPeriod(m, this.body)}
      );
    if ('refusal' in plan) return this.stop('failed', plan.refusal);
    [this.stages, this.capsule] = [now, now.capsule];
    this.separated = !now.presses;
    this.aim = null;
    this.judged = this.looked = -Infinity;
    this.take(f, plan, m);
  }
  private coast(f: Flight, m: Motion, height: number, wind: T.Vector3): void {
    const air = airIn(m, this.body);
    f.throttle = 0;
    if (air === null && height > this.body.atmosphereTop)
      return this.stop('failed', '大気へ降りる軌道になっていません');
    this.event = m.t + Math.max(0, (air ?? 0) - SEPARATE);
    this.point(f, wind.clone().negate());
    const left = this.event - m.t;
    // One correction, once the burn's own thrust has died away, while the engine is still there.
    if (
      this.leaving &&
      !this.trimmed &&
      this.target &&
      !this.separated &&
      this.capsule &&
      left > this.lead + 40
    ) {
      const at = fall(m, this.lead + 10, this.body),
        aimed = aimEntry(at, this.unit, this.capsule),
        size = aimed?.deltaV.length() ?? 0;
      this.trimmed = true;
      if (aimed && size > 0.01 && size < 30 && this.miss > 200) {
        this.rest = aimed.deltaV;
        this.lasting = 0;
        this.refined = false;
        this.event = at.t;
        this.phase = 'wait';
        this.aim = null;
        return;
      }
    }
    // Climbing craft wait for the way down; in the air below its top there is no time to lose.
    const down = wind.dot(m.r) < 0;
    if (down && left <= 0) {
      this.separate(f);
      this.phase = 'entry';
    }
  }
  private separate(f: Flight): void {
    if (!this.separated) {
      // (A stage that still pushed would follow.)
      f.throttle = 0;
      const target = f.stage + (this.stages?.presses ?? 0);
      for (let before = f.stage - 1; f.stage < target && f.stage > before;) {
        before = f.stage;
        f.stageNext();
      }
      this.separated = true;
    }
    f.throttle = 0;
    // (Where the air is hot they wait until the ground is near.)
    if (this.capsule?.release === undefined) f.armParachutes();
    if (this.capsule) this.capsule = {...this.capsule, kick: 0};
  }
  private fly(f: Flight, m: Motion, height: number, wind: T.Vector3): void {
    const chute = [...f.chutes.values()].some(c => c.status === 'reefed' || c.status === 'open'),
      up = m.r.clone().normalize();
    f.throttle = 0;
    if (this.capsule?.release !== undefined && height < this.capsule.release) f.armParachutes();
    this.phase = chute ? 'chute' : 'entry';
    this.event = this.forecast ? (chute ? this.forecast.touchdown : this.forecast.open) : NaN;
    this.point(f, wind.length() > 150 && !chute ? wind.clone().negate() : up);
    if (f.landed || (height < 3 && wind.length() < 2 && overWater(f.pos, f.universalTime))) {
      this.phase = 'down';
      this.contact = f.universalTime;
      holdAttitude(f);
    }
  }
  private settle(f: Flight, wind: T.Vector3): void {
    f.throttle = 0;
    const water = overWater(f.pos, f.universalTime);
    if (f.landed || (water && wind.length() < 2 && f.universalTime - this.contact > 1)) {
      if (this.forecast) {
        const at = motionOf(f, this.body);
        this.forecast = {
          ...this.forecast,
          touchdown: this.contact,
          place: pointUnit(pointBelow(at.r.add(bodyState(this.body, at.t).position), at.t, this.body.id))
        };
      }
      this.stop('complete', water ? '着水しました' : '着陸しました');
    } else if (f.universalTime - this.contact > 60) this.stop('failed', '接地しましたが機体が静止しません');
  }
}
/** Seconds of one orbit round the home planet. */
const bodyPeriod = (m: Motion, body: CelestialBody): number =>
  2 *
  Math.PI *
  Math.sqrt((body.mu / Math.max(1, 2 * (body.mu / m.r.length() - m.v.lengthSq() / 2))) ** 3 / body.mu);
