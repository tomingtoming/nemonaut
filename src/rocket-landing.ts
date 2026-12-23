// The powered landing autopilot, after MechJeb's Landing Guidance: from an orbit, a flyby or a fall to a
// target on the ground, or to a place of its own choice. It lowers the orbit over the target, coasts,
// corrects the path, lights the braking burn at the last sensible moment, goes down the last metres upright
// and cuts the engine on the ground. The laws are in lander-guidance.ts, the way down in lander-plan.ts,
// the same laws flown ahead in lander-forecast.ts. It commands what the player commands: throttle, staging,
// gear and the attitude the SAS holds. While the player holds an attitude key the core steers by it; the
// throttle goes on and the attitude is taken back afterwards (see `manual` in step()).
import * as T from 'three';
import {PARTS} from './catalog.js';
import {partCenter, partRotation} from './aero.js';
import {boxCorners} from './part-frame.js';
import {angularAcceleration, attitudeAuthority, turnTimeLeft} from './attitude-authority.js';
import {holdAttitude} from './attitude-hold.js';
import {wheelsFallShort} from './autopilot-power.js';
import {burnStages} from './burn-estimate.js';
import {bodyState, referenceBody, type CelestialBody} from './celestial.js';
import {centerOfMass} from './center-of-mass.js';
import {descendants, type Flight} from './core.js';
import {availableEngineForce} from './descent.js';
import {canControl} from './fleet.js';
import {
  BRAKED,
  brakingDue,
  gateHeight,
  Thrust,
  againstWind,
  brakingDemand,
  brakingTime,
  fall,
  finalDemand,
  goalUnit,
  groundVelocity,
  type Goal,
  type Motion
} from './lander-guidance.js';
import {
  BURN_DONE,
  STEADY,
  burnGoal,
  brakingNeed,
  burnPace,
  fixedUnit,
  forecastLanding,
  naturalPlace,
  passage,
  type LanderBurn,
  type LanderCraft,
  type LandingForecast
} from './lander-forecast.js';
import {LandingRefusal} from './landing-reach.js';
import {falling, planLanding, type LanderPlan} from './lander-plan.js';
import type {LandingSettings} from './lander-settings.js';
import {setGear, hasRetractableGear} from './landing-gear.js';
import {attitudeTarget} from './navigation.js';
import {atmosphere} from './planet.js';
import {engineMaxThrust, solidBurning, solidUnspent, SOLID_BURNING} from './resources.js';
import {overWater} from './surface-frame.js';
import {separationDue} from './stage-fuel.js';
import {bodyOf, pointFromUnit, pointUnit, type SurfacePoint} from './surface-point.js';
import {noseRate, thrustTurn, turnLead} from './thrust-turn.js';
const DEG = 180 / Math.PI;
/** How much further than the attitude error, and by what of the rate (s), the SAS is asked to turn in the wind. */
const STIFF = 5,
  STIFF_RATE = 1.75;
/** Off the wanted direction by this much (rad) a turn begins, and is over. */
export const SLEW = Math.PI / 9,
  SLEWED = Math.PI / 36;
