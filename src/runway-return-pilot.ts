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
  minimumCruiseSpeed,
  type CruisePrevious,
  type CruiseTelemetry
} from './cruise-pilot.js';
import {TakeoffPrototype, type AutopilotCommands} from './takeoff-prototype.js';
import {LANDING_CORRIDOR, landingReadiness} from './landing-session.js';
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
const finalLeg = (speed: number) => 8850 + 46 * speed;
/**
 * The first turn is as wide as the speed at the start needs, the turn onto final as the return speed needs: with
 * the wide one at both ends a fast craft that asked 3 km from the runway went 21 km away first.
 */
const SLOWING = 0.4,
  SHORTEST_ROUTE = 6000,
  /** Metres by which a straight run ahead before the first turn is tried longer. */
  LEAD = 500;
/** Deceleration (m/s²) with the engines idle halfway between two speeds: what the body alone brakes, at least SLOWING. */
function slowing(f: Flight, fast: number, slow: number): number {
  const speed = (fast + slow) / 2,
    air = atmosphere(bodyAltitude(f.pos, f.universalTime)),
    area = f.bodyAerodynamics.dragArea(FORWARD, speed / air.soundSpeed);
  return Math.max(SLOWING, (air.density * speed ** 2 * area) / 2 / f.stats.mass);
}
const FORWARD = new T.Vector3(0, 0, 1);
// The driver's cruise pilot is installed by the constructor and never removed.
function cruisePilot(driver: TakeoffPrototype): CruisePilot {
  if (!driver.cruise) throw TypeError('The return guidance has no cruise pilot');
  return driver.cruise;
}
/**
 * The fastest return the approach can still slow down from: 1.3 × the slowest cruise speed at the 350 m
 * return altitude (the wing at 12°), and never under the cruise pilot's 40 m/s. A return requested faster
 * (the cruise speed or the current speed) flies at this, so the final approach starts near its plan speed.
 */
