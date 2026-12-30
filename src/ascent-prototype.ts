// Automatic ascent guidance to a circular orbit at a target altitude and inclination: gravity turn
// to 35 km, then an insertion on the apsides: burn until the apoapsis reaches the target, coast to
// it, and circularise around it. Commands the same throttle, staging and attitude actuators as the
// player.
import {bodyAltitude} from './celestial.js';
import {LIGHT_FROM, pushesWithLight} from './light-drive.js';
import {ascentPlane, orbitInclination} from './ascent-plane.js';
import {availableEngineForce} from './descent.js';
import * as T from 'three';
import {spec} from './catalog.js';
import {PLANET, atmosphere, localUp, orbitState, radial} from './planet.js';
import type {Flight} from './core.js';
import {centerOfMass} from './center-of-mass.js';
import {separationDue} from './stage-fuel.js';
import {burnStages, guidedBurn, type BurnLaw, type BurnStage, type GuidedBurn} from './burn-estimate.js';
import {ascentOptions, turnPitch, type AscentOptions} from './ascent-options.js';
import {surfaceRelativeVelocity} from './surface-frame.js';
import {attitudeTarget} from './navigation.js';
/** Greatest thrust acceleration (m/s²) the gravity turn commands below 35 km: 4 g. */
export const ASCENT_ACCELERATION_LIMIT = 4 * 9.81;
/**
 * Least thrust acceleration (m/s²) of an insertion burn. A burn ends by cutting the engine rather
 * than by throttling down: at a few percent of a heavy booster's thrust the gimbal no longer turns
 * the stack. As an acceleration rather than a share of the thrust, the pulses that turn a heavy
 * stack before its burn stay small.
 */
export const INSERTION_ACCELERATION_FLOOR = 3;
/** Seconds of thrust at the cap over which a burn's remaining speed change sets its throttle. */
export const INSERTION_TIME_CONSTANT = 4;
/** How `insert` throttles a burn, for the estimates of its length. */
export const INSERTION_LAW: BurnLaw = {
  limit: ASCENT_ACCELERATION_LIMIT,
  floor: INSERTION_ACCELERATION_FLOOR,
  constant: INSERTION_TIME_CONSTANT
};
/** The apoapsis (m) is circularised within this much of the target; the completion check allows the tolerance. */
const CIRCULAR_WINDOW = 500;
/**
 * Seconds to the apoapsis the raising burn holds by its pitch: half the burn still needed for the
 * orbital speed, so the burn ends around the apoapsis, but within these bounds.
 */
export const APOAPSIS_LEAD: readonly [number, number] = [30, 150];
/**
 * Degrees of pitch per second of difference from the wanted lead, and how far below and above the
 * flight path the burn may point (a stage of about 1 g needs the upper range to hold its climb).
 */
export const LEAD_GAIN = 0.5,
  LEAD_RANGE: readonly [number, number] = [20, 45];
/** A sinking circularisation climbs back over this time (s), at most this speed (m/s). */
const CLIMB_TIME = 15,
  CLIMB_SPEED = 100,
  /** The climb fades out over the last speed change from twice this (m/s) to this. */
  CLIMB_FADE = 150;
/** The circularisation does not end inside the window before the plane is within this (deg). */
const PLANE_WINDOW = 0.1;
/** Degrees per second the insertion's commanded thrust direction may turn. */
const INSERTION_TURN_RATE = 3;
/** The thrust that only turns the craft gives the whole speed change of the burn in this time (s) at most, and is at least this. */
const TURN_TIME = 25,
  LEAST_THROTTLE = 0.01;
/** A swing (rad/s) that is stopped before the coast when the nose is this far (rad) from where it coasts. */
const STOP_RATE = (0.5 * Math.PI) / 180,
  STOP_ANGLE = (20 * Math.PI) / 180;
type InsertionBurn = 'raise' | 'coast' | 'circularise';
export interface AscentTarget {
  altitude?: number;
  tolerance?: number;
  inclination?: number;
  /** The detailed settings; without them the flight is the one it always was. */
  options?: Partial<AscentOptions> | null;
}
/** What holds the thrust, or the nose, back at this moment. */
export type AscentLimiter = 'dynamicPressure' | 'acceleration' | 'throttle' | 'angleOfAttack';
/** Share of the dynamic pressure limit from which the thrust is taken back, to next to nothing at the limit. */
const PRESSURE_BAND = 0.05,
  /** The engine never goes out for a limit: its gimbal steers the stack. */
  LEAST_LIMITED = 0.02,
  /** Below this dynamic pressure (kPa) the air does not mind an angle: the limit widens with it, as MechJeb's. */
  THIN_AIR = 2.5;
