// Runway takeoff guidance: ground roll, rotation, climb and the handoff to cruise guidance.
// Commands the existing actuators only; never changes physical pose or velocity.
// Its attitude inner loop (cruiseCommands) also flies the landing approach and the runway return.
import * as T from 'three';
import {bodyUp, bodyAltitude, bodyGravity} from './celestial.js';
import {surfaceRelativeVelocity, surfaceAngularVelocity} from './surface-frame.js';
import {atmosphere} from './planet.js';
import {compassHeading} from './navigation.js';
import {CruisePilot, cruiseReadiness, cruiseSettings, cruiseTargetReadiness} from './cruise-pilot.js';
import {seedSasTrim} from './sas-trim.js';
import {runwayApproach, RUNWAY} from './runway-navigation.js';
import type {Flight} from './core.js';
import {centerOfMass} from './center-of-mass.js';
import {spec} from './catalog.js';
import {isElectric} from './electric-motor.js';
import {flapSetting, partRotation} from './aero.js';
import {wingSections} from './wing-section.js';
import {takeoffStabilizer} from './landing-trim.js';
import {autopilotTrim, hasStabilizerTrim, protectTail, trimmedBy} from './stabilizer-trim.js';
const rad = Math.PI / 180,
  clamp = T.MathUtils.clamp;
/** The take-off flap setting of a craft with slotted flaps: the first stage, as airliners take off. */
export const TAKEOFF_FLAP_STAGE = 1;
/**
 * The lift coefficient the flaps add to the craft's level wing area as they stand (0 with them up): the
 * section camber over the panels it acts on, weighted by their area.
 */
