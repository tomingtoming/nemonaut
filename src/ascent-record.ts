// What an automatic ascent has spent and where it went (MechJeb's Ascent Stats and the track of its path
// editor): the Δv of the engines and its three losses, and the points of the climb over the ground. Reads the
// flight after each physics step; steers nothing. The books balance: what the engines gave is the gain of
// orbital speed plus the losses (tests/ascent-settings.test.mjs).
import * as T from 'three';
import {bodyAltitude, bodyGravity, bodyUp} from './celestial.js';
import {centerOfMass} from './center-of-mass.js';
import type {Flight} from './core.js';
import {PLANET, atmosphere} from './planet.js';
import {PRIMARY_ROTATION_RATE, surfaceRelativeVelocity} from './surface-frame.js';
export interface TrackPoint {
  downrange: number;
  altitude: number;
}
/** Seconds between two points of the track, and the most of them. */
const TRACK_STEP = 1,
  TRACK_MOST = 900;
export class AscentRecord {
  /** m/s: given by the engines, and of that spent against the weight, the air, and beside the flight path. */
  expended = 0;
  gravity = 0;
  drag = 0;
  steering = 0;
  readonly track: TrackPoint[] = [];
  private readonly from: T.Vector3;
  private readonly at: number;
  private sampled = -Infinity;
  constructor(f: Flight) {
    this.from = bodyUp(centerOfMass(f), f.universalTime);
    this.at = f.universalTime;
  }
  /** `dt`: of the physics step whose forces the flight's telemetry holds. */
  step(f: Flight, dt: number): void {
    const {engineForce, force} = f.telemetry,
      com = centerOfMass(f);
    if (engineForce && force && f.vel.lengthSq() > 1 && !f.landed) {
      const along = f.vel.clone().normalize(),
        thrust = engineForce.length() / f.stats.mass;
      this.expended += thrust * dt;
      this.gravity -= bodyGravity(com, f.universalTime).dot(along) * dt;
      this.drag -= (force.clone().sub(engineForce).dot(along) / f.stats.mass) * dt;
      this.steering += (thrust - engineForce.dot(along) / f.stats.mass) * dt;
    }
    if (f.universalTime - this.sampled < TRACK_STEP || this.track.length >= TRACK_MOST) return;
    this.sampled = f.universalTime;
    // The launch site goes round with the ground meanwhile.
    const site = this.from
      .clone()
      .applyAxisAngle(new T.Vector3(1, 0, 0), PRIMARY_ROTATION_RATE * (f.universalTime - this.at));
    this.track.push({
      downrange: site.angleTo(bodyUp(com, f.universalTime)) * PLANET.radius,
      altitude: bodyAltitude(com, f.universalTime)
    });
  }
}
/** What the limits are about, now: dynamic pressure (kPa), angle to the flow (degrees, null where there is none), thrust acceleration (G). */
export function ascentLoads(f: Flight): {pressure: number; angle: number | null; acceleration: number} {
  const flow = surfaceRelativeVelocity(centerOfMass(f), f.vel, f.universalTime),
    air = f.orbit?.bodyId === 'planet' ? atmosphere(f.orbit.altitude).density : 0,
    pressure = (air * flow.lengthSq()) / 2000;
  return {
    pressure,
    angle:
      pressure > 0.01 && flow.length() > 5
        ? (new T.Vector3(0, 1, 0).applyQuaternion(f.q).angleTo(flow) * 180) / Math.PI
        : null,
    acceleration: (f.telemetry.engineForce?.length() ?? 0) / f.stats.mass / 9.81
  };
}