export class AscentPrototype {
  declare inclination: number;
  declare plane: T.Vector3 | null;
  declare altitude: number;
  declare tolerance: number;
  declare completionMessage: string;
  declare phase: string;
  declare done: boolean;
  declare message: string;
  declare actualInclination: number | null | undefined;
  declare insertion: InsertionBurn;
  /** The raising burn is over but for the swing of the nose, which its gimbal stops. */
  declare stopping: boolean;
  /** The last commanded insertion direction and its time (s), for the turn rate limit. */
  declare command: T.Vector3 | null;
  declare commandTime: number;
  /** The circularisation burn's thrust direction, frozen for its last quarter second. */
  declare burnAxis: T.Vector3 | null;
  /** The speed change the circularisation burn still needed at the previous step (m/s). */
  declare burnRemaining: number;
  /** When the circularisation burn is due to start at full thrust (universal time, s). */
  declare ignition: number;
  /** Seconds until the coast to the apsis ends (the turn for the circularisation starts); 0 outside the coast. Read by auto-warp.ts only. */
  declare coastRemaining: number;
  /**
   * For the status readouts only (ascent-status.ts); the guidance never reads them. Seconds until the
   * current phase ends, seconds until the circularisation ignites (both NaN where unknown), and the
   * thrust acceleration the insertion burns at (m/s², 0 before the first powered step).
   */
  declare nextIn: number;
  declare ignitionIn: number;
  declare burnAcceleration: number;
  options!: AscentOptions;
  /** How it throttles an insertion burn: the constants above under the acceleration limit of the settings. */
  law!: BurnLaw;
  /** The most thrust the settings allow, as a share of the engine's. */
  thrustShare!: number;
  /** What acts at this step; empty while nothing does. */
  limiters: AscentLimiter[] = [];
  /** It has nothing to burn and leaves the next stage to the player: '' while it does not wait. */
  waiting: '' | 'ignition' | 'stage' = '';
  /** Steer into `plane` itself, a target's, and not into any plane of that inclination. */
  matchPlane = false;
  /** With a path of the player's: the turn is over, by its altitude or because the apoapsis is there. */
  private turned = false;
  /** The attitude commanded last. Without a roll of the player's the next one is reached the shortest way from it, so the craft keeps the roll it had. */
  private attitude: T.Quaternion | null = null;
  /** Since when a staging is due, and when the last one was (universal time). */
  private dueSince: number | null = null;
  private stagedAt = -Infinity;
  /** The stages a burn can run through, read again when one is dropped and each second of a burn. */
  private stages: {list: BurnStage[]; stage: number; time: number} | null = null;
  /** The last burn flown ahead, for the Δv and the stages it was worked out for. */
  private ahead: {stages: BurnStage[]; dv: number; burn: GuidedBurn | null} | null = null;
  constructor({altitude = 90000, tolerance = 2000, inclination = 0, options}: AscentTarget = {}) {
    if (!Number.isFinite(altitude) || altitude < 80000 || altitude > 500000)
      throw Error('Target altitude outside 80–500 km');
    if (!Number.isFinite(tolerance) || tolerance <= 0 || tolerance > 5000)
      throw Error('Invalid orbit tolerance');
    if (!Number.isFinite(inclination) || inclination < 0 || inclination > 180)
      throw Error('Inclination outside 0–180 degrees');
    this.configure(options);
    this.inclination = inclination;
    this.plane = null;
    this.altitude = altitude;
    this.tolerance = tolerance;
    this.completionMessage = '目標軌道に到達しました';
    this.phase = '離昇';
    this.done = false;
    this.message = '自動投入：離昇';
    this.insertion = 'raise';
    this.stopping = false;
    this.command = null;
    this.commandTime = 0;
    this.burnAxis = null;
    this.burnRemaining = Infinity;
    this.ignition = 0;
    this.coastRemaining = 0;
    this.nextIn = NaN;
    this.ignitionIn = NaN;
    this.burnAcceleration = 0;
  }
  /** Takes other settings, in flight too. */
  configure(options?: Partial<AscentOptions> | null): void {
    this.options = ascentOptions(options);
    const {acceleration, throttle} = this.options;
    this.law = {...INSERTION_LAW, limit: acceleration.on ? acceleration.value * 9.81 : Infinity};
    this.thrustShare = throttle.on ? throttle.value / 100 : 1;
    this.stages = this.ahead = null;
  }
  /**
   * An insertion burn of `dv` flown ahead: through the stages it empties, eased off at its end as
   * `insert` throttles it. `a`: the thrust acceleration now, for a craft whose stages do not hold it.
   */
  insertionBurn(f: Flight, dv: number, a: number): GuidedBurn {
    const known = this.stages;
    if (
      !known ||
      known.stage !== f.stage ||
      (f.throttle > 0 ? Math.abs(f.universalTime - known.time) >= 1 : false)
    )
      this.stages = {
        list: burnStages(f).map(s =>
          this.thrustShare < 1 ? {...s, acceleration: s.acceleration * this.thrustShare} : s
        ),
        stage: f.stage,
        time: f.universalTime
      };
    const stages = this.stages?.list ?? [];
    if (this.ahead?.stages !== stages || Math.abs(this.ahead.dv - dv) > 0.01 * this.ahead.dv)
      this.ahead = {
        stages,
        dv,
        burn: guidedBurn(stages, dv, this.law)
      };
    return this.ahead.burn ?? {duration: dv / a, centre: dv / a / 2};
  }
  /** The greatest throttle the settings allow at this moment; `a`: thrust acceleration at full throttle (m/s²). */
  private cap(f: Flight, a: number, density: number): number {
    const {dynamicPressure} = this.options,
      byAcceleration = Math.min(1, this.law.limit / a);
    let cap = byAcceleration,
      by: AscentLimiter | null = byAcceleration < 1 ? 'acceleration' : null;
    if (this.thrustShare < cap) {
      cap = this.thrustShare;
      by = 'throttle';
    }
    if (dynamicPressure.on && density > 0) {
      const air = surfaceRelativeVelocity(centerOfMass(f), f.vel, f.universalTime).lengthSq(),
        share = (density * air) / 2000 / dynamicPressure.value,
        allowed = T.MathUtils.clamp((1 - share) / PRESSURE_BAND, LEAST_LIMITED, 1);
      if (allowed < cap) {
        cap = allowed;
        by = 'dynamicPressure';
      }
    }
    this.limiters = by ? [by] : [];
    return cap;
  }
  /** The direction turned towards the flow of the air until it is within the allowed angle of it. */
  private withinFlow(f: Flight, command: T.Vector3, density: number): T.Vector3 {
    const {angleOfAttack: limit} = this.options;
    if (!limit.on || !(density > 0) || !command.lengthSq()) return command;
    const flow = surfaceRelativeVelocity(centerOfMass(f), f.vel, f.universalTime),
      pressure = (density * flow.lengthSq()) / 2000,
      allowed = (limit.value * Math.PI * Math.max(1, THIN_AIR / Math.max(pressure, 1e-6))) / 180,
      angle = flow.length() > 30 ? flow.angleTo(command) : 0;
    if (!(angle > allowed)) return command;
    this.limiters.push('angleOfAttack');
    const axis = flow.clone().cross(command);
    return axis.lengthSq() > 0
      ? flow.normalize().applyAxisAngle(axis.normalize(), allowed).multiplyScalar(command.length())
      : command;
  }
  /** Whether the turn still goes on at this altitude; from then on the insertion has the craft. */
  private turning(o: ReturnType<typeof orbitState>): boolean {
    const {path} = this.options;
    if (!path.on) return o.altitude < 35000;
    this.turned ||=
      o.altitude >= path.end * 1000 ||
      (o.energy < 0 && o.apoapsis >= this.altitude && o.altitude > path.start * 1000);
    return !this.turned;
  }
  /**
   * The next stage is wanted: fires it, now or once the delays are over. `dry`: nothing burns meanwhile. True
   * when the craft has to be left as it is until then, or until the player stages.
   */
  private stageOn(f: Flight, dry: boolean): boolean {
    const {autostage, lastStage, stageBefore, stageAfter} = this.options;
    if (!autostage || (lastStage.on && f.stage + 1 > lastStage.value)) {
      if (dry) this.waiting = f.started ? 'stage' : 'ignition';
      return dry;
    }
    // (The light of a drive that comes next would burn the craft down here: light-burns.ts.)
    if (
      f.parts.some(p => p.stage === f.stage + 1 && pushesWithLight(p)) &&
      bodyAltitude(f.pos, f.universalTime) < LIGHT_FROM
    )
      return dry;
    this.dueSince ??= f.universalTime;
    if (
      f.started &&
      (f.universalTime - this.dueSince < stageBefore || f.universalTime - this.stagedAt < stageAfter)
    )
      return dry;
    f.stageNext();
    this.dueSince = null;
    this.stagedAt = f.universalTime;
    return false;
  }
  update(f: Flight): void {
    if (this.done || f.crashed) {
      f.throttle = 0;
      return;
    }
    const previousStage = f.stage;
    this.coastRemaining = 0;
    this.nextIn = NaN;
    this.ignitionIn = NaN;
    this.waiting = '';
    this.limiters = [];
    if (!f.started && this.stageOn(f, true)) {
      f.throttle = 0;
      this.phase = '点火待ち';
      this.message = '自動投入：' + this.phase;
      return;
    }
    const active = [...f.active].filter(id => f.parts.some(p => p.id === id));
    if (
      !active.length ||
      active.every(id => {
        const g = f.networks.network.get(id);
        return !g || g.tanks.every(p => (f.fuel.get(p.id) || 0) < 0.001);
      })
    ) {
      f.throttle = 0;
      const next = f.parts.filter(p => spec(p).thrust && p.stage > f.stage).map(p => p.stage);
      if (!next.length) {
        this.done = true;
        this.phase = '燃料切れ';
        this.completionMessage = '燃料切れ · 軌道投入は未達です';
        this.message = this.completionMessage;
        return;
      }
      if (this.stageOn(f, true)) {
        if (this.waiting) this.phase = '次の段を待っています';
        this.message = '自動投入：' + this.phase;
        return;
      }
    } else if (separationDue(f.parts, f.fuel, f.stage)) this.stageOn(f, false);
    else this.dueSince = null;

    const com = centerOfMass(f),
      o = orbitState(com, f.vel),
      up = localUp(com);
    this.plane ??= ascentPlane(up, this.inclination);
    const tangent = this.plane.clone().cross(up).normalize(),
      r = radial(com);
    const air = atmosphere(o.altitude),
      force = availableEngineForce(f, air.density, air.pressure),
      a = force.length() / f.stats.mass;
    if (!a) {
      f.throttle = 0;
      // An empty or dry stage can be followed by another ignition on the next update.
      if (f.stage === previousStage) {
        this.done = true;
        this.phase = '推力不足';
        this.completionMessage = '点火段の合計推力がゼロです';
        this.message = this.completionMessage;
      }
      return;
    }
    const turning = this.turning(o),
      {path} = this.options,
      turnStart = path.on ? path.start * 1000 : 800,
      turnEnd = path.on ? path.end * 1000 : 35000;
    const lateral = turning
      ? T.MathUtils.clamp(-f.vel.dot(this.plane) / 60 - r.dot(this.plane) / 3600, -3, 3) *
        T.MathUtils.clamp((o.altitude - turnStart) / 5000, 0, 1)
      : T.MathUtils.clamp(-f.vel.dot(this.plane) / 10 - r.dot(this.plane) / 400, -20, 20);
    let command: T.Vector3;
    if (turning) {
      const angle = path.on
        ? ((90 - turnPitch(o.altitude, path)) * Math.PI) / 180
        : (T.MathUtils.clamp((o.altitude - 800) / 34200, 0, 1) * Math.PI) / 3;
      command = up
        .clone()
        .multiplyScalar(a * Math.cos(angle))
        .addScaledVector(tangent, a * Math.sin(angle))
        .addScaledVector(this.plane, lateral);
      // Full thrust up to the acceleration limit: an overpowered booster would otherwise cross the
      // dense air at several times the dynamic pressure of the flight the pitch programme is made for.
      f.throttle = this.cap(f, a, air.density);
      const vertical = o.altitude < turnStart;
      this.phase = vertical ? '垂直上昇' : '重力ターン';
      // The climb gathers speed by what the thrust leaves over the weight, without air.
      const climb = a * f.throttle * Math.cos(angle) - PLANET.mu / (o.radius * o.radius),
        height = (vertical ? turnStart : turnEnd) - o.altitude;
      if (climb > 0.1)
        this.nextIn = (Math.sqrt(o.vertical * o.vertical + 2 * climb * height) - o.vertical) / climb;
      else if (o.vertical > 1) this.nextIn = height / o.vertical;
      this.burnAcceleration = a * f.throttle;
      command = this.withinFlow(f, command, air.density);
      // The insertion turns on from here at its own rate, instead of jumping to its first direction.
      this.command = command.clone().normalize();
      this.commandTime = f.universalTime;
    } else {
      const cap = this.cap(f, a, air.density);
      ({command, throttle: f.throttle} = this.insert(
        f,
        com,
        o,
        this.plane,
        tangent,
        up,
        force,
        a,
        lateral,
        cap
      ));
      if (f.throttle < cap - 1e-6 || !f.throttle) this.limiters = [];
      // A heavy stack swung by its gimbal overshoots a sudden change of direction and can be set
      // spinning: the command turns at most INSERTION_TURN_RATE.
      const unit = command.clone().normalize(),
        last = this.command,
        step = ((INSERTION_TURN_RATE * Math.PI) / 180) * Math.max(0, f.universalTime - this.commandTime);
      if (last && command.lengthSq() > 0) {
        const angle = last.angleTo(unit);
        if (angle > step)
          command = last
            .clone()
            .lerp(unit, step / angle)
            .normalize();
      }
      command = this.withinFlow(f, command, air.density);
      if (command.lengthSq() > 0) this.command = command.clone().normalize();
      this.commandTime = f.universalTime;
    }
    if (command.lengthSq() > 0)
      f.holdQ = this.options.roll.on
        ? rolled(
            force.normalize(),
            command.normalize(),
            tangent.clone().cross(up),
            this.options.roll.value,
            f.instrumentRotation
          )
        : (attitudeTarget(this.attitude ?? f.q, force, command) ?? f.q.clone());
    this.attitude = f.holdQ.clone();
    f.sas = true;
    f.sasMode = 'hold';
    this.actualInclination = orbitInclination(r, f.vel);
    if (
      o.periapsis >= this.altitude - this.tolerance &&
      o.apoapsis <= this.altitude + this.tolerance &&
      o.energy < 0 &&
      this.actualInclination !== null &&
      this.planeError(r, f.vel) <= this.planeTolerance(up)
    ) {
      f.throttle = 0;
      this.done = true;
      this.phase = '周回達成';
      if (this.matchPlane)
        this.completionMessage =
          '目標の軌道面の軌道に乗りました（面の差 ' + this.planeError(r, f.vel).toFixed(2) + '°）';
    } else if (
      !this.options.circularize &&
      this.insertion !== 'raise' &&
      !turning &&
      o.altitude >= PLANET.atmosphereTop
    ) {
      f.throttle = 0;
      this.done = true;
      this.phase = '遠点到達';
      this.completionMessage =
        '遠点 ' + (o.apoapsis / 1000).toFixed(1) + ' km へ上がる道すじに乗りました（円軌道化は行いません）';
    }

    this.message = '自動投入：' + this.phase;
  }
  /** How near (degrees) the orbit comes to the wanted plane: a target's, only where the craft crosses it. */
  private planeTolerance(up: T.Vector3): number {
    return this.matchPlane && this.plane
      ? Math.max(0.25, (Math.asin(Math.min(1, Math.abs(up.dot(this.plane)))) * 180) / Math.PI + 0.05)
      : 0.25;
  }
  /** Degrees from the wanted inclination, or from the wanted plane where one is given. */
  private planeError(r: T.Vector3, velocity: T.Vector3): number {
    if (this.matchPlane && this.plane) return (r.clone().cross(velocity).angleTo(this.plane) * 180) / Math.PI;
    return Math.abs((this.actualInclination ?? NaN) - this.inclination);
  }
  /**
   * One step of the insertion above 35 km: the commanded thrust direction (or the attitude to hold
   * while coasting) and the throttle. `lateral` (m/s²) keeps the orbit in the target plane.
   */
  insert(
    f: Flight,
    com: T.Vector3,
    o: ReturnType<typeof orbitState>,
    plane: T.Vector3,
    tangent: T.Vector3,
    up: T.Vector3,
    force: T.Vector3,
    a: number,
    lateral: number,
    cap: number
  ): {command: T.Vector3; throttle: number} {
    const target = this.altitude,
      floor = Math.min(INSERTION_ACCELERATION_FLOOR / a, cap),
      throttleFor = (dv: number) =>
        T.MathUtils.clamp(dv / (a * cap * INSERTION_TIME_CONSTANT), floor / cap, 1) * cap,
      inPlane = f.vel.clone().addScaledVector(plane, -f.vel.dot(plane)),
      prograde = inPlane.lengthSq() > 0 ? inPlane.normalize() : tangent.clone(),
      // How far one m/s along a direction moves the apoapsis (m).
      apoapsisSlope = (direction: T.Vector3) =>
        orbitState(com, f.vel.clone().add(direction)).apoapsis - o.apoapsis,
      inAir = o.altitude < PLANET.atmosphereTop;
    this.burnAcceleration = a * cap;
    const axis = force.clone().applyQuaternion(f.q).normalize(),
      // The direction along which thrust leaves the apoapsis where it is, turned up or down by the
      // apoapsis error (positive raises it).
      holding = (error: number) => {
        const gu = apoapsisSlope(up),
          gt = apoapsisSlope(tangent),
          gradient = up.clone().multiplyScalar(gu).addScaledVector(tangent, gt).normalize();
        return tangent
          .clone()
          .multiplyScalar(gu)
          .addScaledVector(up, -gt)
          .normalize()
          .addScaledVector(gradient, error)
          .normalize();
      };
    const coast = (push = tangent, down = false): {command: T.Vector3; throttle: number} => {
      this.insertion = 'coast';
      this.phase = down ? '近点へ慣性飛行' : '遠点へ慣性飛行';
      // Engine off: along the flight while the air would turn the vessel, then where the
      // circularisation will push.
      return {command: inAir ? prograde : push.clone(), throttle: 0};
    };
    if (this.insertion === 'coast') {
      if (o.apoapsis < target - CIRCULAR_WINDOW && o.vertical > 0 && o.periapsis < PLANET.atmosphereTop)
        // Drag in the upper air lowered the apoapsis while coasting: raise it again.
        this.insertion = 'raise';
      else {
        // The burn is centred on an apsis and moves the other one to the target: on the way up the
        // apoapsis, and in a closed orbit left outside the tolerance the apsis nearer the target.
        // (Flown to its end in tests/ascent-from-orbit.test.mjs.)
        const closed = o.periapsis >= PLANET.atmosphereTop,
          atPeriapsis = closed && Math.abs(o.periapsis - target) < Math.abs(o.apoapsis - target),
          apsis = (atPeriapsis ? o.periapsis : o.apoapsis) + PLANET.radius,
          other = (atPeriapsis ? o.apoapsis : o.periapsis) + PLANET.radius,
          speed = (r: number, s: number) => Math.sqrt((2 * PLANET.mu * s) / (r * (r + s))),
          change = speed(apsis, target + PLANET.radius) - speed(apsis, other),
          dv = Math.abs(change),
          // An orbit that reaches too high is lowered at its periapsis, tail first.
          push = tangent.clone().multiplyScalar(change < 0 && closed ? -1 : 1),
          wait = closed ? timeToApsis(o, atPeriapsis) : o.vertical > 0 ? timeToApsis(o, false) : 0;
        // A stack that turns only on its gimbal leaves the coast early enough to turn at the
        // commanded rate under the floor thrust; once pointed it waits for the ignition unpowered.
        const turn =
            Math.acos(T.MathUtils.clamp(axis.dot(push), -1, 1)) / ((INSERTION_TURN_RATE * Math.PI) / 180),
          ignition = wait - this.insertionBurn(f, dv, a * cap).centre;
        this.ignitionIn = Math.max(0, ignition);
        if (ignition > turn) {
          this.coastRemaining = ignition - turn;
          this.nextIn = this.coastRemaining;
          return coast(push, atPeriapsis);
        }
        this.ignition = f.universalTime + ignition;
        this.insertion = 'circularise';
      }
    }
    // Joined near the top of its arc with the apoapsis at the target but for some metres: the time for the
    // circularisation has come. Raising those last metres with the throttle meant for them lifted the
    // periapsis for a minute instead, two seconds before its own end all the while.
    if (
      this.insertion === 'raise' &&
      !this.stopping &&
      !inAir &&
      o.energy < 0 &&
      Math.abs(o.apoapsis - target) < CIRCULAR_WINDOW &&
      (o.vertical <= 0 || timeToApsis(o, false) < this.insertionBurn(f, circularChange(o), a * cap).centre)
    ) {
      this.ignition = f.universalTime;
      this.insertion = 'circularise';
    }
    if (this.insertion === 'raise') {
      this.phase = '遠点上昇';
      if (o.energy < 0 && o.apoapsis < target) {
        // Pitch about the flight path so that the apoapsis stays half the remaining burn ahead, and
        // at least high enough that the apoapsis reaches the target before the horizontal speed is
        // built.
        const path = Math.asin(T.MathUtils.clamp(prograde.dot(up), -1, 1)),
          lead = o.vertical > 0 ? timeToApsis(o, false) : 0,
          deficit = Math.max(1, Math.sqrt(PLANET.mu / (target + PLANET.radius)) - f.vel.dot(tangent)),
          wanted = T.MathUtils.clamp(deficit / (a * cap) / 2, ...APOAPSIS_LEAD),
          gu = apoapsisSlope(up),
          gt = apoapsisSlope(tangent),
          steepest = Math.atan2(gu, gt),
          needed = (target - o.apoapsis) / deficit / Math.hypot(gu, gt),
          lowest = needed >= 1 ? steepest : steepest - Math.acos(Math.max(-1, needed)),
          held = T.MathUtils.clamp(
            path + ((LEAD_GAIN * Math.PI) / 180) * (wanted - lead),
            path - (LEAD_RANGE[0] * Math.PI) / 180,
            path + (LEAD_RANGE[1] * Math.PI) / 180
          ),
          pitch = Math.min(Math.max(held, lowest), Math.PI / 2),
          direction = tangent.clone().multiplyScalar(Math.cos(pitch)).addScaledVector(up, Math.sin(pitch)),
          slope = apoapsisSlope(direction),
          dv = slope > 0 ? (target - o.apoapsis) / slope : Infinity,
          throttle = throttleFor(dv);
        if (Number.isFinite(dv)) this.nextIn = dv / (a * throttle);
        return {command: direction.multiplyScalar(a).addScaledVector(plane, lateral), throttle};
      }
      // The engine goes out with the nose at rest: in a second its gimbal stops a swing that the wheels of a
      // heavy stack would follow all the way round. What that adds to the apoapsis the tolerance takes.
      const swing = f.omega.clone().addScaledVector(axis, -f.omega.dot(axis)).length();
      if (this.stopping) {
        if (swing > STOP_RATE && o.apoapsis < target + this.tolerance / 2)
          return {command: axis, throttle: floor};
        this.stopping = false;
        return coast();
      }
      if (o.energy < 0 && o.apoapsis <= target + CIRCULAR_WINDOW) {
        if (swing <= STOP_RATE || axis.dot(tangent) > Math.cos(STOP_ANGLE)) return coast();
        this.stopping = true;
        return {command: axis, throttle: floor};
      }
      // Above the air, joined late or for a lower orbit: pushing down there costs the whole ascent again.
      // The burn at the apoapsis lifts the periapsis to the target, and the next one, there, lowers the rest.
      if (o.energy < 0 && !inAir) return coast();
      // Above the target (an overpowered gravity turn): turn below the direction that holds the
      // apoapsis, so the burn lowers it while it still adds the horizontal speed the orbit needs.
      // Until it points there the floor only turns the craft: at the cap it would go on climbing meanwhile.
      const down = holding(-0.5);
      return {
        command: down.clone().multiplyScalar(a).addScaledVector(plane, lateral),
        throttle: axis.dot(down) > Math.cos((30 * Math.PI) / 180) ? cap : floor
      };
    }
    // Circularise: steer the velocity to that of the orbit with an apsis here and the other at the
    // target, in a plane of the target inclination (the out-of-plane part is removed too). Centred
    // on an apoapsis at the target, that is the target orbit.
    this.phase = '円軌道化';
    // The horizontal speed at this radius of the orbit whose other apsis is at the target.
    const radius = o.radius,
      targetRadius = target + PLANET.radius,
      horizontal = (
        this.matchPlane
          ? plane.clone().addScaledVector(up, -plane.dot(up)).cross(up).normalize()
          : inclinedTangent(plane, up, this.inclination)
      ).multiplyScalar(Math.sqrt((2 * PLANET.mu * targetRadius) / (radius * (radius + targetRadius)))),
      // A long burn sinks below the apoapsis it is centred on. Below a quarter of the tolerance it
      // climbs back while much of the burn remains; near its end the vertical speed is brought to
      // zero, since any left over moves both apsides.
      remaining = horizontal.clone().sub(f.vel).length(),
      desired = horizontal.addScaledVector(
        up,
        T.MathUtils.clamp((target - this.tolerance / 4 - o.altitude) / CLIMB_TIME, 0, CLIMB_SPEED) *
          T.MathUtils.clamp(remaining / CLIMB_FADE - 1, 0, 1)
      ),
      dv = desired.sub(f.vel),
      along = dv.dot(axis);
    if (
      (o.periapsis >= target - CIRCULAR_WINDOW &&
        o.apoapsis <= target + CIRCULAR_WINDOW &&
        this.actualInclination != null &&
        this.planeError(up, f.vel) <= PLANE_WINDOW) ||
      dv.length() < 0.5 ||
      // On the frozen axis the burn ends once it no longer closes the gap.
      (this.burnAxis && (along < 0.3 || dv.length() > this.burnRemaining))
    ) {
      this.burnAxis = null;
      this.burnRemaining = Infinity;
      // Done with this burn: hold the attitude. Outside the tolerance the apoapsis is raised again
      // where it is short, and otherwise circularised again at the next apoapsis.
      if (!(o.periapsis >= target - this.tolerance && o.apoapsis <= target + this.tolerance))
        this.insertion =
          o.apoapsis < target - CIRCULAR_WINDOW && o.periapsis < PLANET.atmosphereTop ? 'raise' : 'coast';
      return {command: axis, throttle: 0};
    }
    this.burnRemaining = dv.length();
    this.ignitionIn = Math.max(0, this.ignition - f.universalTime);
    this.nextIn =
      this.ignitionIn > 0 ? this.ignitionIn : this.insertionBurn(f, dv.length(), a * cap).duration;
    // In its last quarter second the remaining change turns quickly as it shrinks; the burn keeps
    // its axis then instead of swinging the vessel after it.
    if (dv.length() < 0.25 * a * cap) this.burnAxis ??= dv.clone().normalize();
    if (this.burnAxis) return {command: this.burnAxis.clone(), throttle: throttleFor(along)};
    // Off the commanded direction the engine stays at the floor: its gimbal is what turns a heavy
    // stack, and the closed loop takes back what it pushes the wrong way.
    const aligned = along / dv.length(),
      // A correction of a few metres a second is turned to with a push that is small against it: the floor
      // would spend more on the turn than there is to correct, and chase what it changes.
      turning = Math.min(floor, Math.max(LEAST_THROTTLE, dv.length() / (a * TURN_TIME)));
    // Before the ignition the floor only turns the vessel.
    if (f.universalTime < this.ignition)
      return {command: dv, throttle: aligned > Math.cos((10 * Math.PI) / 180) ? 0 : turning};
    return {
      command: dv,
      throttle: aligned > Math.cos((20 * Math.PI) / 180) ? throttleFor(dv.length()) : turning
    };
  }
}
/**
 * The attitude with the thrust along `command` and the craft's top (−Z, navigation.ts) `degrees` to the right
 * of heads up. `across`: the horizontal direction to the left or right of the flight path, which never lines up
 * with the nose: straight up too the roll is defined.
 */