/** Throttle whose gimbal turns a craft back that the wind is turning over. */
const STEADYING = 0.5;
export type LandingPhase = 'wait' | 'burn' | 'coast' | 'brake' | 'final' | 'down';
export function motionOf(f: Flight, body: CelestialBody = referenceBody(f.pos, f.universalTime)): Motion {
  const at = bodyState(body, f.universalTime);
  return {
    r: centerOfMass(f).sub(at.position),
    v: f.vel.clone().sub(at.velocity),
    t: f.universalTime
  };
}
/** How high the centre of mass stands over the lowest part of an upright craft. */
export function standHeight(f: Pick<Flight, 'parts' | 'stats'>): number {
  let lowest = Infinity;
  for (const p of f.parts) {
    const rotation = partRotation(p),
      center = partCenter(p);
    for (const corner of boxCorners(PARTS[p.type].size))
      lowest = Math.min(lowest, corner.applyQuaternion(rotation).add(center).y);
  }
  return f.stats.com.y - lowest;
}
/** Whether the lowest parts of an upright craft are its landing legs. */
function standsOnLegs(parts: Flight['parts']): boolean {
  let legs = Infinity,
    rest = Infinity;
  for (const p of parts) {
    const low = partCenter(p).y - PARTS[p.type].size[1] / 2;
    if (PARTS[p.type].landingLeg) legs = Math.min(legs, low);
    else rest = Math.min(rest, low);
  }
  return legs < rest + 0.05;
}
/** The parts that stay when the lit stage is dropped for the next one with an engine. */
function withoutStage(f: Flight): Flight['parts'] {
  const next = Math.min(
      ...f.parts
        .filter(p => p.stage > f.stage && PARTS[p.type].thrustMedium === 'independent')
        .map(p => p.stage)
    ),
    gone = new Set(
      f.parts
        .filter(p => p.parent && PARTS[p.type].decoupler && p.stage > f.stage && p.stage <= next)
        .flatMap(p => [...descendants(f.parts, p.id)])
    );
  return f.parts.filter(p => !gone.has(p.id));
}
/** What the laws know of the craft: its stages, and what the air of the ground leaves and adds. */
export function craftOf(f: Flight, body: CelestialBody): LanderCraft {
  const stages = burnStages(f);
  let share = 1,
    drag = 0,
    hold: LanderCraft['hold'] = null;
  if (body.atmosphereTop) {
    const air = atmosphere(0),
      vacuum = availableEngineForce(f, 0, 0).length();
    if (vacuum) share = availableEngineForce(f, air.density, air.pressure).length() / vacuum;
    drag = f.bodyAerodynamics.dragArea(new T.Vector3(0, -1, 0), 0.3) / f.stats.mass;
    hold = windHold(f);
  }
  return {
    thrust: (endless = false) => new Thrust(stages, share, endless),
    drag,
    hold,
    covered: !standsOnLegs(f.parts) && standsOnLegs(withoutStage(f))
  };
}
/** Half of what the wheels and the gimbal at half thrust can give, against the moment of the air on the craft. */
function windHold(f: Flight): LanderCraft['hold'] {
  const tail = 10 / DEG,
    {moment, normal} = f.bodyAerodynamics.forceArea(new T.Vector3(0, -Math.cos(tail), Math.sin(tail)), 0.3),
    arm = moment.sub(f.stats.com.clone().cross(normal)).length() / tail,
    thrust = new Map(
      f.parts.filter(p => f.active.has(p.id) && PARTS[p.type].thrust).map(p => [p.id, engineMaxThrust(p) / 2])
    ),
    a = attitudeAuthority(f.parts, {fuel: f.fuel, thrust, wheels: f.reactionEnabled ? 1 : 0}),
    torque = (a.wheels + Math.min(a.gimbal.x, a.gimbal.z)) / 2;
  return pressure => T.MathUtils.clamp(torque / Math.max(1, arm * pressure), 2 / DEG, Math.PI);
}
/** Seconds the craft needs to turn its nose by `angle` degrees and settle. */
function turnSeconds(f: Flight, angle: number): number {
  const a = angularAcceleration(
      attitudeAuthority(f.parts, {
        fuel: f.fuel,
        wheels: f.reactionEnabled ? (f.telemetry.power?.ratio ?? 1) : 0,
        rcs: f.rcsEnabled
      })
    ),
    seconds = turnTimeLeft(angle, 0, Math.min(a.x, a.z));
  return Math.min(240, (Number.isFinite(seconds) ? seconds : 60) * 1.15);
}
/** A craft that takes longer than this for a turn of 60° swings about the way it should come down (flown). */
const TOO_SLOW = 15;
/** Seconds of a turn by 60° as the SAS makes it while the engine carries the weight: how fast the last metres can steer. */
export function swingSeconds(f: Flight, body: CelestialBody): number {
  const engines = f.parts.filter(p => f.active.has(p.id) && PARTS[p.type].thrustMedium === 'independent'),
    weight = (f.stats.mass * body.mu) / body.radius ** 2,
    a = angularAcceleration(
      attitudeAuthority(f.parts, {
        fuel: f.fuel,
        thrust: new Map(engines.map(p => [p.id, weight / 2 / engines.length])),
        wheels: f.reactionEnabled ? 1 : 0,
        rcs: f.rcsEnabled
      })
    );
  return 3.4 * Math.sqrt(60 / Math.max(1e-3, Math.min(a.x, a.z)));
}
/** The engine that will brake lies in a stage that is not lit yet. */
const needsIgnition = (f: Flight): boolean =>
  !f.started ||
  !f.parts.some(
    p =>
      f.active.has(p.id) &&
      PARTS[p.type].thrustMedium === 'independent' &&
      !!f.networks.network.get(p.id)?.tanks.some(t => (f.fuel.get(t.id) ?? 0) > 0.001)
  );