export function approachSpeedLimit(f: Flight): number {
  return Math.max(40, Math.round(1.3 * minimumCruiseSpeed(f, 350)));
}
// Initial local return envelope; no terrain/obstacle avoidance.
export function returnReadiness(f: Flight, requested = 90, end = '09'): string | null {
  const speed = Math.min(requested, approachSpeedLimit(f));
  if (!['09', '27'].includes(end)) return '着陸方向を選択してください';
  const problem = cruiseReadiness(f);
  if (problem) return problem;
  const h = bodyAltitude(f.pos, f.universalTime),
    r = runwayApproach(f.pos, f.universalTime);
  if (h > 1500)
    return `高すぎます（${Math.round(h)} m）。1500 m 以下まで下りてから押してください。高度の欄を 1200 にして「開始」を押すと、自動で下ります`;
  if (!r || r.distance > 40000) return '滑走路から遠すぎます。40 km 以内まで近づいてから押してください';
  return cruiseTargetReadiness(f, {speed, altitude: 350, heading: end === '27' ? 270 : 90, mode: 'altitude'});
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
    const speed = Math.min(requested, approachSpeedLimit(f));
    const problem = returnReadiness(f, speed, end);
    if (problem) throw Error(problem);
    this.end = end;
    this.speed = speed;
    this.finalLeg = finalLeg(speed);
    this.heading = end === '27' ? 270 : 90;
    this.owner = f;
    // Given back, the craft holds its attitude: a direction followed before does not come back.
    this.previous = {sas: f.sas, sasMode: 'hold', trim: f.trim};
    this.phase = 'return';
    this.running = true;
    this.orientation = launchSiteOrientation('runway');
    this.inverse = this.orientation.clone().invert();
    const center = centerOfMass(f);
    const local = inertialToFixed(center, f.universalTime).applyQuaternion(this.inverse);
    const v = surfaceRelativeVelocity(center, f.vel, f.universalTime)
      .applyQuaternion(surfaceOrientation(f.universalTime).invert())
      .applyQuaternion(this.inverse);
    const turn = (v: number) => Math.max(2500, v ** 2 / (9.81 * Math.tan((15 * Math.PI) / 180)));
    // Room to lose the speed and the height before the final approach, and to settle on it: at least 5 m/s of
    // descent, and SLOWING with the engines idle.
    const minLength = Math.max(
      SHORTEST_ROUTE,
      (Math.max(0, bodyAltitude(center, f.universalTime) - 350) / 5 + 30) * speed,
      (v.lengthSq() - speed ** 2) / (2 * slowing(f, v.length(), speed))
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
    const brakes = 0.7 * slowing(f, v.length(), speed),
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
    this.route = best;
    this.progress = 0;
    this.maxRouteError = 0;
    this.elapsed = 0;
    this.driver = new TakeoffPrototype(f, {
      speed,
      altitude: 350,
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
          compassHeading(new T.Vector3(0, 0, 1).applyQuaternion(f.q), center, f.universalTime) ?? undefined
      })
    );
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
    this.recoveryReason = reason;
    const cruise = cruisePilot(this.driver);
    cruise.target.altitude = 600;
    cruise.target.heading = unknownHeading(
      compassHeading(new T.Vector3(0, 0, 1).applyQuaternion(f.q), center, f.universalTime)
    );
  }
  /** Seconds of flight left to the runway; null while it climbs away from a failed approach. */
  timeLeft(): number | null {
    if (this.phase.startsWith('recovery')) return null;
    return (this.route.length - this.progress + this.finalLeg) / this.speed;
  }
  /** On the way round to the start of the final approach: for now it may lead away from the runway. */
  get outbound(): boolean {
    return this.phase === 'return' && this.route.length - this.progress > 1200;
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
    if (this.phase === 'recovery' || this.phase === 'recovery-hold') {
      const commands = this.drive(f, dt),
        cruise = cruisePilot(this.driver);
      this.telemetry = cruise.telemetry;
      if (this.running) this.phase = cruise.status === '保持' ? 'recovery-hold' : 'recovery';
      return commands;
    }
    this.elapsed += dt;
    const center = centerOfMass(f);
    const local = inertialToFixed(center, f.universalTime).applyQuaternion(this.inverse),
      r = runwayApproach(center, f.universalTime, this.end, f.vel);
    let nearest = this.progress,
      error = Infinity;
    for (
      let d = Math.max(0, this.progress - 100);
      d <= Math.min(this.route.length, this.progress + 1000);
      d += 25
    ) {
      const p = routePoint(this.route, d),
        e = Math.hypot(p.x - local.x, p.y - local.z);
      if (e < error) {
        error = e;
        nearest = d;
      }
    }
    this.progress = Math.max(this.progress, nearest);
    const nearEnd = this.progress > this.route.length - 1200;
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
    // Off the way, or far longer under way than it takes: it climbs, holds and plans the way anew.
    if (
      (nearEnd ? Math.abs(r.crossTrack) : error) > 2000 ||
      this.elapsed > 300 + (1.5 * this.route.length) / this.speed
    ) {
      this.recover('帰投経路から外れました');
      return this.drive(f, dt);
    }
    const aim = routePoint(this.route, Math.min(this.route.length, this.progress + 800));
    const target = fixedToInertial(
      new T.Vector3(aim.x, PRIMARY.radius, aim.y)
        .normalize()
        .multiplyScalar(PRIMARY.radius + 350)
        .applyQuaternion(this.orientation),
      f.universalTime
    );
    const cruise = cruisePilot(this.driver);
    cruise.target.heading = nearEnd
      ? this.heading - (Math.atan2(r.crossTrack, 1500) * 180) / Math.PI
      : unknownHeading(compassHeading(target.sub(center), center, f.universalTime));
    // Capture only where the craft will still be inside the corridor when the plan arrives.
    const crossRate = this.lastCross === undefined ? 0 : (r.crossTrack - this.lastCross) / dt;
    this.lastCross = r.crossTrack;
    const settled = Math.abs(r.crossTrack + crossRate * CAPTURE_LATENCY) <= LANDING_CORRIDOR;
    this.phase = nearEnd && settled && !landingReadiness(f, this.end) ? 'capture' : 'return';
    // Reaching the end without an accepted landing handoff must not turn back
    // towards a waypoint behind the aircraft.
    if (nearEnd && r.remaining < 5000) {
      this.recover('着陸準備の範囲を通過しました');
      return this.drive(f, dt);
    }
    const commands = this.drive(f, dt);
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