/** The speed (m/s) at which the take-off lifts the nose: the wing carries the weight at 12° then, flaps as they stand. */
export function rotationSpeed(f: Flight): number {
  const center = centerOfMass(f),
    weight = 2 * f.stats.mass * bodyGravity(center, f.universalTime).length(),
    density = atmosphere(bodyAltitude(center, f.universalTime)).density;
  return 0.95 * Math.sqrt(weight / (density * liftingArea(f) * (4.5 * 12 * rad + flapLift(f))));
}
function flapLift(f: Flight): number {
  const sections = wingSections(f.parts, p => flapSetting(p, f.flapPosition));
  let area = 0,
    lift = 0;
  for (const p of f.parts) {
    const wing = spec(p).wing;
    if (!wing) continue;
    area += wing;
    lift += wing * Math.abs(sections.get(p.id)?.camber ?? 0);
  }
  return area ? lift / area : 0;
}
export interface AutopilotCommands {
  pitch?: number;
  roll?: number;
  yaw?: number;
}
export interface TakeoffOptions {
  speed: number;
  altitude?: number;
  rotation?: number;
  integral?: boolean;
  handoff?: string;
  abortGuard?: boolean;
}
/** The climb target; heading is null where the compass is undefined (at a pole or pointing straight up). */
export interface TakeoffTarget {
  speed: number;
  altitude: number;
  heading: number | null;
  mode?: string;
  vertical?: number;
}
/** What the attitude inner loop reads from its guidance: the commanded pitch (degrees) of the latest sample. */
export interface PitchGuidance {
  running?: boolean;
  telemetry: {pitch: number} | undefined;
}
export interface TakeoffTelemetry {
  height: number;
  speed: number;
  vertical: number;
  pitch: number;
  reason?: string;
  pitchRate?: number;
  alpha?: number;
  targetPitch?: number;
  minimum?: number;
  pitchCommand?: number;
  contacts?: number;
  beforeThrottle?: number;
  afterThrottle?: number;
  handoffMode?: string;
}
export interface TakeoffAbort {
  height: number;
  speed: number;
  pitch: number;
  remaining: number;
  stoppingDistance: number;
  time: number;
}
// G is the guidance held in `cruise`. update() creates and drives a CruisePilot, so it is only
// callable with the default G; the landing approach installs a pitch-only guidance and calls
// cruiseCommands alone.
export class TakeoffPrototype<G extends PitchGuidance = CruisePilot> {
  declare abortGuard: boolean;
  declare handoffMode: string;
  declare integral: boolean;
  declare pitchBias: number;
  /** The pitch servo's last command before the tail's protection limited it: what the guidance asks for. */
  declare pitchDemand: number | undefined;
  declare rotation: number;
  declare owner: string;
  declare target: TakeoffTarget;
  declare phase: string;
  declare elapsed: number;
  declare commands: AutopilotCommands;
  declare cruise: G | null;
  /** Throttle the climb last commanded; the capture starts from it when it exceeds half. */
  declare climbThrottle: number;
  declare abort: TakeoffAbort | undefined;
  /** Why the take-off stopped by itself, shown with 離陸中止. */
  declare reason: string | undefined;
  declare telemetry: TakeoffTelemetry | undefined;
  declare guidanceSample: PitchGuidance['telemetry'] | null;
  declare attitudeTarget: T.Quaternion | undefined;
  declare lateralBias: T.Vector3 | undefined;
  /** The trimmable stabilizer's take-off setting (landing-trim.ts takeoffStabilizer), set before the roll. */
  declare takeoffTrim: number | undefined;
  constructor(
    f: Flight,
    {
      speed,
      altitude = 600,
      rotation = 8,
      integral = false,
      handoff = 'direct',
      abortGuard = false
    }: TakeoffOptions
  ) {
    this.abortGuard = abortGuard;
    this.handoffMode = handoff;
    this.integral = integral;
    this.pitchBias = 0;
    this.rotation = rotation;
    this.owner = f.vesselId;
    this.target = {
      speed,
      altitude,
      heading: compassHeading(new T.Vector3(0, 0, 1).applyQuaternion(f.q), f.pos, f.universalTime)
    };
    this.phase = 'roll';
    this.elapsed = 0;
    this.commands = {};
    this.cruise = null;
    this.climbThrottle = 0;
  }
  update(this: TakeoffPrototype, f: Flight, dt: number): AutopilotCommands {
    if (f.vesselId !== this.owner || f.crashed || !Number.isFinite(dt) || dt < 0) {
      this.phase = 'stopped';
      return {};
    }
    if (dt === 0 || this.phase === 'stopped') return {};
    if (this.cruise) {
      if (['ramp', 'servo', 'seed', 'attitude'].includes(this.handoffMode))
        this.cruise.target.speed += clamp(this.target.speed - this.cruise.target.speed, -0.5 * dt, 0.5 * dt);
      this.cruise.update(f, dt);
      return this.cruiseCommands(f, dt);
    }
    // Fast attitude feedback must observe each physics step; holding saturated
    // control for 100 ms caused a limit cycle on the light aircraft.
    const center = centerOfMass(f),
      up = bodyUp(center, f.universalTime),
      v = surfaceRelativeVelocity(center, f.vel, f.universalTime);
    const height = bodyAltitude(center, f.universalTime),
      speed = v.length(),
      vertical = v.dot(up),
      density = atmosphere(height).density;
    // Before the roll the take-off flaps and the stabilizer's take-off setting are set (at once while the
    // craft stands, as during the taxi); the flaps come up in the climb once it flies fast enough clean.
    const flapped = f.parts.some(p => spec(p).fowler);
    if (this.phase === 'roll' && f.telemetry.contacts) {
      if (flapped) {
        f.flapStage = TAKEOFF_FLAP_STAGE;
        if (speed < 5) f.flapPosition = TAKEOFF_FLAP_STAGE;
      }
      this.takeoffTrim ??= takeoffStabilizer(f, {
        density,
        gravity: bodyGravity(center, f.universalTime).length(),
        flapStage: f.flapStage,
        alpha: this.rotation
      });
      f.stabilizerTarget = this.takeoffTrim;
      if (speed < 5) f.stabilizer = this.takeoffTrim;
    }
    // The speed the wing lifts the weight at 12°: with the flaps as they stand (the rotation), and clean.
    // A trimmed tail (the stabilizer and its elevators) holds the pitch and lifts nothing to speak of: its
    // area left in, the Colossus' full-size tail put the rotation 10 % too slow and it struck its tail.
    const weight = 2 * f.stats.mass * bodyGravity(center, f.universalTime).length(),
      area = liftingArea(f),
      clean = Math.sqrt(weight / (density * area * 4.5 * 12 * rad)),
      minimum = Math.sqrt(weight / (density * area * (4.5 * 12 * rad + flapLift(f))));
    const pitch = Math.asin(clamp(new T.Vector3(0, 0, 1).applyQuaternion(f.q).dot(up), -1, 1)) / rad;
    const omega = f.omega.clone().sub(surfaceAngularVelocity()).applyQuaternion(f.q.clone().invert()),
      pitchRate = -omega.x / rad;
    if (this.abortGuard && ['roll', 'rotate'].includes(this.phase) && f.telemetry.contacts) {
      const runway = runwayApproach(center, f.universalTime, '09', f.vel);
      if (!runway) throw TypeError('No runway approach away from the home planet');
      const remaining = RUNWAY.length + runway.remaining;
      // Experimental margin: 6 m/s² is below the measured neutral ground braking
      // deceleration. Rotation unloads wheels, so validate the full abort separately.
      const stoppingDistance = (speed * speed) / 12 + speed * 0.5 + 50;
      if (remaining <= stoppingDistance) {
        this.phase = 'abort';
        this.abort = {height, speed, pitch, remaining, stoppingDistance, time: f.time};
      }
    }
    if (this.phase === 'abort') {
      f.throttle = 0;
      f.brake = true;
      f.trim = 0;
      this.telemetry = {height, speed, vertical, pitch, reason: 'runway stopping margin'};
      if (speed < 0.5 && f.telemetry.contacts) {
        this.phase = 'stopped';
        return {};
      }
      return this.pitchServo(f, 0, dt);
    }
    // Back on the ground after the rotation (sinking after an engine failure): abandon the take-off.
    if (['climb', 'capture'].includes(this.phase) && f.telemetry.contacts) {
      this.phase = 'stopped';
      this.reason = '上昇中に接地';
      return {};
    }
    if (this.phase === 'roll' && speed > minimum * 0.95) this.phase = 'rotate';
    if (this.phase === 'rotate' && height > 30 && !f.telemetry.contacts) this.phase = 'climb';
    if (this.phase === 'climb' && height > this.target.altitude - 100) this.phase = 'capture';
    // The flaps come up at 1.15 times the clean speed; until then the climb holds the nose lower, so the
    // craft gathers speed instead of zooming slow on the flaps' lift.
    const retract = clean * 1.15;
    if (['climb', 'capture'].includes(this.phase) && f.flapStage > 0 && speed > retract) f.flapStage = 0;
    let targetPitch = this.phase === 'roll' ? 0 : this.phase === 'rotate' ? this.rotation : 12;
    if (this.phase === 'climb' && f.flapStage > 0) targetPitch = clamp(12 - (retract - speed) * 0.5, 5, 12);
    if (this.phase === 'capture') {
      const lift =
        (f.stats.mass * bodyGravity(center, f.universalTime).length()) /
        (0.5 * density * speed * speed * area * 4.5) /
        rad;
      targetPitch = clamp(
        lift + (clamp((this.target.altitude - height) * 0.05, -3, 5) - vertical) * 0.4,
        -5,
        12
      );
      // Hand over near the target altitude, not at a fixed height: a capture levels off just below a
      // 300 m target and would never cross 300 m.
      const handoffHeight = Math.min(300, this.target.altitude - 30);
      if (
        height > handoffHeight &&
        Math.abs(vertical) < 5 &&
        Math.abs(pitch) < 15 &&
        !cruiseReadiness(f, handoffHeight) &&
        !cruiseTargetReadiness(f, this.target)
      ) {
        const beforeThrottle = f.throttle;
        // A target without a compass heading is refused by cruiseSettings, as CruisePilot would refuse it.
        this.cruise = new CruisePilot(
          f,
          cruiseSettings({
            ...this.target,
            heading: this.target.heading ?? undefined,
            speed: ['ramp', 'servo', 'seed', 'attitude'].includes(this.handoffMode)
              ? speed
              : this.target.speed
          })
        );
        if (this.handoffMode !== 'direct')
          this.cruise.powerBias = clamp(beforeThrottle - (this.cruise.target.speed - speed) * 0.025, 0, 1);
        this.phase = 'cruise';
        this.cruise.update(f, dt);
        if (this.handoffMode === 'seed') seedSasTrim(f, f.telemetry.commands);
        this.telemetry = {
          height,
          speed,
          vertical,
          pitch,
          targetPitch,
          minimum,
          beforeThrottle,
          afterThrottle: f.throttle,
          handoffMode: this.handoffMode
        };
        return this.cruiseCommands(f, dt);
      }
    }
    // What electricity pulls has little to spare, and less as the charge goes: it climbs as its speed allows.
    if (['climb', 'capture'].includes(this.phase) && f.parts.some(isElectric))
      targetPitch = Math.min(targetPitch, clamp(12 - (clean * 1.35 - speed) * 1.5, 0, 12));
    f.sas = false;
    f.trim = 0;
    f.brake = false;
    // Full power until the craft flies; in the climb the throttle holds the target speed (never below
    // a margin over the minimum), so a clean aircraft does not arrive far above it.
    const climbSpeed = Math.max(this.target.speed, clean * 1.2);
    // Levelling off starts from half throttle, or from the climb's own throttle where the climb needed
    // more: a craft with little thrust to spare would sink back on half.
    if (this.phase === 'climb') this.climbThrottle = clamp(1 + (climbSpeed - speed) * 0.05, 0.1, 1);
    f.throttle =
      this.phase === 'capture'
        ? clamp(Math.max(0.5, this.climbThrottle) + (this.target.speed - speed) * 0.03, 0.1, 1)
        : this.phase === 'climb'
          ? this.climbThrottle
          : 1;
    const error = pitch - targetPitch,
      raw = error * 0.2 + pitchRate * 0.12 + this.pitchBias;
    if (this.integral && (Math.abs(raw) < 1 || error * raw < 0))
      this.pitchBias = clamp(this.pitchBias + error * 0.08 * dt, -0.6, 0.6);
    this.commands = {pitch: clamp(error * 0.2 + pitchRate * 0.12 + this.pitchBias, -1, 1)};
    // Its climb lasts minutes: nothing keeps the wings level by itself for so long.
    if (!f.telemetry.contacts && f.parts.some(isElectric)) {
      const bank = Math.asin(clamp(new T.Vector3(1, 0, 0).applyQuaternion(f.q).dot(up), -1, 1));
      this.commands.roll = clamp(-4 * bank - 1.5 * omega.z, -1, 1);
      this.commands.yaw = clamp(-1.5 * omega.y, -1, 1);
    }
    if ((this.phase === 'roll' || this.phase === 'rotate') && f.telemetry.contacts) {
      const runway = runwayApproach(center, f.universalTime, '09', f.vel);
      if (runway) {
        // Positive cross-track is left of runway 09. Lead lateral drift and damp body yaw.
        this.commands.yaw = clamp(
          0.03 * runway.crossTrack + 0.12 * (runway.track?.x ?? 0) - 1.5 * omega.y,
          -1,
          1
        );
      }
    }
    this.telemetry = {
      height,
      speed,
      vertical,
      pitch,
      pitchRate,
      alpha: pitch - Math.asin(clamp(vertical / Math.max(speed, 0.001), -1, 1)) / rad,
      targetPitch,
      minimum,
      pitchCommand: this.commands.pitch,
      contacts: f.telemetry.contacts
    };
    autopilotTrim(f, this.commands.pitch ?? 0, dt);
    return this.commands;
  }
  cruiseCommands(f: Flight, dt: number): AutopilotCommands {
    const cruise = this.cruise;
    if (!cruise) throw TypeError('No guidance to follow');
    if (cruise.running === false) {
      this.phase = 'stopped';
      return {};
    }
    if (!['servo', 'attitude'].includes(this.handoffMode)) return {};
    // Flight refreshes holdQ while SAS is off. Retain the guidance target across
    // the faster inner-loop steps rather than accidentally chasing current pose.
    if (this.guidanceSample !== cruise.telemetry) {
      this.guidanceSample = cruise.telemetry;
      this.attitudeTarget = f.holdQ.clone();
    }
    if (!cruise.telemetry) throw TypeError('Guidance has not produced a sample');
    const commands: AutopilotCommands = this.pitchServo(f, cruise.telemetry.pitch, dt);
    if (this.handoffMode === 'attitude') {
      if (!this.attitudeTarget) throw TypeError('No attitude target retained');
      const error = this.attitudeTarget.clone().multiply(f.q.clone().invert());
      if (error.w < 0) {
        error.x *= -1;
        error.y *= -1;
        error.z *= -1;
      }
      const inverse = f.q.clone().invert(),
        local = new T.Vector3(error.x, error.y, error.z).applyQuaternion(inverse);
      const rate = f.omega.clone().sub(surfaceAngularVelocity()).applyQuaternion(inverse);
      const lateralBias = (this.lateralBias ??= new T.Vector3()),
        // (Long wings roll slowly: what adds up over that time would swing them past the level, to and fro.)
        adds = f.parts.some(isElectric) ? 0.08 : 0.8;
      for (const [name, axis] of [
        ['yaw', 'y'],
        ['roll', 'z']
      ] as const) {
        const base = local[axis] * 4 - rate[axis] * 1.5,
          raw = base + lateralBias[axis];
        if (Math.abs(raw) < 1 || Math.sign(local[axis]) !== Math.sign(raw))
          lateralBias[axis] = clamp(lateralBias[axis] + local[axis] * adds * dt, -0.8, 0.8);
        commands[name] = clamp(base + lateralBias[axis], -1, 1);
      }
    }
    return commands;
  }
  // Elevator servo toward a commanded pitch (degrees). No heading or bank control.
  pitchServo(f: Flight, targetPitch: number, dt: number): {pitch: number} {
    const center = centerOfMass(f),
      up = bodyUp(center, f.universalTime);
    const pitch = Math.asin(clamp(new T.Vector3(0, 0, 1).applyQuaternion(f.q).dot(up), -1, 1)) / rad;
    const rate = -f.omega.clone().sub(surfaceAngularVelocity()).applyQuaternion(f.q.clone().invert()).x / rad,
      error = pitch - targetPitch;
    const raw = error * 0.2 + rate * 0.12 + this.pitchBias;
    if (this.integral && (Math.abs(raw) < 1 || error * raw < 0))
      this.pitchBias = clamp(this.pitchBias + error * 0.08 * dt, -0.6, 0.6);
    f.sas = false;
    let command = clamp(error * 0.2 + rate * 0.12 + this.pitchBias, -1, 1);
    this.pitchDemand = command;
    // A trimmed tail keeps its elevators under their stall (stabilizer-trim.ts protectTail): on a tail that
    // lifts, pushing the nose down past it would stall the tail and pitch the nose up instead.
    if (hasStabilizerTrim(f.parts)) {
      const air = surfaceRelativeVelocity(center, f.vel, f.universalTime);
      if (air.length() > 10)
        command = protectTail(
          f.parts,
          f.stats.com,
          air.applyQuaternion(f.q.clone().invert()),
          f.stabilizer,
          {
            pitch: command
          },
          rate * rad,
          {
            aspects: f.wingAspect,
            surfaces: f.wingSurface,
            sections: wingSections(f.parts, p => flapSetting(p, f.flapPosition))
          }
        );
    }
    autopilotTrim(f, command, dt);
    return {pitch: command};
  }
}
/** The level area that lifts the weight (aero.ts aeroAnalysis), less a trimmed tail's. */
function liftingArea(f: Flight): number {
  const byId = new Map(f.parts.map(p => [p.id, p])),
    sections = wingSections(f.parts, () => 0, 0, f.wingAspect);
  let tail = 0;
  for (const p of f.parts) {
    const wing = spec(p).wing;
    if (!wing) continue;
    // A stubby or swept wing counts for what it lifts.
    const idle = trimmedBy(p, byId) ? 1 : 1 - (sections.get(p.id)?.liftShare ?? 1);
    tail += idle * wing * new T.Vector3(0, 0, 1).applyQuaternion(partRotation(p)).y ** 2;
  }
  return Math.max(f.stats.aero.weight - tail, 1e-6);
}