function rolled(
  force: T.Vector3,
  command: T.Vector3,
  across: T.Vector3,
  degrees: number,
  instruments: T.Quaternion
): T.Quaternion {
  const right = across.addScaledVector(command, -across.dot(command)).normalize(),
    top = right
      .clone()
      .cross(command)
      .applyAxisAngle(command, (degrees * Math.PI) / 180),
    level = new T.Quaternion().setFromRotationMatrix(
      new T.Matrix4().makeBasis(top.clone().cross(command), command, top.clone().negate())
    );
  // The command part may be mounted turned about the length of the craft.
  if (new T.Vector3(0, 1, 0).applyQuaternion(instruments).y > 0.999)
    level.multiply(instruments.clone().invert());
  return level.multiply(new T.Quaternion().setFromUnitVectors(force, new T.Vector3(0, 1, 0)));
}
/** The speed change (m/s) that makes a bound orbit a circle at its apoapsis. */
function circularChange(o: Pick<ReturnType<typeof orbitState>, 'energy' | 'apoapsis'>): number {
  const r = o.apoapsis + PLANET.radius;
  return Math.max(0.5, Math.sqrt(PLANET.mu / r) - Math.sqrt(Math.max(0, 2 * (o.energy + PLANET.mu / r))));
}
/** Seconds until the periapsis or apoapsis of a bound orbit (0 at an unbound or circular one). */
export function timeToApsis(
  o: Pick<ReturnType<typeof orbitState>, 'energy' | 'eccentricity' | 'radius' | 'vertical'>,
  periapsis: boolean
): number {
  if (!(o.energy < 0) || o.eccentricity < 1e-6) return 0;
  const semiMajor = -PLANET.mu / (2 * o.energy),
    cosE = T.MathUtils.clamp((1 - o.radius / semiMajor) / o.eccentricity, -1, 1),
    E = o.vertical > 0 ? Math.acos(cosE) : 2 * Math.PI - Math.acos(cosE),
    M = E - o.eccentricity * Math.sin(E),
    n = Math.sqrt(PLANET.mu / semiMajor ** 3);
  return (periapsis ? 2 * Math.PI - M : (3 * Math.PI - M) % (2 * Math.PI)) / n;
}
/**
 * The horizontal direction of flight, at the position `up`, of the orbit with the given inclination
 * whose plane is nearest `plane`. Off the launch plane by a few kilometres, the launch plane itself
 * would leave the orbit a few tenths of a degree off its inclination.
 */
export function inclinedTangent(plane: T.Vector3, up: T.Vector3, inclination: number): T.Vector3 {
  const e1 = plane.clone().addScaledVector(up, -plane.dot(up)).normalize(),
    e2 = up.clone().cross(e1),
    s = Math.hypot(e1.x, e2.x),
    c = Math.cos((inclination * Math.PI) / 180);
  let normal = e1;
  if (s > 1e-9 && Math.abs(c) <= s) {
    const base = Math.atan2(e2.x, e1.x),
      spread = Math.acos(c / s),
      // Of the two planes with that inclination through here, the one turned less from `plane`.
      phi = [base + spread, base - spread]
        .map(x => Math.atan2(Math.sin(x), Math.cos(x)))
        .reduce((p, q) => (Math.abs(q) < Math.abs(p) ? q : p));
    normal = e1.clone().multiplyScalar(Math.cos(phi)).addScaledVector(e2, Math.sin(phi));
  }
  return normal.cross(up).normalize();
}
