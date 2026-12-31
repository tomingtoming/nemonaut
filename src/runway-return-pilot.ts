// Return-to-runway guidance for aircraft: flies a planned route (return-route.ts) to the start of
// the final approach at 350 m, then holds the centreline until the landing session takes over.
// (The way home from orbit is capsule-landing.ts, a different pilot.)
import * as T from 'three';
import {PRIMARY, bodyAltitude} from './celestial.js';
import {atmosphere} from './planet.js';
import {
  fixedToInertial,
  inertialToFixed,
  launchSiteOrientation,
  surfaceRelativeVelocity,
  surfaceOrientation
} from './surface-frame.js';
import {compassHeading} from './navigation.js';
import {runwayApproach, RUNWAY} from './runway-navigation.js';
import {
  CruisePilot,
  cruiseReadiness,
  cruiseSettings,
  cruiseTargetReadiness,
  type CruisePrevious,
  type CruiseTelemetry
} from './cruise-pilot.js';
import {TakeoffPrototype, type AutopilotCommands} from './takeoff-prototype.js';
import {landingReadiness} from './landing-session.js';
import {approachShape, approachSpeedLimit, returnSpeed, type ApproachShape} from './slow-approach.js';
import {planReturnRoute, routePoint, withLead, type ReturnRoute} from './return-route.js';
import {rollServo} from './roll-servo.js';
import type {Flight} from './core.js';
import {centerOfMass} from './center-of-mass.js';
export interface ReturnSettings {
  speed?: number;
  end?: string;
}
/** The cruise sample (absent until the cruise pilot's first guidance sample) plus the route progress. */
export interface ReturnTelemetry extends Partial<CruiseTelemetry> {
  remaining: number;
  cross: number;
  progress: number;
  length: number;
  error: number;
}

// A cruise target must hold a number: a missing compass heading becomes NaN, which the cruise
// pilot's target check rejects on its next guidance sample exactly as it rejected null.
const unknownHeading = (heading: number | null): number => heading ?? NaN;
/**
 * Seconds of flight the landing plan must stay valid for once requested: the worker answers in about
 * half a second at real time, longer under time warp or a loaded machine. A plan requested while the
 * craft still drifts across the centreline after its turn onto final (overshoots reach about 250 m, the
 * corridor's edge) went stale before it arrived.
 */
export const CAPTURE_LATENCY = 10;
/**
 * Where the route meets the extended centreline, metres before the threshold. It ended 8850 m out and the
 * landing was prepared from 10 km: the turn onto final overshot the centreline by up to 340 m and the craft
 * had not settled inside the 250 m corridor by then. It now ends 46 s of flight further out (13.85 km for
 * plane-large at 108 m/s, 10.9 km for the light aircraft at 45 m/s), so the craft settles on the centreline
 * before the landing is prepared; a fixed 13.85 km kept a slow craft on final for 5 minutes.
 */
/**
 * The first turn is as wide as the speed at the start needs, the turn onto final as the return speed needs: with
 * the wide one at both ends a fast craft that asked 3 km from the runway went 21 km away first.
 */
const SLOWING = 0.4,
  /** Metres by which a straight run ahead before the first turn is tried longer. */
  LEAD = 500,
  /** The narrowest turn planned (m), and the bank it is flown with (rad): a slow craft may fly this fast in it. */
  NARROWEST = 2500,
  BANK = (15 * Math.PI) / 180,
  QUICK = Math.sqrt(NARROWEST * 9.81 * Math.tan(BANK)),
  /** Seconds between two looks for a shorter way, and the share of the way left that one has to come to. */
  LOOK = 10,
  /** Faster than so many times the return speed it goes straight on first; below so many it is slow, for so long (s), and so far down (m). */
  FAST = 1.4,
  SLOW = 1.12,
  STEADY = 8,
  DOWN = 520,
  LONGEST = 300,
  SHORTER = 0.85;
