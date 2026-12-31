// Landing guidance from the final approach to a stop: a 3° glide path, centreline capture, flare,
// rollout braking, and a go-around when the final is unstable. Commands the existing actuators
// only; the runway end is fixed per attempt.
import * as T from 'three';
import {bodyUp, bodyAltitude, bodyGravity} from './celestial.js';
import {surfaceRelativeVelocity, surfaceAngularVelocity} from './surface-frame.js';
import {compassFrame, compassHeading} from './navigation.js';
import {runwayApproach, RUNWAY} from './runway-navigation.js';
import {atmosphere} from './planet.js';
import {spec} from './catalog.js';
import {boxCenter, partCenter} from './aero.js';
import {TakeoffPrototype, type AutopilotCommands} from './takeoff-prototype.js';
import {extendWheelTrack, type WheelTrack} from './runway-wheel-track.js';
import {RolloutControl} from './rollout-control.js';
import {rollServo} from './roll-servo.js';
import {planLandingTrim, type LandingPlan} from './landing-trim.js';
import {landingPlanMatches, landingPlanCurrent, type LandingPlanContext} from './landing-plan-client.js';
import type {Flight} from './core.js';
import {centerOfMass} from './center-of-mass.js';
import {AIM, approachShape, type ApproachShape} from './slow-approach.js';
import {hasStabilizerTrim, stabilizerCommand} from './stabilizer-trim.js';

/** The section lift the craft's flaps add at `stage` (0 when up). */
function flapCamber(parts: Flight['parts'], stage: number): number {
  const flap = parts.find(p => spec(p).fowler);
  return (flap && spec(flap).fowler?.camber[stage - 1]) || 0;
}
const rad = Math.PI / 180,
  clamp = T.MathUtils.clamp;
