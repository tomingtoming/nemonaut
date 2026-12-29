// Where the flown rocket comes down if nobody does anything more, looked at once a second: for the map, the figures beside
// the navball and the goal line. The way over the ground so far goes on in it, so that a shot beyond the far side is told
// by the way it goes.
import * as T from 'three';
import type {Flight} from './core.js';
import {burnStages} from './burn-estimate.js';
import {spec} from './catalog.js';
import {downrange, follow, trackFrom, type Track} from './downrange.js';
import {inertialToFixed, surfaceAngularVelocity} from './surface-frame.js';
import {airAreas, CAUGHT, fallFrom, LET_GO, type AirAreas} from './shot.js';
import {PLANET} from './planet.js';

export interface FallAhead {
  /** Over the ground from the start (m), and whether that is beyond the far side. */
  distance: number;
  beyond: boolean;
  /** Seconds until then. */
  time: number;
  speed: number;
  /** The air has hold of it: the time is as good as told. Above the air it may lie flat and glide, and be longer under way. */
  sure: boolean;
}
/** The way over the ground of each flight that was seen from its start. */
const tracks = new WeakMap<Flight, Track>();
const ground = (f: Flight): T.Vector3 => inertialToFixed(f.pos, f.universalTime);
/** Followed from here, where it sets out; or, first seen on the way, from the pad: as long as it is on the near side for certain. */
export function beginTrack(f: Flight): void {
  if (f.orbit?.bodyId !== 'planet') return;
  if (f.time < 5) tracks.set(f, trackFrom(ground(f)));
  else if (f.environment === 'land') {
    const track = trackFrom(new T.Vector3(0, 1, 0));
    if (track.start.angleTo(ground(f)) > 1) return;
    follow(track, ground(f));
    tracks.set(f, track);
  }
}
export function followTrack(f: Flight): void {
  const track = tracks.get(f);
  if (track && f.orbit?.bodyId === 'planet') follow(track, ground(f));
}
/** How far it has come over the ground (m); null where nobody saw it set out. */
export function comeSoFar(f: Flight): {distance: number; beyond: boolean} | null {
  const track = tracks.get(f);
  if (!track || f.orbit?.bodyId !== 'planet') return null;
  return {
    distance: downrange(track, ground(f), PLANET.radius),
    beyond: Math.abs(track.turned) > Math.PI
  };
}
/** Air that pushes so hard (Pa) has turned it as it will fall. */
const HELD = 300;
const inTheAir = (f: Flight): boolean =>
  (f.orbit?.vertical ?? 0) < 0 &&
  ((f.telemetry.atmosphere?.density ?? 0) * (f.telemetry.surfaceSpeed ?? 0) ** 2) / 2 > HELD;
/** Where the SAS holds the nose: it keeps it there through the coast, and lets it go where the air pushes hard. */
const heldNose = (f: Flight): T.Vector3 | null =>
  f.sas ? new T.Vector3(0, 1, 0).applyQuaternion(f.q) : null;
const areas = new WeakMap<object, AirAreas>(),
  answers = new WeakMap<Flight, {at: number; found: FallAhead | null}>();