/** Deceleration (m/s²) with the engines idle halfway between two speeds: what the body alone brakes, at least SLOWING. */
function slowing(f: Flight, fast: number, slow: number): number {
  const speed = (fast + slow) / 2,
    air = atmosphere(bodyAltitude(f.pos, f.universalTime)),
    area = f.bodyAerodynamics.dragArea(FORWARD, speed / air.soundSpeed);
  return Math.max(SLOWING, (air.density * speed ** 2 * area) / 2 / f.stats.mass, 0.75 * held(f, speed, fast));
}
/** What the air holds the whole craft back with now (m/s²), wings and all, at another speed than it flies. */
function held(f: Flight, speed: number, now: number): number {
  const {force, engineForce} = f.telemetry;
  if (!force || !engineForce || !(now > 1)) return 0;
  const way = surfaceRelativeVelocity(f.pos, f.vel, f.universalTime).normalize(),
    back = engineForce.clone().sub(force).dot(way) / f.stats.mass;
  return Number.isFinite(back) ? Math.max(0, back) * Math.min(1, speed / now) ** 2 : 0;
}
const FORWARD = new T.Vector3(0, 0, 1);
// The driver's cruise pilot is installed by the constructor and never removed.
function cruisePilot(driver: TakeoffPrototype): CruisePilot {
  if (!driver.cruise) throw TypeError('The return guidance has no cruise pilot');
  return driver.cruise;
}
/** Seconds of a recovery after which the craft turns back to the runway, and after which level flight is enough of it. */
const TURN_BACK = 150,
  ENOUGH = 240;