const thrustAhead = (f: Flight): boolean =>
  f.parts.some(
    p => PARTS[p.type].thrust && PARTS[p.type].thrustMedium === 'independent' && p.stage > f.stage
  );
/** Why a powered landing cannot be flown with this craft wherever it is; '' when it can. */
export function landingCraftRefusal(f: Flight): string {
  if (!canControl(f)) return '操縦できる機体が必要です';
  if (!f.rocketAxes) return '縦に着陸するロケットだけが対象です（航空機は滑走路の自動着陸）';
  if (f.landed || f.telemetry.groundContact) return 'すでに地上にいます';
  if (solidBurning(f)) return SOLID_BURNING;
  if (solidUnspent(f)) return '固体モーターを積んだままでは推力を調整できません。先に切り離してください';
  return '';
}
export interface PlannedLanding {
  plan: LanderPlan;
  diverted: boolean;
  lead: number;
}
export class RocketLanding {
  owner: Flight | null = null;
  state = 'idle';
  message = '';
  phase: LandingPhase = 'wait';
  goal: Goal | null = null;
  target: SurfacePoint | null = null;
  burns: LanderBurn[] = [];
  forecast: LandingForecast | null = null;
  /** The player is holding an attitude key (the last step). */
  manual = false;
  /** The target was out of reach on the way, and another place is flown to. */
  diverted = false;
  /** Δv the engine has given since the start (m/s). */
  spent = 0;
  /** The way down is begun: a burn that is still to come corrects it. */
  lowered = false;
  /** Universal time of the ignition the wait ends with. */
  event = NaN;
  /** Where the nose is wanted, and how far off it is (rad). */
  aim: T.Vector3 | null = null;
  off = 0;
  /** On a large turn that is not over yet. */
  slewing = false;
  /** The weak burn that turns the craft because its wheels have no electricity. */
  turning = false;
  /** That burn is what will turn it before the next ignition: until then nothing needs electricity. */
  byThrust = false;
  /** Seconds of braking left. */
  time = NaN;
  private passing = NaN;
  private craft: LanderCraft | null = null;
  private crafted = -Infinity;
  private judged = -Infinity;
  private looked = -Infinity;
  private last = Infinity;
  private strained = 0;
  private corrected = false;
  private settled = false;
  private lead = 60;
  private contact = NaN;
  private steadying = false;
  private crew = 0;
  private harm = 0;
  /**
   * The landing from the state the craft is in, planned and flown ahead without touching it; throws the reason
   * when it cannot be done. `fallback`: a target that is out of reach is given up for the place the craft can
   * still reach (going on after a stop).
   */
  static plan(f: Flight, settings: LandingSettings, fallback = false): PlannedLanding {
    const refusal = landingCraftRefusal(f);
    if (refusal) throw Error(refusal);
    const body = referenceBody(f.pos, f.universalTime),
      m = motionOf(f, body);
    if (settings.target && settings.target.body !== body.id)
      throw Error(
        '目標地点は' + bodyOf(settings.target.body).name + 'です。いまは' + body.name + 'の近くにいます'
      );
    if (body.id === 'planet' && !falling(m, body))
      throw Error('エンジンだけで軌道から母星へは降りられません。パラシュートのあるカプセルが必要です');
    const lead = Math.min(120, 12 + turnSeconds(f, 180)),
      turn = swingSeconds(f, body),
      craft = craftOf(f, body),
      stand = standHeight(f);
    if (turn > TOO_SLOW && !needsIgnition(f))
      throw Error(
        '機体が重く、向きを変えるのが遅すぎて安全に降りられません（RCSを入れるか、下の段を切り離してください）'
      );
    const ask = (unit: T.Vector3 | null) =>
      planLanding(m, {body, unit, stand, touchdown: settings.touchdown, lead, turn}, craft);
    let plan = ask(settings.target ? pointUnit(settings.target) : null),
      diverted = false;
    if ('refusal' in plan && settings.target && fallback) {
      const other = ask(null);
      if (!('refusal' in other)) [plan, diverted] = [other, true];
      else plan = other;
    }
    if ('refusal' in plan) throw new LandingRefusal(plan.refusal, plan.near);
    return {plan, diverted, lead};
  }
  /** Starts what plan() worked out. */
  start(f: Flight, settings: LandingSettings, fallback = false): void {
    if (this.owner) throw Error('実行中の自動着陸を停止してください');
    const {plan, diverted, lead} = RocketLanding.plan(f, settings, fallback);
    // Another pilot's thrust would spoil the plan before the first step.
    f.throttle = 0;
    f.maneuver = null;
    f.transferGuide = null;
    this.owner = f;
    this.state = 'running';
    this.message = '';
    this.manual =
      this.lowered =
      this.corrected =
      this.settled =
      this.turning =
      this.steadying =
      this.byThrust =
        false;
    this.diverted = diverted;
    this.target = diverted ? null : settings.target;
    this.spent = this.strained = 0;
    this.lead = lead;
    this.crafted = this.judged = this.looked = -Infinity;
    this.last = Infinity;
    this.contact = this.time = NaN;
    this.crew = f.parts.length;
    this.harm = f.failureEvents.length;
    this.take(plan);
  }
  private take(plan: LanderPlan): void {
    this.goal = plan.goal;
    this.burns = [...plan.burns];
    this.forecast = plan.forecast;
    this.phase = this.burns.length ? 'wait' : 'coast';
    this.event = plan.forecast.burns[0]?.start ?? plan.forecast.ignition;
    this.passing = NaN;
    this.aim = null;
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
  /** The place on the ground the landing is flown to. */
  get place(): SurfacePoint | null {
    return this.goal && pointFromUnit(this.goal.body.id, this.goal.unit);
  }
  /** Flies the rest ahead again (for the readouts, a few times a second at most). */
  look(): LandingForecast | null {
    const f = this.owner,
      g = this.goal;
    if (!f || !g || this.phase === 'down' || f.universalTime === this.looked) return this.forecast;
    this.looked = f.universalTime;
    this.forecast = forecastLanding(motionOf(f, g.body), g, this.craftNow(f, g), this.burns, {
      braking: this.phase === 'brake' ? Math.max(0.5, this.time) : null,
      final: this.phase === 'final',
      passing: this.passing
    });
    return this.forecast;
  }
  private craftNow(f: Flight, g: Goal): LanderCraft {
    if (!this.craft || Math.abs(f.universalTime - this.crafted) > 1 || f.parts.length !== this.crew) {
      this.craft = craftOf(f, g.body);
      this.crafted = f.universalTime;
      if (f.parts.length !== this.crew) {
        this.crew = f.parts.length;
        g.stand = standHeight(f);
      }
    }
    return this.craft;
  }
  /** `manual`: the player holds an attitude key this step (the core then follows the player). */
  step(f: Flight, dt: number, manual = false): void {
    if (!this.owner) return;
    if (f !== this.owner) return this.stop('cancelled', '機体の切り替え');
    if (!Number.isFinite(dt) || dt < 0) return this.stop('failed', '無効な時間刻み');
    if (dt === 0) return;
    if (f.crashed || f.failureEvents.length > this.harm) return this.stop('failed', '機体が損傷しました');
    if (!canControl(f)) return this.stop('failed', '機体の制御を失いました');
    const g = this.goal;
    if (!g) throw TypeError('No landing goal');
    if (referenceBody(f.pos, f.universalTime).id !== g.body.id)
      return this.stop('failed', g.body.name + 'の重力圏を離れました');
    this.manual = manual;
    this.spent += (f.lastThrust / f.stats.mass) * dt;
    f.sas = true;
    f.sasMode = 'hold';
    if (this.phase !== 'down' && !this.keepThrust(f)) return;
    const m = motionOf(f, g.body),
      height = m.r.length() - g.body.radius - g.stand,
      air = atmosphere(g.body.atmosphereTop ? height : Infinity),
      force = g.body.atmosphereTop
        ? availableEngineForce(f, air.density, air.pressure)
        : availableEngineForce(f, 0, 0),
      full = force.length() / f.stats.mass,
      axis = force.lengthSq() ? force.normalize() : new T.Vector3(0, 1, 0);
    if (this.phase !== 'down' && (f.telemetry.groundContact || height < 0.04)) {
      this.phase = 'down';
      this.contact = f.universalTime;
      f.throttle = 0;
      holdAttitude(f);
    }
    if (this.phase === 'down') return this.settle(f, height);
    const craft = this.craftNow(f, g);
    if (this.phase === 'wait') this.wait(f, m, g, axis);
    else if (this.phase === 'burn') this.burn(f, m, g, axis, full);
    else if (this.phase === 'coast') this.coast(f, m, g, axis, craft);
    if (this.phase === 'brake') this.brake(f, m, g, axis, full, craft, dt, height);
    else if (this.phase === 'final') this.last100(f, m, g, axis, full, craft);
  }
  /** Lights the stage that is due and drops a dry one; false when there is nothing left to burn. */
  private keepThrust(f: Flight): boolean {
    if (needsIgnition(f)) {
      if (!thrustAhead(f)) {
        this.stop('failed', '燃料切れ');
        return false;
      }
      f.throttle = 0;
      f.stageNext();
      if (!canControl(f)) {
        this.stop('failed', '段の切り離しで制御装置を失いました');
        return false;
      }
    } else if (separationDue(f.parts, f.fuel, f.stage)) f.stageNext();
    return true;
  }
  /** Drops the lit stage, and what is between it and the next engine. */
  private leaveStage(f: Flight): void {
    f.throttle = 0;
    const lit = new Set(f.active);
    for (let i = 0; i < 9 && thrustAhead(f); i++) {
      f.stageNext();
      if ([...f.active].some(id => !lit.has(id))) break;
    }
    if (!canControl(f)) this.stop('failed', '段の切り離しで制御装置を失いました');
  }
  /** Asks the SAS for a direction of the thrust and notes how far the nose is off it. */
  private point(f: Flight, axis: T.Vector3, direction: T.Vector3): number {
    this.aim = direction.clone().normalize();
    f.holdQ = attitudeTarget(f.q, axis, this.aim) ?? f.q.clone();
    const nose = axis.clone().applyQuaternion(f.q);
    this.off = nose.angleTo(this.aim);
    this.slewing = this.off > (this.slewing ? SLEWED : SLEW);
    if (this.craft?.hold && this.windy(f)) {
      // A rocket falling tail first is a weather vane the wrong way round: it turns over faster than the SAS
      // leans against it. The attitude asked for lies further than the one wanted, by the error and the rate.
      const lead = nose.cross(this.aim),
        sine = lead.length();
      if (sine > 1e-9) lead.multiplyScalar((this.off / sine) * STIFF);
      lead.addScaledVector(f.omega, -STIFF_RATE).clampLength(0, 0.8);
      const angle = lead.length();
      if (angle > 1e-9)
        f.holdQ = new T.Quaternion()
          .setFromAxisAngle(lead.divideScalar(angle), angle)
          .multiply(f.q)
          .normalize();
    }
    return this.off;
  }
  /**
   * Points the nose for an ignition `left` seconds away. Wheels without the electricity for it leave it to
   * a weak burn shortly before (thrust-turn.ts); its push is part of what the guidance corrects anyway.
   */
  private prepare(f: Flight, axis: T.Vector3, direction: T.Vector3, left: number): void {
    const angle = this.point(f, axis, direction) * DEG;
    f.throttle = 0;
    if (this.manual) {
      this.turning = false;
      return;
    }
    if (Math.abs(f.universalTime - this.judged) >= 1 || this.turning) {
      this.judged = f.universalTime;
      const short = this.turning || (angle > 1.5 && wheelsFallShort(f, angle, left)),
        turn = short ? thrustTurn(f, Math.max(angle, 5)) : null;
      this.turning = !!turn && left < turnLead(turn) + 5 && !(angle < 1.5 && noseRate(f) < 0.3) && left > 0;
      this.byThrust = !!turn;
      if (turn && !this.turning && angle > 1.5) f.holdQ = f.q.clone();
      if (turn && this.turning) f.throttle = turn.throttle;
    }
  }
  private wait(f: Flight, m: Motion, g: Goal, axis: T.Vector3): void {
    const b = this.burns[0],
      left = this.event - m.t;
    if (!b) {
      this.phase = 'coast';
      return;
    }
    // The direction at the ignition, looked for again now and then: the orbit itself does not change.
    if (!this.aim || left < 5 || Math.abs(f.universalTime - this.looked) > 10) {
      const at = fall(m, Math.max(0, b.time - m.t), g.body, this.craft?.drag),
        v = burnGoal(b, at, g);
      if (!v) return this.stop('failed', '降下経路を計算できませんでした');
      this.aim = v.sub(at.v);
      b.deltaV = this.aim.length();
      this.look();
    }
    // Up in the air the nose turns for the burn only when that is near.
    if (this.craft?.hold && left > 8 && this.airborne(f, m, g, axis)) {
      this.aim = null;
      return;
    }
    this.prepare(f, axis, this.aim, left);
    if (left <= 0 && !this.manual && (this.off < 4 / DEG || left < -20)) {
      this.phase = 'burn';
      this.last = Infinity;
    }
  }
  /** Thrust for a direction the nose may not have reached yet: none far off it but what a gimbal needs. */
  private thrust(f: Flight, share: number): number {
    const off = this.off * DEG;
    if (off < 8) return T.MathUtils.clamp(share, 0, 1);
    if (this.craft?.hold && !f.telemetry.groundContact && off < 120 && this.windy(f))
      return Math.max(share, STEADYING);
    const steer = this.turning || wheelsFallShort(f, off, 0) ? 0.04 : 0;
    this.turning = steer > 0;
    return off > 75 ? steer : Math.max(steer, T.MathUtils.clamp(share, 0, 1) * Math.cos(this.off) ** 2);
  }
  private windy(f: Flight): boolean {
    const speed = f.telemetry.surfaceSpeed ?? 0;
    return ((f.telemetry.atmosphere?.density ?? 0) * speed * speed) / 2 > 200;
  }
  private burn(f: Flight, m: Motion, g: Goal, axis: T.Vector3, full: number): void {
    const b = this.burns[0],
      wanted = b && burnGoal(b, m, g);
    if (!b || !wanted) return this.stop('failed', '降下経路を計算できませんでした');
    const rest = wanted.sub(m.v),
      size = rest.length();
    // Near its end the rest swings round faster than the craft: the nose stays where it is.
    const direction = size > 1.5 || !this.aim ? rest.clone() : this.aim;
    this.turning = false;
    this.point(f, axis, direction);
    const along = rest.dot(axis.clone().applyQuaternion(f.q));
    b.deltaV = size;
    if (size < BURN_DONE || (size < 1.5 && along <= 0.02) || size > this.last + 30) {
      f.throttle = 0;
      this.burns.shift();
      if (b.kind !== 'plane') this.lowered = true;
      this.last = Infinity;
      this.passing = b.kind === 'plane' ? NaN : b.arrival;
      this.aim = null;
      this.phase = this.burns.length ? 'wait' : 'coast';
      this.looked = -Infinity;
      if (this.burns[0]) {
        // The next pass is worked out from the orbit as it is now.
        const plan = planLanding(
          m,
          {
            body: g.body,
            unit: g.unit,
            stand: g.stand,
            touchdown: g.touchdown,
            lead: this.lead,
            turn: g.turn ?? 3
          },
          this.craftNow(f, g)
        );
        if ('refusal' in plan) return this.stop('failed', plan.refusal);
        this.take(plan);
      }
      this.look();
      this.reckon();
      return;
    }
    this.last = Math.min(this.last, size);
    f.throttle = this.manual && this.off > 0.1 ? 0 : this.thrust(f, burnPace(size, full) / full);
  }
  /** The next ignition, from the landing flown ahead. */
  private reckon(): void {
    const forecast = this.forecast;
    if (forecast) this.event = forecast.burns[0]?.start ?? forecast.ignition;
  }
  private coast(f: Flight, m: Motion, g: Goal, axis: T.Vector3, craft: LanderCraft): void {
    const left = this.event - m.t,
      since = Math.abs(f.universalTime - this.looked);
    if (!this.aim || since > (left > 200 ? 30 : left > 30 ? 5 : 1)) {
      // Without a target the place is wherever the fall leads now: a push against the wind has moved it.
      if (!this.target && craft.drag) g.unit = naturalPlace(m, g, craft) ?? g.unit;
      this.look();
      this.reckon();
      const at = fall(m, Math.max(0, this.event - m.t), g.body, craft.drag),
        {time} = brakingTime(at, g, craft.thrust());
      this.aim = brakingDemand(at, g, time).now;
      if (this.correct(m, g, left)) return;
    }
    if (!this.settled && left < this.lead + 25 && !craft.drag) {
      this.settled = true;
      const to = Number.isFinite(this.passing) ? this.passing - m.t : passage(m, g, craft.drag, 40000);
      if (
        Number.isFinite(to) &&
        craft.thrust().leaveFirst(brakingNeed(m, g, craft.drag, to), craft.covered)
      ) {
        this.leaveStage(f);
        this.aim = null;
        return;
      }
    }
    // Lit by what the burn asks for at this moment, not by the clock.
    if (left < 15 && Math.abs(f.universalTime - this.judged) >= 0.1 && !this.turning) {
      const {due, time} = brakingDue(m, g, craft.thrust(), craft.drag);
      this.judged = f.universalTime;
      if (due) {
        this.phase = 'brake';
        this.time = time;
        this.strained = 0;
        if (hasRetractableGear(f.parts)) setGear(f, true);
        return;
      }
    }
    if (craft.hold && this.airborne(f, m, g, axis)) return;
    this.prepare(f, axis, this.aim, left);
  }
  /**
   * Coasting through the air: nose first on the way up, tail first on the way down, for the wind would turn the
   * craft out of any other attitude. A little thrust helps where the wheels do not hold it.
   */
  private airborne(f: Flight, m: Motion, g: Goal, axis: T.Vector3): boolean {
    const wind = m.v.clone().sub(groundVelocity(g.body, m.r)),
      speed = wind.length(),
      pressure = (atmosphere(m.r.length() - g.body.radius).density * speed * speed) / 2;
    if (pressure < 50) return false;
    const up = m.r.clone().normalize(),
      climbing = wind.dot(up) > 0,
      off = this.point(f, axis, !climbing ? wind.negate() : wind.dot(up) > 25 ? wind : up) * DEG;
    // Let go beyond a few degrees, it turns over: a short push steers it back, against the fall anyway.
    this.steadying =
      !this.manual &&
      !climbing &&
      pressure > 200 &&
      (off > 3 || (this.steadying && (off > 1 || noseRate(f) > 2)));
    f.throttle = this.steadying ? STEADYING : 0;
    return true;
  }
  /** One correction half way down when the path has come out some hundred metres off. */
  private correct(m: Motion, g: Goal, left: number): boolean {
    if (this.corrected || !(this.passing > m.t) || left < 3 * this.lead || g.body.id !== 'moon') return false;
    const low = g.body.radius + (this.forecast ? 2000 : 0),
      at = fall(m, this.passing - m.t, g.body),
      miss = at.r.clone().normalize().angleTo(goalUnit(g, this.passing)) * low;
    if (miss < 250) return false;
    this.corrected = true;
    const time = m.t + this.lead + 5,
      from = fall(m, time - m.t, g.body),
      burn: LanderBurn = {
        kind: 'over',
        time,
        arrival: this.passing,
        low: Math.min(from.r.length() - 200, at.r.length()),
        deltaV: 0
      },
      v = burnGoal(burn, from, g);
    if (!v) return false;
    burn.deltaV = v.sub(from.v).length();
    if (burn.deltaV < 0.3 || burn.deltaV > 40) return false;
    this.burns = [burn];
    this.phase = 'wait';
    this.event = time;
    this.aim = null;
    return true;
  }
  private brake(
    f: Flight,
    m: Motion,
    g: Goal,
    axis: T.Vector3,
    full: number,
    craft: LanderCraft,
    dt: number,
    height: number
  ): void {
    this.time -= dt;
    if (this.time < BRAKED || height < 0.3 * gateHeight(g)) {
      this.phase = 'final';
      return;
    }
    const demand = brakingDemand(m, g, this.time).now,
      load = demand.length() / Math.max(0.01, full);
    if (load > 1) {
      this.strained += dt;
      if (Math.abs(f.universalTime - this.judged) >= 0.1) {
        this.judged = f.universalTime;
        const found = brakingTime(m, g, craft.thrust(), this.time);
        if (load > 1.03) this.time = Math.max(this.time, found.time);
        // The target cannot be reached any more: down where the craft can stop.
        if (found.load > 1.1 && this.strained > 1.5) this.divert(m, g, craft);
      }
      demand.setLength(full);
    } else {
      this.strained = 0;
      if (craft.drag && this.time > STEADY && Math.abs(f.universalTime - this.judged) >= 0.5) {
        this.judged = f.universalTime;
        this.time = Math.min(this.time, brakingTime(m, g, craft.thrust(), this.time).time);
      }
    }
    this.point(f, axis, againstWind(demand, m, g, craft.hold));
    f.throttle = this.thrust(f, demand.length() / Math.max(0.01, full));
  }
  private divert(m: Motion, g: Goal, craft: LanderCraft): void {
    const place = naturalPlace(m, g, craft);
    this.strained = 0;
    if (!place) return;
    if (place.angleTo(g.unit) * g.body.radius > 300) this.diverted = true;
    g.unit = place;
    this.time = brakingTime(m, g, craft.thrust()).time;
  }
  private last100(f: Flight, m: Motion, g: Goal, axis: T.Vector3, full: number, craft: LanderCraft): void {
    const demand = againstWind(finalDemand(m, g, full, craft.drag), m, g, craft.hold);
    this.point(f, axis, demand);
    f.throttle = this.thrust(f, demand.length() / Math.max(0.01, full));
  }
  private settle(f: Flight, height: number): void {
    f.throttle = 0;
    const water = f.universalTime - this.contact > 3 && overWater(f.pos, f.universalTime);
    if (f.landed || water) {
      const g = this.goal,
        m = motionOf(f, g?.body);
      if (g && this.forecast) {
        const place = fixedUnit(m.r, g, m.t);
        this.forecast = {
          ...this.forecast,
          touchdown: this.contact,
          place,
          miss: place.angleTo(g.unit) * g.body.radius
        };
      }
      this.stop('complete', water ? '着水しました' : '着陸しました');
    } else if (height > 1.5 && this.goal) {
      const m = motionOf(f, this.goal.body);
      if (m.v.sub(groundVelocity(this.goal.body, m.r)).length() > 1) this.phase = 'final';
    } else if (f.universalTime - this.contact > 40) this.stop('failed', '接地しましたが機体が静止しません');
  }
}