export interface LandingOptions {
  end?: string;
  rolloutControl?: boolean;
  rollIntegral?: boolean;
  lateralMode?: string;
  lateralTime?: number;
  rollGain?: number;
  speedFloor?: number;
  approachAlpha?: number;
  useTrimPlan?: boolean;
  preparedPlan?: LandingPlan;
  preparedContext?: LandingPlanContext;
}
/** The pitch command (degrees) the approach hands to the attitude inner loop. */
interface ApproachGuidance {
  running: boolean;
  telemetry: {pitch: number};
}
export interface LandingTelemetry {
  h: number;
  agl: number;
  speed: number;
  vs: number;
  remaining: number;
  cross: number;
  heading: number | null;
  crossRate?: number;
  course?: number;
  targetHeading?: number;
  targetBank?: number;
  pitch?: number;
  approachSpeed?: number;
  targetVs?: number;
  desiredHeight?: number;
}
export interface LandingAbort {
  reasons: string[];
  time: number;
  agl: number;
  speed: number;
  vs: number;
  pitchShortfall: number;
  controlLossDuration: number;
  cross: number;
  remaining: number;
  heading: number | null;
}
export class LandingPrototype {
  declare end: string;
  declare heading: number;
  declare approachAlpha: number;
  declare speedFloor: number;
  declare rollGain: number;
  declare lateralTime: number;
  declare lateralMode: string;
  declare rollIntegral: boolean;
  declare owner: string;
  declare phase: string;
  declare elapsed: number;
  declare powerBias: number;
  declare verticalBias: number;
  declare rolloutControl: RolloutControl | null;
  /** The measures of its approach (slow-approach.ts). */
  declare shape: ApproachShape;
  declare inner: TakeoffPrototype<ApproachGuidance>;
  declare trimPlan: LandingPlan | null | undefined;
  /** Assigned together with trimPlan and read only while a trim plan is in use. */
  declare commandedSpeed: number;
  declare reason: string | undefined;
  declare track: WheelTrack | null | undefined;
  declare telemetry: LandingTelemetry | undefined;
  declare sinkDuration: number | undefined;
  declare abort: LandingAbort | undefined;
  /** Seconds since the flaps last moved a stage, and for which the elevators have flown near neutral. */
  declare flapTime: number | undefined;
  declare flapTrimmed: number | undefined;
  constructor(
    f: Flight,
    {
      end = '09',
      rolloutControl = true,
      rollIntegral = false,
      lateralMode = 'acceleration',
      lateralTime = 8,
      rollGain = 12,
      speedFloor = 90,
      approachAlpha = 8,
      useTrimPlan = true,
      preparedPlan,
      preparedContext
    }: LandingOptions = {}
  ) {
    if (!['09', '27'].includes(end)) throw Error('Unknown runway end');
    this.end = end;
    this.heading = end === '27' ? 270 : 90;
    this.approachAlpha = approachAlpha;
    this.speedFloor = speedFloor;
    this.rollGain = rollGain;
    this.lateralTime = lateralTime;
    this.lateralMode = lateralMode;
    this.rollIntegral = rollIntegral;
    this.owner = f.vesselId;
    this.phase = 'approach';
    this.shape = approachShape(f);
    // (Long wings roll slowly: told to be back on the line in eight seconds they swing to and fro over it.)
    if (this.shape.slope < 3) this.lateralTime = Math.max(this.lateralTime, 14);
    this.elapsed = 1;
    this.powerBias = f.throttle;
    this.verticalBias = 0;
    this.rolloutControl = rolloutControl ? new RolloutControl() : null;
    this.inner = new TakeoffPrototype<ApproachGuidance>(f, {speed: 90, integral: true, handoff: 'attitude'});
    this.inner.cruise = {running: true, telemetry: {pitch: 0}};
    if (useTrimPlan) {
      const center = centerOfMass(f);
      if (preparedPlan !== undefined) {
        if (
          !preparedContext ||
          !landingPlanMatches(preparedPlan, preparedContext) ||
          !landingPlanCurrent(f, preparedContext)
        )
          throw Error('Landing plan no longer applies');
        this.trimPlan = structuredClone(preparedPlan);
      } else
        this.trimPlan = planLandingTrim(f, {
          density: atmosphere(bodyAltitude(center, f.universalTime)).density,
          gravity: bodyGravity(center, f.universalTime).length(),
          slope: this.shape.slope
        });
      this.commandedSpeed = surfaceRelativeVelocity(center, f.vel, f.universalTime).length();
      if (!this.trimPlan) {
        this.phase = 'failed';
        this.reason = 'no longitudinal trim in search range';
      }
    }
  }
  update(f: Flight, dt: number): AutopilotCommands {
    if (f.vesselId !== this.owner || f.crashed || !Number.isFinite(dt) || dt < 0) {
      this.phase = 'failed';
      return {};
    }
    if (dt === 0 || ['stopped', 'failed'].includes(this.phase)) return {};
    const center = centerOfMass(f),
      up = bodyUp(center, f.universalTime);
    const h = bodyAltitude(center, f.universalTime),
      v = surfaceRelativeVelocity(center, f.vel, f.universalTime),
      speed = v.length(),
      vs = v.dot(up);
    const r = runwayApproach(center, f.universalTime, this.end, f.vel),
      heading = compassHeading(new T.Vector3(0, 0, 1).applyQuaternion(f.q), center, f.universalTime);
    // Landing guidance exists only around the home planet's runway.
    if (!r) throw TypeError('No runway approach away from the home planet');
    // Where the compass is undefined the heading arithmetic has always used 0 for it.
    const compass = heading ?? 0;
    const headingError = ((this.heading - compass + 540) % 360) - 180;
    const groundHeight =
      Math.max(
        ...f.parts.filter(p => spec(p).wheel).map(p => spec(p).size[1] / 2 - partCenter(p).y + f.stats.com.y)
      ) + 0.12;
    const agl = h - groundHeight;
    const wheelHalfSpan = Math.max(
      ...f.parts
        .filter(p => spec(p).wheel)
        .map(p => Math.abs(boxCenter(p).x - f.stats.com.x) + spec(p).size[0] / 2)
    );
    this.track = extendWheelTrack(this.track, f.telemetry.wheelContacts || []);
    // The approach flies the flap setting its trim was planned with, the spoilers armed to dump the lift on
    // touchdown once the throttle is at idle; a go-around stows the spoilers and raises the flaps by speed. The flaps
    // run out a stage at a time, the next once the trim has taken the last one's moment: on a trimmable
    // stabilizer, once it has held the elevators near neutral for three seconds.
    if (this.trimPlan) {
      const planned = this.trimPlan.flapStage ?? 0;
      this.flapTime = (this.flapTime ?? 0) + dt;
      this.flapTrimmed =
        !hasStabilizerTrim(f.parts) || Math.abs(f.telemetry.commands?.pitch ?? 0) < 0.1
          ? (this.flapTrimmed ?? 0) + dt
          : 0;
      const trimmed = this.flapTrimmed > 3;
      if (this.phase === 'go-around') {
        // Climbing away the flaps come up a stage at a time as the speed builds past the approach's, as
        // they do after a take-off: out at climb speed they lift more than the tail can trim against.
        if (f.flapStage > 0 && speed > this.trimPlan.speed * 1.3 && this.flapTime > 4) {
          f.flapStage--;
          this.flapTime = 0;
        }
      } else if (f.flapStage > planned) f.flapStage = planned;
      else if (f.flapStage < planned && this.flapTime > 4 && (trimmed || this.phase === 'rollout')) {
        f.flapStage++;
        this.flapTime = 0;
        this.flapTrimmed = 0;
      }
    }
    if (f.telemetry.contacts && agl < 5 && this.phase !== 'go-around') this.phase = 'rollout';
    f.spoilerMode = this.phase === 'go-around' ? 'retracted' : 'armed';
    if (this.phase === 'rollout') {
      f.throttle = 0;
      f.brake = true;
      f.sas = false;
      f.trim = 0;
      if (speed < 0.5 && f.landed) {
        const inside =
          this.track &&
          this.track.minAlong >= 0 &&
          this.track.maxAlong <= RUNWAY.length &&
          this.track.maxCross <= RUNWAY.width / 2;
        this.phase = inside ? 'stopped' : 'failed';
        if (!inside) this.reason = 'off-runway touchdown';
        // At rest the flaps come up and the spoilers stow, so the next take-off starts clean.
        f.flapStage = 0;
        f.spoilerMode = 'retracted';
        f.stabilizerTarget = 0;
      }
      this.telemetry = {h, agl, speed, vs, remaining: r.remaining, cross: r.crossTrack, heading};
      const angular = f.omega.clone().sub(surfaceAngularVelocity()).applyQuaternion(f.q.clone().invert());
      const control = this.rolloutControl?.step(
        {
          speed,
          pitchRate: -angular.x / rad,
          remaining: RUNWAY.length + r.remaining,
          allWheels: f.telemetry.contacts >= f.parts.filter(p => spec(p).wheel).length
        },
        dt
      );
      if (control && this.phase === 'rollout') f.brake = control.brake;
      const yawRate = angular.y;
      // On the runway the stabilizer runs back towards neutral, and the elevators take its load meanwhile:
      // trimmed nose up for the flare it would hold the nose wheels off and the brakes would wait for them.
      f.stabilizerTarget = 0;
      return {
        pitch: T.MathUtils.clamp(
          (control?.pitch ?? 0) - stabilizerCommand(f.parts, f.stats.com, f.stabilizer),
          -1,
          1
        ),
        roll: 0,
        yaw: clamp(-headingError * 0.05 + r.crossTrack * 0.03 - yawRate * 1.5, -1, 1)
      };
    }
    const actualPitch = Math.asin(clamp(new T.Vector3(0, 0, 1).applyQuaternion(f.q).dot(up), -1, 1)) / rad;
    const guidance = this.inner.cruise;
    if (!guidance) throw TypeError('The approach guidance was removed');
    const pitchShortfall = (guidance.telemetry.pitch ?? actualPitch) - actualPitch;
    // Out of pitch authority: the servo asks for the full nose-up command (which a trimmed tail's protection
    // may then hold short of the stop) and the nose still lags.
    const lostVerticalControl =
      vs < -8 && (this.inner.pitchDemand ?? f.telemetry.commands?.pitch ?? 0) < -0.95 && pitchShortfall > 3;
    this.sinkDuration = lostVerticalControl ? (this.sinkDuration ?? 0) + dt : 0;
    if (this.phase === 'approach') {
      const reasons: string[] = [];
      // Loss of vertical control can occur before reaching the final corridor.
      if (this.sinkDuration > 2 || (agl < 100 && r.remaining < 2000 && vs < -8)) reasons.push('sink-rate');
      const {slow} = this.shape;
      if (agl < (slow ? 25 : 100) && r.remaining < (slow ? 25 * speed : 2000)) {
        if (Math.abs(r.crossTrack) > (slow ? 15 : 40)) reasons.push('cross-track');
        if (Math.abs(headingError) > 15) reasons.push('heading');
        if (agl < 30 && Math.abs(r.crossTrack) + wheelHalfSpan > RUNWAY.width / 2)
          reasons.push('wheel-clearance');
        if (r.remaining < -(RUNWAY.length - (speed * speed) / 12 - 150)) reasons.push('stopping-distance');
      }
      if (reasons.length) {
        this.phase = 'go-around';
        this.reason = 'unstable final';
        this.abort = {
          reasons,
          time: f.time,
          agl,
          speed,
          vs,
          pitchShortfall,
          controlLossDuration: this.sinkDuration,
          cross: r.crossTrack,
          remaining: r.remaining,
          heading
        };
      }
    }
    this.elapsed += dt;
    if (this.elapsed >= 0.1) {
      const elapsed = this.elapsed;
      this.elapsed = 0;
      const density = atmosphere(h).density,
        g = bodyGravity(center, f.universalTime).length(),
        area = f.stats.aero.weight;
      // The lift-only/fixed-floor branch remains for reproducing earlier trials.
      // The trim plan is prepared before control starts, not inside the fast loop.
      const selectedSpeed =
        this.trimPlan?.speed ??
        Math.max(
          this.speedFloor,
          Math.sqrt((2 * f.stats.mass * g) / (density * area * 4.5 * this.approachAlpha * rad))
        );
      if (this.trimPlan)
        this.commandedSpeed += clamp(selectedSpeed - this.commandedSpeed, -0.5 * elapsed, 0.5 * elapsed);
      const approachSpeed = this.trimPlan ? this.commandedSpeed : selectedSpeed;
      // The glide path meets the ground 180 m behind the threshold. A craft that comes in fast floats further
      // than the stop leaves room for: it aims shorter, and touches down on the first metres of the runway.
      const aim = AIM - 22 * clamp((this.trimPlan?.speed ?? 0) - 97, 0, 24),
        {slow, slope} = this.shape,
        desiredHeight = groundHeight + Math.max(0, (r.remaining + aim) * Math.tan(slope * rad));
      // The flare starts two seconds of approach sink above the ground, so a faster approach starts higher.
      const along = speed * Math.tan(slope * rad),
        flareHeight = slow ? Math.max(1.5, 2 * along) : Math.max(8, 2 * along),
        sink = slow
          ? // Its own path sinks less than the flare of a heavy craft: level until the path is met, and down no faster
            // than its speed bears.
            agl < flareHeight
            ? -Math.max(0.35, (along * agl) / flareHeight)
            : clamp((desiredHeight - h) * 0.08 - along, -1.8 * along, 0)
          : agl < flareHeight
            ? -clamp((agl * 2.4) / flareHeight, 1, 3)
            : clamp(-along + (desiredHeight - h) * 0.08, -6, 3);
      const least = this.trimPlan?.speed ?? 0,
        targetVs =
          this.phase !== 'go-around' ? sink : slow ? clamp(0.5 * (speed - 0.95 * least), -0.5, 3) : 5,
        error = targetVs - vs;
      // (A slow craft has only seconds from the last turn to its glide path, and little speed to lose on it.)
      this.verticalBias = clamp(this.verticalBias + error * (slow ? 0.1 : 0.04) * elapsed, -6, 6);
      // The wing's angle of attack for the weight: 4.5 per radian of a clean wing. With flaps out the
      // wing lifts the camber's share more at every angle; that share is read from the trim plan.
      // While the flaps are still running out, the share is that of their camber as they stand.
      const lift = (f.stats.mass * g) / (0.5 * density * speed * speed * area * 4.5),
        camberShare =
          this.trimPlan?.flapStage && this.trimPlan.speed > 0
            ? (((f.stats.mass * g) / (0.5 * density * this.trimPlan.speed ** 2 * area * 4.5) -
                this.trimPlan.alpha * rad) *
                flapCamber(f.parts, f.flapStage)) /
              flapCamber(f.parts, this.trimPlan.flapStage)
            : 0;
      // (What the wing of a slow craft needs less or more than reckoned it has flown with until now.)
      if (slow && !this.telemetry)
        this.verticalBias = clamp(
          actualPitch - (lift + Math.asin(clamp(vs / Math.max(speed, 1), -0.5, 0.5))) / rad,
          -6,
          6
        );
      const pitch = clamp(
        (lift - camberShare) / rad +
          Math.asin(clamp(targetVs / Math.max(speed, 1), -0.5, 0.5)) / rad +
          this.verticalBias +
          error * (slow ? 0.8 : 0.4),
        -8,
        // (A slow craft has no speed to spare for pulling up.)
        slow && agl > flareHeight ? clamp(12 - (0.95 * least - speed) * 1.5, 0, 12) : 15
      );
      const targetHeading =
        this.heading -
        clamp(Math.atan2(r.crossTrack + (r.track?.x ?? 0) * 8, Math.max(500, speed * 8)) / rad, -30, 30);
      const turn = ((targetHeading - compass + 540) % 360) - 180;
      const crossRate = r.track?.x ?? 0,
        alongRate = -(r.track?.y ?? -speed);
      const course = this.heading + Math.atan2(crossRate, Math.max(alongRate, 1)) / rad;
      // Experimental damped cross-track acceleration; yaw follows velocity to
      // avoid demanding a skid while the bank supplies the lateral acceleration.
      const acceleration =
        -r.crossTrack / (this.lateralTime * this.lateralTime) - (2 * crossRate) / this.lateralTime;
      // Long wings near the ground stay level.
      const steepest = slow ? clamp(agl, 2, 15) : 20;
      const bank =
        this.lateralMode === 'acceleration'
          ? clamp(Math.atan2(acceleration, g), -steepest * rad, steepest * rad)
          : clamp(turn * 0.7, -20, 20) * rad;
      const yawError = this.lateralMode === 'acceleration' ? ((course - compass + 540) % 360) - 180 : turn;
      const frame = compassFrame(center, f.universalTime),
        yaw = (compass + clamp(yawError, -5, 5)) * rad;
      if (!frame) throw TypeError('No compass frame at a pole');
      const forward = frame.north
          .clone()
          .multiplyScalar(Math.cos(yaw))
          .addScaledVector(frame.east, Math.sin(yaw)),
        right = up.clone().cross(forward).normalize();
      forward.multiplyScalar(Math.cos(pitch * rad)).addScaledVector(up, Math.sin(pitch * rad));
      f.holdQ = new T.Quaternion()
        .setFromRotationMatrix(
          new T.Matrix4().makeBasis(right, forward.clone().cross(right).normalize(), forward)
        )
        .multiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 0, 1), bank));
      guidance.telemetry = {pitch};
      const speedShort = (approachSpeed - speed) * (slow ? 2.5 : 1);
      this.powerBias = clamp(this.powerBias + speedShort * 0.005 * elapsed, 0, 1);
      f.throttle =
        this.phase === 'go-around'
          ? slow
            ? clamp(1 - (speed - 1.3 * least) * 0.1, 0, 1)
            : 1
          : clamp(this.powerBias + speedShort * 0.025, 0, 1);
      f.brake = false;
      f.trim = 0;
      this.telemetry = {
        h,
        agl,
        speed,
        vs,
        remaining: r.remaining,
        cross: r.crossTrack,
        crossRate,
        heading,
        course,
        targetHeading,
        targetBank: bank / rad,
        pitch,
        approachSpeed,
        targetVs,
        desiredHeight
      };
    }
    // Retained roll trim caused overshoot during reversing final-approach demands.
    // Keep the comparison available; pitch/yaw trim and the product servo are unchanged.
    if (!this.rollIntegral && this.inner.lateralBias) this.inner.lateralBias.z = 0;
    const commands = this.inner.cruiseCommands(f, dt);
    if (this.rollGain !== 4) {
      if (!this.inner.attitudeTarget) throw TypeError('No attitude target retained');
      commands.roll = rollServo(f, this.inner.attitudeTarget, this.rollGain);
    }
    return commands;
  }
}