export {approachSpeedLimit};
// Initial local return envelope; no terrain/obstacle avoidance.
export function returnReadiness(f: Flight, requested = 90, end = '09'): string | null {
  const speed = returnSpeed(f, requested),
    {height, floor} = approachShape(f, speed);
  if (!['09', '27'].includes(end)) return '着陸方向を選択してください';
  const problem = cruiseReadiness(f, floor);
  if (problem) return problem;
  const h = bodyAltitude(f.pos, f.universalTime),
    r = runwayApproach(f.pos, f.universalTime);
  if (h > 1500)
    return `高すぎます（${Math.round(h)} m）。1500 m 以下まで下りてから押してください。高度の欄を 1200 にして「開始」を押すと、自動で下ります`;
  if (!r || r.distance > 40000) return '滑走路から遠すぎます。40 km 以内まで近づいてから押してください';
  return cruiseTargetReadiness(f, {
    speed,
    altitude: height,
    heading: end === '27' ? 270 : 90,
    mode: 'altitude'
  });
}
export class ReturnPilot {
  declare end: string;
  declare heading: number;
  declare owner: Flight;
  declare previous: CruisePrevious;
  declare phase: string;
  declare running: boolean;
  declare orientation: T.Quaternion;
  declare inverse: T.Quaternion;
  declare route: ReturnRoute;
  /** The return speed (m/s), and where the route ends: metres before the runway. */
  declare speed: number;
  declare finalLeg: number;
  /** The measures of its circuit (slow-approach.ts). */
  declare shape: ApproachShape;
  /** Seconds since it broke off, and level flight in them. */
  declare private recovering: number;
  /** The speed (m/s) between the first turn and the last. */
  declare transit: number;
  /** The deceleration (m/s²) the craft has shown with its engines idle; 0 until then. */
  declare private brakes: number;
  /**
   * Straight on until it is slow and down: a light craft that sinks with its engines idle and loses speed may stall in a turn.
   * The way is planned from there. The heading it keeps (degrees), and since when it has been slow (s under way).
   */
  declare private settling: {heading: number; slow: number | null} | null;
  /** The least speed (m/s) at which this craft was seen to hold its height; 0: any. */
  declare private floor: number;
  declare private sinking: number;
  /** When the way was last looked at (s under way), how fast it was then, and whether the engines idled since. */
  declare private look: {time: number; speed: number; idle: boolean};
  declare progress: number;
  declare maxRouteError: number;
  declare elapsed: number;
  declare lastCross: number | undefined;
  declare driver: TakeoffPrototype;
  declare reason: string | undefined;
  declare recoveryReason: string | undefined;
  declare faultMessage: string | undefined;
  declare telemetry: ReturnTelemetry | CruiseTelemetry | undefined;
  constructor(f: Flight, {speed: requested = 90, end = '09'}: ReturnSettings = {}) {
    const speed = returnSpeed(f, requested);
    const problem = returnReadiness(f, speed, end);
    if (problem) throw Error(problem);
    this.end = end;
    this.speed = speed;
    this.shape = approachShape(f, speed);
    this.finalLeg = this.shape.leg;
    this.recovering = 0;
    this.heading = end === '27' ? 270 : 90;
    this.owner = f;
    // Given back, the craft holds its attitude: a direction followed before does not come back.
    this.previous = {sas: f.sas, sasMode: 'hold', trim: f.trim};
    this.phase = 'return';
    this.running = true;
    this.orientation = launchSiteOrientation('runway');
    this.inverse = this.orientation.clone().invert();
    this.brakes = this.floor = this.sinking = 0;
    const flown = surfaceRelativeVelocity(f.pos, f.vel, f.universalTime).length();
    // Between the turns a slow craft that has been faster stays so, as far as its turns do not get wider by it.
    this.transit = !this.shape.slow && QUICK > 1.2 * speed ? Math.max(speed, Math.min(QUICK, flown)) : speed;
    this.look = {time: 0, speed: flown, idle: false};
    this.route = this.plan(f);
    this.settling =
      flown > FAST * speed
        ? {
            heading: unknownHeading(
              compassHeading(surfaceRelativeVelocity(f.pos, f.vel, f.universalTime), f.pos, f.universalTime)
            ),
            slow: null
          }
        : null;
    this.progress = 0;
    this.maxRouteError = 0;
    this.elapsed = 0;
    this.driver = new TakeoffPrototype(f, {
      speed,
      altitude: this.shape.height,
      rotation: 12,
      integral: true,
      handoff: 'attitude'
    });
    // A missing compass heading is refused by cruiseSettings, as CruisePilot would refuse it.
    this.driver.cruise = new CruisePilot(
      f,
      cruiseSettings({
        speed,
        altitude: 350,
        heading:
          compassHeading(new T.Vector3(0, 0, 1).applyQuaternion(f.q), centerOfMass(f), f.universalTime) ??
          undefined
      })
    );
    this.driver.cruise.lowest = Math.min(300, this.shape.floor);
    this.driver.cruise.target.altitude = this.shape.height;
  }
  /** The shortest way from where the craft is now to the start of the final approach. */
  private plan(f: Flight): ReturnRoute {
    const center = centerOfMass(f);
    const local = inertialToFixed(center, f.universalTime).applyQuaternion(this.inverse);
    const v = surfaceRelativeVelocity(center, f.vel, f.universalTime)
      .applyQuaternion(surfaceOrientation(f.universalTime).invert())
      .applyQuaternion(this.inverse);
    const {speed, end} = this,
      idle = Math.max(slowing(f, v.length(), speed), this.brakes),
      {slow, height, radius, shortest} = this.shape,
      h = bodyAltitude(center, f.universalTime),
      turn = (v: number) => Math.max(slow ? radius : NARROWEST, v ** 2 / (9.81 * Math.tan(BANK)));
    // Room to lose the speed and the height before the final approach, and to settle on it: at least 5 m/s of
    // descent, and SLOWING with the engines idle.
    // (A slow craft sinks as its glide path does, and climbs a metre a second.)
    const minLength = slow
      ? Math.max(shortest, h > height ? (h - height) / Math.tan((this.shape.slope * Math.PI) / 180) : 0)
      : Math.max(
          shortest,
          (Math.max(0, h - height) / 5 + 30) * speed,
          (v.lengthSq() - speed ** 2) / (2 * idle)
        );
    const from = {x: local.x, y: local.z, heading: Math.atan2(v.z, v.x)},
      to = {
        x: 0,
        y: RUNWAY.center + (end === '27' ? 1 : -1) * (RUNWAY.length / 2 + this.finalLeg),
        heading: end === '27' ? -Math.PI / 2 : Math.PI / 2
      };
    // Where the tight circle lies inside the wide one no straight joins them: there the way with two wide turns
    // can be the shorter one. A fast craft turns wide, a jet at 240 m/s on 22 km: it can be shorter to slow down
    // straight ahead first and to turn when the turn has become tight.
    const brakes = 0.7 * idle,
      straight = Math.max(0, (v.lengthSq() - speed ** 2) / (2 * brakes));
    let best: ReturnRoute | null = null;
    for (let lead = 0; lead === 0 || lead < straight + LEAD; lead += LEAD) {
      const then = Math.sqrt(Math.max(speed ** 2, v.lengthSq() - 2 * brakes * lead)),
        ahead = {
          ...from,
          x: from.x + lead * Math.cos(from.heading),
          y: from.y + lead * Math.sin(from.heading)
        };
      for (const goalRadius of [turn(speed), turn(then)]) {
        const way = planReturnRoute(ahead, to, {
          radius: turn(then),
          goalRadius,
          minLength: Math.max(0, minLength - lead)
        });
        if (!best || way.length + lead < best.length) best = lead ? withLead(way, from, lead) : way;
      }
    }
    if (!best) throw TypeError('No way back');
    return best;
  }
  stop(reason = 'manual'): void {
    if (!this.running) return;
    this.running = false;
    this.reason = reason;
    this.phase = reason === 'fault' ? 'failed' : 'stopped';
    Object.assign(this.owner, this.previous);
    this.owner.holdQ = this.owner.q.clone();
    if (reason === 'fault') this.owner.throttle = 0;
  }
  recover(reason = '着陸準備を中止しました'): void {
    if (!this.running) return;
    const f = this.owner,
      center = centerOfMass(f);
    this.phase = 'recovery';
    this.driver.target.speed = Math.max(this.speed, this.floor);
    this.recoveryReason = reason;
    const cruise = cruisePilot(this.driver);
    this.recovering = 0;
    cruise.lean = 0;
    cruise.target.altitude = this.shape.slow ? this.shape.height : 600;
    cruise.target.heading = unknownHeading(
      compassHeading(new T.Vector3(0, 0, 1).applyQuaternion(f.q), center, f.universalTime)
    );
  }
  /** Why the landing could not be prepared before the way to the runway got too short. */
  private missed(f: Flight, cross: number): string {
    const {low, high, corridor, least} = this.shape,
      h = bodyAltitude(centerOfMass(f), f.universalTime),
      speed = surfaceRelativeVelocity(f.pos, f.vel, f.universalTime).length();
    return h > high
      ? `進入の高さより高すぎました（${Math.round(h)} m）`
      : h < low
        ? `進入の高さより低すぎました（${Math.round(h)} m）`
        : Math.abs(cross) > corridor
          ? '滑走路の中心線に乗れませんでした'
          : speed < least
            ? `進入には遅すぎました（${Math.round(speed)} m/s）`
            : '着陸準備の範囲を通過しました';
  }
  /** Seconds of flight left to the runway; null while it climbs away from a failed approach. */
  timeLeft(): number | null {
    if (this.phase.startsWith('recovery')) return null;
    const now = surfaceRelativeVelocity(this.owner.pos, this.owner.vel, this.owner.universalTime).length(),
      left = this.route.length - this.progress,
      // Slowing down first, then on at the speed between the turns, and the end of it at that of the approach.
      brakes = Math.max(slowing(this.owner, now, this.transit), this.brakes),
      first = Math.min(left, Math.max(0, now ** 2 - this.transit ** 2) / (2 * brakes)),
      last = Math.min(left - first, this.slowFrom());
    return (
      first / ((now + this.transit) / 2) +
      (left - first - last) / this.transit +
      last / ((this.transit + this.speed) / 2) +
      // (A slow craft flies the final approach a fifth slower still.)
      this.finalLeg / (this.shape.slow ? 0.8 * this.speed : this.speed)
    );
  }
  /** Level, with the stick nearly all the way back: slower than this its tail does not hold it, and it flies on faster. */
  private hold(dt: number): void {
    const told = this.driver.cruise?.telemetry;
    if (!told) return;
    this.sinking = (this.driver.pitchDemand ?? 0) < -0.65 && Math.abs(told.bank) < 10 ? this.sinking + dt : 0;
    if (this.sinking < 1 || this.floor > 1.8 * this.speed) return;
    this.sinking = 0;
    this.floor = Math.max(this.floor, 1.12 * told.speed);
    this.transit = Math.max(this.transit, this.floor);
    // (At once, not at the easy rate of any other change of speed.)
    const cruise = cruisePilot(this.driver);
    cruise.target.speed = Math.max(cruise.target.speed, Math.min(350, this.floor));
  }
  private settle(f: Flight, dt: number, s: NonNullable<ReturnPilot['settling']>): AutopilotCommands {
    const cruise = cruisePilot(this.driver),
      speed = surfaceRelativeVelocity(f.pos, f.vel, f.universalTime).length(),
      least = Math.max(this.speed, this.floor);
    this.driver.target.speed = least;
    cruise.target.heading = s.heading;
    if (speed < SLOW * least) s.slow ??= this.elapsed;
    if (
      s.slow !== null &&
      this.elapsed - s.slow > STEADY &&
      (bodyAltitude(f.pos, f.universalTime) < DOWN || this.elapsed > LONGEST)
    ) {
      this.settling = null;
      this.route = this.plan(f);
      this.progress = this.maxRouteError = this.elapsed = 0;
      this.look = {time: 0, speed, idle: false};
      this.lastCross = undefined;
    }
    const commands = this.drive(f, dt);
    this.telemetry = cruise.telemetry;
    return commands;
  }
  /** Metres before the end of the way at which it slows down for the approach: it has done so when the last turn begins. */
  private slowFrom(): number {
    const turn = this.route.segments.at(-1);
    return this.transit > this.speed
      ? (turn?.type === 'arc' ? turn.length : 0) +
          (this.transit ** 2 - this.speed ** 2) / (2 * SLOWING) +
          10 * this.transit
      : 0;
  }
  /**
   * How soon a craft slows down is known once it does: the way is planned for the least of it, and with a fast jet that
   * was four times too far. Every few seconds a way that is clearly shorter from here is taken instead.
   */
  private lookAgain(f: Flight, idle: boolean): void {
    const speed = surfaceRelativeVelocity(f.pos, f.vel, f.universalTime).length(),
      {look} = this;
    look.idle &&= idle;
    if (this.elapsed - look.time < LOOK) return;
    if (look.idle && speed < look.speed - 1)
      this.brakes = (0.9 * (look.speed - speed)) / (this.elapsed - look.time);
    this.look = {time: this.elapsed, speed, idle: true};
    const left = this.route.length - this.progress;
    if (left < 2 * this.shape.shortest) return;
    const way = this.plan(f);
    if (way.length > SHORTER * left) return;
    this.route = way;
    this.progress = 0;
    this.elapsed = this.look.time = 0;
    this.lastCross = undefined;
  }
  /** On the way round to the start of the final approach: for now it may lead away from the runway. */
  get outbound(): boolean {
    return this.phase === 'return' && this.route.length - this.progress > this.shape.end;
  }
  /** Climbing away from an approach broken off: back over the runway where the height does not come, and on from what there is. */
  private recovery(f: Flight, dt: number): AutopilotCommands {
    const cruise = cruisePilot(this.driver),
      {slow, floor, radius} = this.shape,
      center = centerOfMass(f),
      at = runwayApproach(center, f.universalTime, this.end);
    this.recovering += dt;
    if (at?.bearing != null && at.distance > 3 * radius && this.recovering > (slow ? 5 : TURN_BACK))
      cruise.target.heading = at.bearing;
    const commands = this.drive(f, dt);
    this.telemetry = cruise.telemetry;
    if (!this.running) return commands;
    const enough =
      this.recovering > (slow ? 10 : ENOUGH) &&
      bodyAltitude(center, f.universalTime) > 1.1 * floor &&
      Math.abs(cruise.telemetry?.vertical ?? 9) < (slow ? 3 : 1);
    this.phase = cruise.status === '保持' || enough ? 'recovery-hold' : 'recovery';
    return commands;
  }
  /**
   * The heading (degrees) that follows the way itself, and in a turn the bank of it: a craft that turns within a few hundred
   * metres would cut every corner after a point ahead.
   */
  private along(cruise: CruisePilot, x: number, y: number): number {
    const at = routePoint(this.route, this.progress),
      soon = routePoint(this.route, Math.min(this.route.length, this.progress + 2 * this.speed)),
      off = (y - at.y) * Math.cos(at.heading) - (x - at.x) * Math.sin(at.heading);
    cruise.lean = Math.atan((this.speed ** 2 * soon.curvature) / 9.81);
    return T.MathUtils.euclideanModulo(
      T.MathUtils.radToDeg(at.heading - Math.atan2(off, this.shape.centring)),
      360
    );
  }
  drive(f: Flight, dt: number): AutopilotCommands {
    const commands = this.driver.update(f, dt),
      cruise = cruisePilot(this.driver);
    if (!cruise.running) {
      this.faultMessage = cruise.faultMessage;
      this.stop('fault');
      return {};
    }
    if (this.driver.attitudeTarget) {
      if (!this.driver.lateralBias) throw TypeError('No lateral trim retained');
      this.driver.lateralBias.z = 0;
      commands.roll = rollServo(f, this.driver.attitudeTarget, 12);
    }
    return commands;
  }
  update(f: Flight, dt: number, {manual = false}: {manual?: boolean} = {}): AutopilotCommands {
    if (!this.running) return {};
    if (f !== this.owner || manual) {
      this.stop(manual ? 'manual' : 'vessel changed');
      return {};
    }
    if (f.crashed || !Number.isFinite(dt) || dt < 0) {
      this.stop('fault');
      return {};
    }
    if (dt === 0) return {};
    if (this.phase === 'recovery' || this.phase === 'recovery-hold') return this.recovery(f, dt);
    this.elapsed += dt;
    const center = centerOfMass(f);
    const local = inertialToFixed(center, f.universalTime).applyQuaternion(this.inverse),
      r = runwayApproach(center, f.universalTime, this.end, f.vel);
    const {slow, end: last, centring, corridor, near, height} = this.shape;
    let nearest = this.progress,
      error = Infinity;
    for (
      let d = Math.max(0, this.progress - 100);
      d <= Math.min(this.route.length, this.progress + (slow ? 200 : 1000));
      d += slow ? 5 : 25
    ) {
      const p = routePoint(this.route, d),
        e = Math.hypot(p.x - local.x, p.y - local.z);
      if (e < error) {
        error = e;
        nearest = d;
      }
    }
    this.progress = Math.max(this.progress, nearest);
    const nearEnd = this.progress > this.route.length - last;
    // Past the route's end the craft flies the centreline on, away from the route's last point.
    if (!nearEnd) this.maxRouteError = Math.max(this.maxRouteError, error);
    // After capture, distance to the finished route grows during normal final
    // approach. Measure centreline deviation instead of distance to its endpoint.
    if (f.telemetry.contacts) {
      // Down before the runway: the flight is over, and nothing is left to steer.
      this.stop('landed');
      return {};
    }
    if (!r || !Number.isFinite(error)) {
      this.faultMessage = '帰投経路を維持できません';
      this.stop('fault');
      return {};
    }
    this.hold(dt);
    const late = this.elapsed > 300 + (1.5 * this.route.length) / this.speed;
    if (this.settling && !late) return this.settle(f, dt, this.settling);
    // Off the way, or far longer under way than it takes: it climbs, holds and plans the way anew.
    if ((nearEnd ? Math.abs(r.crossTrack) : error) > 2000 || late) {
      this.recover('帰投経路から外れました');
      return this.drive(f, dt);
    }
    const aim = routePoint(this.route, Math.min(this.route.length, this.progress + 800));
    const target = fixedToInertial(
      new T.Vector3(aim.x, PRIMARY.radius, aim.y)
        .normalize()
        .multiplyScalar(PRIMARY.radius + height)
        .applyQuaternion(this.orientation),
      f.universalTime
    );
    const cruise = cruisePilot(this.driver);
    this.driver.target.speed =
      this.route.length - this.progress > this.slowFrom() ? this.transit : Math.max(this.speed, this.floor);
    cruise.target.heading = nearEnd
      ? this.heading - (Math.atan2(r.crossTrack, centring) * 180) / Math.PI
      : slow
        ? this.along(cruise, local.x, local.z)
        : unknownHeading(compassHeading(target.sub(center), center, f.universalTime));
    if (nearEnd) cruise.lean = 0;
    // Capture only where the craft will still be inside the corridor when the plan arrives.
    const crossRate = this.lastCross === undefined ? 0 : (r.crossTrack - this.lastCross) / dt;
    this.lastCross = r.crossTrack;
    const settled = Math.abs(r.crossTrack + crossRate * CAPTURE_LATENCY) <= corridor;
    this.phase = nearEnd && settled && !landingReadiness(f, this.end) ? 'capture' : 'return';
    // Reaching the end without an accepted landing handoff must not turn back
    // towards a waypoint behind the aircraft.
    if (nearEnd && r.remaining < near) {
      this.recover(this.missed(f, r.crossTrack));
      return this.drive(f, dt);
    }
    const commands = this.drive(f, dt);
    if (this.running && !nearEnd) this.lookAgain(f, f.throttle < 0.02);
    this.telemetry = {
      ...cruise.telemetry,
      remaining: r.remaining,
      cross: r.crossTrack,
      progress: this.progress,
      length: this.route.length,
      error
    };
    return commands;
  }
}
/** The end of the runway a craft is down on sooner from where it flies. */
export function quickerEnd(f: Flight, speed: number): '09' | '27' {
  const [east, west] = (['09', '27'] as const).map(
    end => new ReturnPilot(f, {speed, end}).timeLeft() ?? Infinity
  );
  // (Little sooner is not worth another end than the usual one.)
  return west < east - 30 ? '27' : '09';
}
