// The automatic ascent from the Moon to a circular orbit: straight up until it is clear of the ground, one burn
// laid over early, the coast to the highest point and the circle there. The laws and the plan are in
// lunar-launch-law.ts. It commands what the player commands: throttle, staging, gear and the attitude the SAS
// holds, and offers the readouts the same fields as the ascent at home (ascent-prototype.ts).
import * as T from 'three';
import {inclinedTangent} from './ascent-prototype.js';
import {orbitInclination} from './ascent-plane.js';
import {turnTimeLeft, angularAcceleration, attitudeAuthority} from './attitude-authority.js';
import {wheelsFallShort} from './autopilot-power.js';
import {burnStages, guidedBurn, type BurnLaw, type BurnStage, type GuidedBurn} from './burn-estimate.js';
import {hasAir} from './bodies.js';
import {bodyState, referenceBody, type CelestialBody} from './celestial.js';
import {centerOfMass} from './center-of-mass.js';
import {keplerDrift} from './coast-orbit.js';
import type {Flight} from './core.js';
import {availableEngineForce} from './descent.js';
import {hasRetractableGear, setGear} from './landing-gear.js';
import {Thrust, groundVelocity} from './lander-guidance.js';
import {
  CLEAR_HEIGHT,
  LAUNCH_ACCELERATION,
  LAUNCH_TURN,
  OFF_COURSE,
  SAFE_LOW,
  apsides,
  climbGuide,
  climbsOut,
  planClimb,
  timeToTop,
  turningThrust,
  type Climb,
  type ClimbAir,
  type CutOff,
  type LaunchForecast
} from './lunar-launch-law.js';
import {attitudeTarget} from './navigation.js';
import {bodyAir} from './planet.js';
import {surfaceOrientation} from './surface-frame.js';
import {groundHeight, hasRelief, reliefAt} from './terrain.js';
import {spec} from './catalog.js';
import {standHeight, swingSeconds} from './rocket-landing.js';
import {separationDue} from './stage-fuel.js';
import {noseRate, thrustTurn, turnLead} from './thrust-turn.js';
const DEG = 180 / Math.PI;
/** Both apsides end this near (m) to the target, and the plane this near (degrees). */
export const LAUNCH_TOLERANCE = 1000,
  PLANE_TOLERANCE = 0.25;
/** A highest point this far (m) under the target is reached: the circle takes up the rest. */
const TOP_SHORT = 2000;
/** The burn at the apsis: full thrust, easing off over its last 0.8 s. */
export const CIRCLE_LAW: BurnLaw = {limit: LAUNCH_ACCELERATION, floor: 0.25, constant: 0.8};
/** Dynamic pressure (Pa) from which the nose is kept in the wind. */
const GUSTY = 30;
/** Seconds before the ignition at which the coast ends for the clocks. */
const READY = 10;
export interface LaunchTarget {
  /** Metres over the ground. */
  altitude: number;
  inclination: number;
}
export type LaunchPhase = 'rise' | 'climb' | 'coast' | 'circle' | 'done' | 'failed';
/** The words of the phases; '周回達成' is what the session takes for success. */
const PHASES: Record<LaunchPhase, string> = {
  rise: '垂直上昇',
  climb: '軌道へ加速',
  coast: '遠点へ慣性飛行',
  circle: '円軌道化',
  done: '周回達成',
  failed: '燃料切れ'
};
export interface LaunchMotion extends Climb {
  position: T.Vector3;
  velocity: T.Vector3;
  vertical: T.Vector3;
  /** Along and across the orbit aimed at, horizontally. */
  tangent: T.Vector3;
  normal: T.Vector3;
}
/** Where the craft is and how it flies, against the orbit aimed at. */
export function launchMotion(
  f: Flight,
  body: CelestialBody,
  plane: T.Vector3,
  inclination: number
): LaunchMotion {
  const at = bodyState(body, f.universalTime),
    position = centerOfMass(f).sub(at.position),
    velocity = f.vel.clone().sub(at.velocity),
    r = position.length(),
    vertical = position.clone().divideScalar(r),
    tangent = inclinedTangent(plane, vertical, inclination),
    normal = vertical.clone().cross(tangent);
  return {
    r,
    up: velocity.dot(vertical),
    along: velocity.dot(tangent),
    across: velocity.dot(normal),
    position,
    velocity,
    vertical,
    tangent,
    normal
  };
}
/** Degrees a second this craft turns its nose by, as the way up is flown ahead with. */
export const launchTurn = (f: Flight, body: CelestialBody): number =>
  T.MathUtils.clamp(60 / swingSeconds(f, body), 1.5, LAUNCH_TURN);