const airOf = (f: Flight): AirAreas => {
  let air = areas.get(f.parts);
  if (!air)
    areas.set(
      f.parts,
      (air = airAreas(f.parts, new Map(f.parts.filter(p => spec(p).thrust).map(p => [p.id, 1]))))
    );
  return air;
};
/** What is up for longer than this (s) comes down nobody knows where. */
const LONG = 20000;
/** Where it comes down from a place and a speed, `after` so many seconds; null: not at all, or not for hours. */
function fallenFrom(
  f: Flight,
  track: Track,
  {at, velocity, mass, after}: {at: T.Vector3; velocity: T.Vector3; mass: number; after: number}
): FallAhead | null {
  const o = f.orbit;
  if (!o) return null;
  const fall = fallFrom(
      at,
      velocity,
      mass,
      airOf(f),
      surfaceAngularVelocity(),
      heldNose(f),
      inTheAir(f) ? Infinity : LET_GO
    ),
    end = fall?.way.at(-1);
  if (!fall || !end || end.time > LONG) return null;
  const on: Track = {...track, start: track.start.clone(), normal: track.normal?.clone() ?? null},
    below = (p: {at: T.Vector3; time: number}) =>
      inertialToFixed(o.center.clone().add(p.at), f.universalTime + after + p.time);
  for (const p of fall.way) follow(on, below(p));
  return {
    distance: downrange(on, below(end), PLANET.radius),
    beyond: Math.abs(on.turned) > Math.PI,
    time: end.time,
    speed: fall.speed,
    sure: inTheAir(f)
  };
}
/** A path that dips lower than this (m) is caught by the air on its first way round, though nobody knows to a tenth where it ends. */
const CAUGHT_AT_LAST = 50000;
/** Whether a rocket that is up there does not come down any more by itself. */
export function staysUp(f: Flight): boolean {
  const o = f.orbit;
  return !!o && !f.landed && (o.bodyId !== 'planet' || o.energy >= 0 || o.periapsis >= CAUGHT_AT_LAST);
}
export function fallAhead(f: Flight): FallAhead | null {
  const o = f.orbit,
    last = answers.get(f);
  if (last && Math.abs(f.universalTime - last.at) < 1)
    return last.found && {...last.found, time: last.found.time - (f.universalTime - last.at)};
  const track = tracks.get(f),
    found =
      track &&
      f.rocketAxes &&
      o &&
      !staysUp(f) &&
      !f.landed &&
      !f.crashed &&
      !f.telemetry.groundContact &&
      // (Under a parachute the wind of the turning ground has it.)
      ![...f.chutes.values()].some(c => c.status === 'open' || c.status === 'reefed')
        ? fallenFrom(f, track, {at: o.r, velocity: o.relativeVelocity, mass: f.stats.mass, after: 0})
        : null;
  answers.set(f, {at: f.universalTime, found});
  return found;
}
/**
 * How far it would come (m) if it burnt on as it does now for each of these times (s, rising) and were left alone then; null
 * from where it would not come down any more, or the stage is dry. The nose stays as it is held, above the thick air.
 */
export function fallsBurning(f: Flight, times: readonly number[]): (number | null)[] {
  const o = f.orbit,
    track = tracks.get(f),
    [stage] = burnStages(f);
  if (!o || !track || !stage || o.bodyId !== 'planet') return times.map(() => null);
  const nose = new T.Vector3(0, 1, 0).applyQuaternion(f.q),
    push = stage.acceleration * f.throttle,
    dry = (stage.exhaust / push) * (1 - Math.exp(-stage.dv / stage.exhaust)),
    at = o.r.clone(),
    velocity = o.relativeVelocity.clone();
  let time = 0,
    over = false;
  return times.map(when => {
    if (over) return null;
    // (Burnt out it goes on from there.)
    const until = Math.min(when, dry);
    while (time < until - 1e-6) {
      const step = Math.min(BURN_STEP, until - time),
        r = at.length();
      velocity
        .addScaledVector(nose, (push / (1 - (push * time) / stage.exhaust)) * step)
        .addScaledVector(at, (-PLANET.mu / r ** 3) * step);
      at.addScaledVector(velocity, step);
      time += step;
    }
    // (Lowest point and energy of the path it is on by then.)
    const r = at.length(),
      energy = velocity.lengthSq() / 2 - PLANET.mu / r,
      turn = at.clone().cross(velocity).lengthSq(),
      shape = Math.sqrt(Math.max(0, 1 + (2 * energy * turn) / PLANET.mu ** 2));
    over = energy >= 0 || turn / PLANET.mu / (1 + shape) > PLANET.radius + CAUGHT;
    return over
      ? null
      : (fallenFrom(f, track, {
          at,
          velocity,
          mass: f.stats.mass * (1 - (push * time) / stage.exhaust),
          after: time
        })?.distance ?? null);
  });
}
const BURN_STEP = 0.25;