/** Whether the way up along that orbit is clear of the ground: radians along it, and the distance from the centre. */
function clearWay(
  f: Flight,
  body: CelestialBody,
  at: T.Vector3,
  plane: T.Vector3,
  inclination: number
): (arc: number, r: number) => boolean {
  const back = surfaceOrientation(f.universalTime, body).invert(),
    up = at.clone().normalize(),
    along = inclinedTangent(plane, up, inclination).normalize().applyQuaternion(back);
  up.applyQuaternion(back);
  const here = reliefAt(up, body);
  return (arc, r) => {
    const ground = reliefAt(
        up.clone().multiplyScalar(Math.cos(arc)).addScaledVector(along, Math.sin(arc)).normalize(),
        body
      ),
      // Close to its stand it needs none, a kilometre on some hundred metres.
      room = Math.min(300, 0.15 * Math.abs(arc) * body.radius);
    return ground <= here || r - body.radius > ground + room;
  };
}
/** What the air of the body does to this craft on its way up; null without air. */
export function climbAir(
  f: Flight,
  body: CelestialBody,
  plane: T.Vector3 | null,
  inclination: number
): ClimbAir | null {
  if (!hasAir(body)) return null;
  const at = centerOfMass(f).sub(bodyState(body, f.universalTime).position);
  return {
    // (Most of it falls between the speed of sound, where it is greatest, and twice that.)
    drag:
      Math.max(...[1.1, 2].map(mach => f.bodyAerodynamics.dragArea(new T.Vector3(0, 1, 0), mach))) /
      f.stats.mass,
    ...(plane && hasRelief(body) ? {clear: clearWay(f, body, at, plane, inclination)} : {}),
    spin: plane
      ? groundVelocity(body, at).dot(inclinedTangent(plane, at.clone().normalize(), inclination))
      : 0
  };
}
export interface NextBurn {
  /** Seconds until the apsis the burn belongs to. */
  wait: number;
  dv: number;
  /** Its Δv, and straight up at that point. */
  direction: T.Vector3;
  up: T.Vector3;
}
/** The burn after a coast that brings the orbit nearer to the circle at `target` (from the centre). */
export function nextBurn(
  m: LaunchMotion,
  body: CelestialBody,
  target: number,
  plane: T.Vector3,
  inclination: number
): NextBurn {
  const {mu, radius} = body,
    {top, low} = apsides(m, mu),
    // The orbit left outside the tolerance is put right where it is nearer to the target; a path that comes down
    // to the ground is lifted at its top first.
    atLow = low - radius >= SAFE_LOW && Math.abs(low - target) < Math.abs(top - target),
    apsis = atLow ? low : top,
    half = Math.PI * Math.sqrt(((top + low) / 2) ** 3 / mu),
    toTop = timeToTop(m, mu),
    wait = atLow ? (toTop + half) % (2 * half) : m.up < 0 && low - radius < SAFE_LOW ? 0 : toTop,
    at = keplerDrift(m.position, m.velocity, mu, Math.max(0, wait)),
    up = at.position.clone().normalize(),
    direction = inclinedTangent(plane, up, inclination)
      .multiplyScalar(Math.sqrt((2 * mu * target) / (apsis * (apsis + target))))
      .sub(at.velocity);
  return {wait, dv: direction.length(), direction, up};
}
export class LunarLaunchPilot {
  readonly body: CelestialBody;
  readonly altitude: number;
  readonly inclination: number;
  plane: T.Vector3 | null = null;
  phase = PHASES.rise;
  done = false;
  message = '';
  completionMessage = '目標軌道に到達しました';
  insertion: 'raise' | 'coast' | 'circularise' = 'raise';
  /** Where the thrust is wanted, and how far the nose is off it (rad). */
  command: T.Vector3 | null = null;
  off = 0;
  coastRemaining = 0;
  nextIn = NaN;
  ignitionIn = NaN;
  burnAcceleration = 0;
  actualInclination: number | null = null;
  /** What is flown, for the readouts. */
  forecast: LaunchForecast | null = null;
  leg: LaunchPhase = 'rise';
  /** Δv (m/s) the engine has given, what the burn at the apsis still takes, and seconds it lasts. */
  spent = 0;
  circleDv = NaN;
  circleBurn = NaN;
  /** The weak burn that turns the craft because its wheels have no electricity; that burn is still to come. */
  turning = false;
  byThrust = false;
  /** The player holds an attitude key: now, and in the last step. */
  held = false;
  manual = false;
  /** The craft falls and is caught first. */
  falling = false;
  private end: CutOff | null = null;
  private about = NaN;
  private last = Infinity;
  private judged = -Infinity;
  private checked = -Infinity;
  private lastTime = NaN;
  /** Over the ball: the ground it starts from, and the centre of mass standing on that (m). */
  private site = 0;
  private stand = 0;
  private crew = 0;
  private burning = false;
  constructor({altitude, inclination}: LaunchTarget, body: CelestialBody) {
    this.altitude = altitude;
    this.inclination = inclination;
    this.body = body;
  }
  private get top(): number {
    return this.body.radius + this.altitude;
  }
  private enter(phase: LaunchPhase): void {
    this.leg = phase;
    this.phase = PHASES[phase];
    this.insertion = phase === 'coast' ? 'coast' : phase === 'circle' ? 'circularise' : 'raise';
    this.last = Infinity;
    this.burning = false;
    this.turning = this.byThrust = false;
    this.judged = -Infinity;
  }
  /** Picks the phase from the state the craft is in; '' or why it does not get to the orbit from here. */
  begin(f: Flight, flying: boolean): string {
    if (!this.plane) throw TypeError('No launch plane');
    this.crew = f.parts.length;
    this.site = groundHeight(f.pos, f.universalTime, this.body);
    this.stand = standHeight(f) + this.site;
    const m = launchMotion(f, this.body, this.plane, this.inclination),
      {top, low} = apsides(m, this.body.mu),
      influence = this.body.sphereOfInfluence ?? Infinity;
    if (
      flying &&
      ((m.up > 0 && top >= this.top - TOP_SHORT) || low - this.body.radius >= SAFE_LOW) &&
      top < influence
    ) {
      this.enter('coast');
      return '';
    }
    this.enter(flying && m.r - this.body.radius - this.stand > CLEAR_HEIGHT ? 'climb' : 'rise');
    // Dropped back from a few metres it stands, or is about to, as gently as after a landing.
    const settling = this.leg === 'rise' && m.up < 0 && m.up > -4;
    return this.replan(f, settling ? {...m, r: Math.max(m.r, this.body.radius + this.stand), up: 0} : m)
      ? ''
      : flying && m.up < 0
        ? '地表までに上昇へ転じられません。機首を上げて全開で降下を止めてください'
        : '推力が足りず、目標の軌道へ上がれません';
  }
  /** The stages there are to burn, read again each second and when one is dropped; `later`: Δv given since. */
  private engine(f: Flight): Thrust {
    const known = this.stages;
    if (!known || known.stage !== f.stage || Math.abs(f.universalTime - known.time) >= 1)
      this.stages = {list: burnStages(f), stage: f.stage, time: f.universalTime, spent: this.spent};
    const {list, spent} = this.stages ?? {list: [], spent: 0},
      thrust = new Thrust(list, 1, true);
    thrust.burn(this.spent - spent);
    return thrust;
  }
  private stages: {list: BurnStage[]; stage: number; time: number; spent: number} | null = null;
  /** Works the burn out from here; false when it cannot be done. */
  private replan(f: Flight, m: Climb): boolean {
    const stages = burnStages(f);
    this.forecast = planClimb(
      m,
      () => new Thrust(stages, 1, true),
      this.top,
      this.body,
      this.body.radius + this.stand,
      launchTurn(f, this.body),
      climbAir(f, this.body, this.plane, this.inclination)
    );
    this.end = this.forecast?.end ?? this.end;
    this.about = NaN;
    return !!this.forecast;
  }
  /** Lights the stage that is due and drops a dry one; false when there is nothing left to burn. */
  private keepThrust(f: Flight): boolean {
    for (let i = 0; i < 9; i++) {
      const lit = f.parts.some(
        p =>
          f.active.has(p.id) &&
          spec(p).thrustMedium === 'independent' &&
          !!f.networks.network.get(p.id)?.tanks.some(t => (f.fuel.get(t.id) ?? 0) > 0.001)
      );
      if (f.started && lit) break;
      if (!f.parts.some(p => spec(p).thrustMedium === 'independent' && p.stage > f.stage)) return false;
      f.throttle = 0;
      f.stageNext();
    }
    if (separationDue(f.parts, f.fuel, f.stage)) f.stageNext();
    return true;
  }
  update(f: Flight): void {
    if (this.done || f.crashed) {
      f.throttle = 0;
      return;
    }
    const dt = Number.isFinite(this.lastTime) ? Math.max(0, f.universalTime - this.lastTime) : 0;
    this.lastTime = f.universalTime;
    this.coastRemaining = 0;
    this.nextIn = this.ignitionIn = NaN;
    this.spent += (f.lastThrust / f.stats.mass) * dt;
    const letGo = this.manual && !this.held;
    this.manual = this.held;
    if (!this.keepThrust(f)) {
      this.finish(f, 'failed', '燃料切れ · 軌道投入は未達です');
      return;
    }
    if (referenceBody(f.pos, f.universalTime).id !== this.body.id) {
      this.finish(f, 'failed', this.body.name + 'の重力圏を離れました');
      return;
    }
    if (f.parts.length !== this.crew) {
      this.crew = f.parts.length;
      this.stand = standHeight(f) + this.site;
    }
    if (!this.plane) throw TypeError('No launch plane');
    f.sas = true;
    f.sasMode = 'hold';
    const m = launchMotion(f, this.body, this.plane, this.inclination),
      force = availableEngineForce(f, 0, 0),
      full = force.length() / f.stats.mass,
      axis = force.lengthSq() ? force.normalize() : new T.Vector3(0, 1, 0),
      height = m.r - this.body.radius - this.stand;
    this.burnAcceleration = Math.min(full, LAUNCH_ACCELERATION);
    this.actualInclination = orbitInclination(m.position, m.velocity);
    if (height > 5 && f.gearDeployed && hasRetractableGear(f.parts)) setGear(f, false);
    if (this.leg === 'rise' && height > CLEAR_HEIGHT) this.enter('climb');
    if (this.leg === 'rise') this.rise(f, m, axis, full, height);
    else if (this.leg === 'climb') {
      if (letGo) this.replan(f, m);
      this.climb(f, m, axis, full, height);
    }
    if (this.leg === 'coast') this.coast(f, m, axis, full);
    if (this.leg === 'circle') this.circle(f, m, axis, full);
    this.message = '自動投入：' + this.phase;
  }
  private finish(f: Flight, phase: 'done' | 'failed', message: string): void {
    f.throttle = 0;
    this.enter(phase);
    this.done = true;
    this.completionMessage = this.message = message;
  }
  private point(f: Flight, axis: T.Vector3, direction: T.Vector3): void {
    this.command = direction.clone().normalize();
    f.holdQ = attitudeTarget(f.q, axis, this.command) ?? f.q.clone();
    this.off = axis.clone().applyQuaternion(f.q).angleTo(this.command);
  }
  /** Off the ground as it stands, then upright. */
  private rise(f: Flight, m: LaunchMotion, axis: T.Vector3, full: number, height: number): void {
    const weight = this.body.mu / (m.r * m.r),
      lift = turningThrust(full, 2 * weight, 0, Math.PI / 2);
    if (height > 1.5 || !this.command) this.point(f, axis, height > 1.5 ? m.vertical : this.nose(f, axis));
    f.throttle = T.MathUtils.clamp(lift / Math.max(0.01, full), 0, 1);
    const net = lift - weight,
      left = CLEAR_HEIGHT - height;
    this.nextIn = net > 0.02 ? (Math.sqrt(m.up * m.up + 2 * net * left) - m.up) / net : NaN;
  }
  private nose(f: Flight, axis: T.Vector3): T.Vector3 {
    return axis.clone().applyQuaternion(f.q);
  }
  private climb(f: Flight, m: LaunchMotion, axis: T.Vector3, full: number, height: number): void {
    const {mu} = this.body,
      {top, low} = apsides(m, mu);
    if (!this.end && !this.replan(f, m)) {
      this.finish(f, 'failed', '推力が足りず、目標の軌道へ上がれません');
      return;
    }
    const end = this.end;
    if (!end) return;
    // A craft that hung back and is now over its cut-off, or was pushed off its way, gets a new one.
    if (top >= (this.end?.aim ?? this.top) || this.about < 0.05) {
      if (top >= this.top - TOP_SHORT && (m.up > 0 || low - this.body.radius > SAFE_LOW)) {
        f.throttle = 0;
        this.enter('coast');
        return;
      }
      if (!this.replan(f, m)) {
        this.finish(f, 'failed', '目標の軌道へ上がれませんでした');
        return;
      }
    }
    const thrust = this.engine(f),
      a = Math.max(0.01, this.burnAcceleration),
      guide = climbGuide(
        m,
        Math.max(height, CLEAR_HEIGHT + 0.1),
        this.end ?? end,
        this.top,
        thrust,
        mu,
        this.about
      ),
      {demand: d, stop} = guide,
      weight = mu / (m.r * m.r) - (m.along * m.along + m.across * m.across) / m.r,
      nose = this.nose(f, axis),
      pitch = Math.asin(T.MathUtils.clamp(nose.dot(m.vertical), -1, 1));
    this.about = d.time;
    this.nextIn = d.time;
    this.falling = m.up < -5 && stop > 0.3 * a;
    this.phase = this.falling ? '降下を止めています' : PHASES.climb;
    // Over the last second the rest swings round faster than the craft: the nose stays where it is.
    if (d.time > 1 || !this.command || this.falling)
      this.point(
        f,
        axis,
        m.tangent
          .clone()
          .multiplyScalar(Math.sin(guide.tilt) * guide.along)
          .addScaledVector(m.normal, Math.sin(guide.tilt) * guide.across)
          .addScaledVector(m.vertical, Math.cos(guide.tilt))
      );
    else this.point(f, axis, this.command);
    const steady = this.off < OFF_COURSE,
      push = steady
        ? // The apoapsis comes up fast at the end: the last metres a second are given gently.
          Math.min(a, Math.max(0.05 * a, d.left / 0.8))
        : pitch > 0.1 || stop <= 0
          ? turningThrust(a, Math.max(weight, stop / 1.3), d.up, pitch)
          : // Nose down and falling: only enough for the gimbal to bring it round.
            0.2 * a;
    f.throttle = T.MathUtils.clamp(push / Math.max(0.01, full), 0, 1);
  }
  private nextApsis(m: LaunchMotion): NextBurn {
    return nextBurn(m, this.body, this.top, this.plane ?? m.normal, this.inclination);
  }
  /** Δv (m/s) that is left from a coast: the burn at the next apsis, and what the one after it takes. */
  circleNeed(m: LaunchMotion): number {
    const {mu, radius} = this.body,
      {top, low} = apsides(m, mu),
      speed = (r: number, other: number) => Math.sqrt((2 * mu * other) / (r * (r + other))),
      // Two burns, the first where the path is nearer to the target; after a coast up from the cut-off the second is nothing.
      [first, other] =
        low - radius >= SAFE_LOW && Math.abs(low - this.top) < Math.abs(top - this.top)
          ? [low, top]
          : [top, low];
    return (
      Math.hypot(speed(first, this.top) - speed(first, other), m.across) +
      Math.abs(speed(this.top, this.top) - speed(this.top, first))
    );
  }
  private coast(f: Flight, m: LaunchMotion, axis: T.Vector3, full: number): void {
    const {wait, dv, direction} = this.nextApsis(m),
      burn = this.ahead(f, dv) ?? {
        duration: dv / Math.max(0.01, full),
        centre: dv / Math.max(0.01, full) / 2
      };
    f.throttle = 0;
    // The air has taken more off than was planned: on with the burn, before the craft falls back.
    if (
      hasAir(this.body) &&
      m.r < this.body.radius + this.body.atmosphereTop &&
      Math.abs(f.universalTime - this.checked) >= 1
    ) {
      this.checked = f.universalTime;
      if (
        !climbsOut(m, this.body, climbAir(f, this.body, this.plane, this.inclination), this.top) &&
        this.replan(f, m)
      ) {
        this.enter('climb');
        return;
      }
    }
    this.circleDv = dv;
    this.circleBurn = burn.duration;
    if (this.reached(m) || dv < 0.15) {
      this.finish(f, 'done', '目標軌道に到達しました');
      return;
    }
    const left = wait - burn.centre;
    this.ignitionIn = this.nextIn = Math.max(0, left);
    const wind = hasAir(this.body) ? m.velocity.clone().sub(groundVelocity(this.body, m.position)) : null,
      windy =
        wind && bodyAir(this.body, m.r - this.body.radius).density * wind.lengthSq() > 2 * GUSTY
          ? wind
          : null;
    // Through what is left of the air the nose stays in the wind.
    if (windy) this.point(f, axis, windy);
    else if (dv > 0.15) this.prepare(f, axis, direction, left);
    const slew =
      this.off < 2 / DEG
        ? READY
        : this.byThrust && !this.turning
          ? turnLead(thrustTurn(f, this.off * DEG) ?? {throttle: 0, seconds: 60, deltaV: 0}) + READY
          : this.turnSeconds(f) + READY;
    this.coastRemaining = Math.max(0, left - slew);
    // Lit when the nose is there; a craft that is late burns as soon as it is.
    if (left <= 0 && !windy && !manualOff(this) && (this.off < 4 / DEG || left < -20 || wait <= 0)) {
      this.enter('circle');
      this.burning = false;
    }
  }
  /** The burn of `dv` flown ahead. */
  private ahead(f: Flight, dv: number): GuidedBurn | null {
    const known = this.flown;
    this.engine(f);
    if (known && known.of === this.stages && Math.abs(known.dv - dv) < 0.01 * dv) return known.burn;
    this.flown = {of: this.stages, dv, burn: guidedBurn(this.stages?.list ?? [], dv, CIRCLE_LAW)};
    return this.flown.burn;
  }
  private flown: {of: object | null; dv: number; burn: GuidedBurn | null} | null = null;
  private turnSeconds(f: Flight): number {
    const a = angularAcceleration(
        attitudeAuthority(f.parts, {
          fuel: f.fuel,
          wheels: f.reactionEnabled ? 1 : 0,
          rcs: f.rcsEnabled
        })
      ),
      s = turnTimeLeft(this.off * DEG, 0, Math.min(a.x, a.z));
    return Math.min(180, Number.isFinite(s) ? s * 1.2 : 60);
  }
  /** Points the nose for an ignition `left` seconds away; without electricity a weak burn does it shortly before. */
  private prepare(f: Flight, axis: T.Vector3, direction: T.Vector3, left: number): void {
    this.point(f, axis, direction);
    const angle = this.off * DEG;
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
      this.weak = turn?.throttle ?? 0;
    }
    if (this.byThrust && !this.turning && angle > 1.5) f.holdQ = f.q.clone();
    if (this.turning) f.throttle = this.weak;
  }
  private weak = 0;
  private reached(m: Climb): boolean {
    const {top, low} = apsides(m, this.body.mu);
    return (
      Math.abs(top - this.top) <= LAUNCH_TOLERANCE &&
      Math.abs(low - this.top) <= LAUNCH_TOLERANCE &&
      this.actualInclination !== null &&
      Math.abs(this.actualInclination - this.inclination) <= PLANE_TOLERANCE
    );
  }
  private circle(f: Flight, m: LaunchMotion, axis: T.Vector3, full: number): void {
    const {mu} = this.body,
      wanted = m.tangent
        .clone()
        .multiplyScalar(Math.sqrt((2 * mu * this.top) / (m.r * (m.r + this.top))))
        .sub(m.velocity),
      size = wanted.length(),
      direction = size > 1 || !this.command ? wanted : this.command;
    this.point(f, axis, direction);
    const along = wanted.dot(this.nose(f, axis)),
      a = Math.max(0.01, this.burnAcceleration);
    this.circleDv = size;
    this.circleBurn = this.nextIn = this.ahead(f, size)?.duration ?? size / Math.max(0.01, full);
    this.ignitionIn = 0;
    if (size < 0.1 || (size < 1 && along <= 0.02) || (this.burning && size > this.last + 30)) {
      f.throttle = 0;
      if (this.reached(m)) this.finish(f, 'done', '目標軌道に到達しました');
      else this.enter('coast');
      return;
    }
    this.last = Math.min(this.last, size);
    this.burning = true;
    const angle = this.off * DEG,
      // Off its direction only what the gimbal needs, and nothing where the wheels turn the craft.
      steer = wheelsFallShort(f, angle, 0) ? 0.04 : 0,
      share = T.MathUtils.clamp(size / 0.8, 0.25, a) / Math.max(0.01, full);
    this.turning = angle > 8 && steer > 0;
    f.throttle =
      this.manual && angle > 6
        ? 0
        : angle < 8
          ? Math.min(1, share)
          : angle > 60
            ? steer
            : Math.max(steer, Math.min(1, share) * Math.cos(this.off) ** 2);
  }
}
/** The player holds the nose away from the burn. */
const manualOff = (p: LunarLaunchPilot): boolean => p.manual && p.off > 4 / DEG;
