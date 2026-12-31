// A shot flown out, by the game's own physics on a craft of its own: laid over by hand to a lean and let go, at a share of
// the thrust, until it is burnt out. It alone tells whether the fins bear it and the controls hold it (a point on a curve
// does not know that a rocket rolls over near the speed of sound). A second or two each: a worker does it (shot-worker.ts).
import * as T from 'three';
import {spec} from './catalog.js';
import type {FlightPart} from './core.js';
import {launchIntoFleet} from './launch-fleet.js';
import {inertialToFixed, surfaceAngularVelocity, surfaceRelativeVelocity} from './surface-frame.js';
import {PLANET} from './planet.js';
import {downrange, follow, trackFrom} from './downrange.js';
import {LATE} from './shot-steer.js';
import {airAreas, comesDown, fallFrom, LET_GO, type AirAreas, type Hold} from './shot.js';

export interface Trial {
  /** How it was lost on the way up; null: it came through. */
  lost: 'breaks' | 'tumbles' | null;
  /** The part that gave way. */
  part?: string;
  /** Speed through the air (m/s) and height (m) when it was. */
  speed: number;
  height: number;
  /** Where it comes down over the ground from the start (m), burnt out; Infinity: it does not. 0 for one that was lost. */
  range: number;
  /** Where the engine is best shut, when that carries it farther than all its fuel does; null: burnt out is best. */
  stop: Stop | null;
  /** Where it was laid over above the thick air (m); left out: it was low down. */
  laid?: number;
  /** The lean (degrees, from the straight up of the start) at which it came to rest then: the nose runs on after the stick is let go. */
  held?: number;
  /** Its least climb (m/s) after that with the engine burning: under nothing it sinks back into the air. */
  climb?: number;
}
export interface Stop {
  /** How far (m) it surely goes then, a moment sooner or later too; its height (m) and the seconds since the start. */
  range: number;
  height: number;
  time: number;
}
/** As a hand does it: from this speed (m/s) on, with half the stick. */
const FROM = 60,
  STICK = 0.5,
  /** The game's own step (s). */
  STEP = 1 / 120,
  /** Laid over above the thick air it flies calmly for minutes: half as many steps tell the same within a few hundredths. */
  STEP_LATE = 1 / 60,
  /** So far off its way (degrees), in air that pushes so hard (Pa) and so fast (m/s), it is out of control. */
  LOOSE = {off: 35, pressure: 1500, speed: 150},
  /** Seconds until a nose that was laid over has come to rest. */
  RESTS = 8,
  LONGEST = 900,
  /** What is up for longer than this (s) is no shot any more: the ground turns away under it, and nobody waits for it. */
  UP = 9000,
  /** Shut by hand, a second and a half sooner or later than told. */
  HAND = 1.5,
  /** Laid over late it is nearly in orbit by then, and each second counts for more. */
  HAND_LATE = 3.5,
  /** Below this height (m) nobody shuts the engine of a shot. */
  CUT_FROM = 8000,
  /** So much farther has it to carry than all the fuel does, to be told. */
  CUT_WORTH = 1.05;
/** The moment to shut the engine that carries it farthest, though the hand is not quite on time. */
function bestCut(cuts: readonly Stop[], burnt: number, hand: number): Stop | null {
  let best: Stop | null = null;
  for (const c of cuts) {
    const near = cuts.filter(o => Math.abs(o.time - c.time) <= hand),
      range = Math.min(...near.map(o => o.range));
    // (Neither the first nor the last of them: there nobody knows what a moment more does.)
    if (near[0] === c || near[near.length - 1] === c) continue;
    if (Math.max(...near.map(o => o.range)) < Infinity && range > (best?.range ?? 0)) best = {...c, range};
  }
  return best && (burnt === Infinity || best.range > burnt * CUT_WORTH) ? best : null;
}
/** Flies it in steps of a second of the flight; the generator returns what came of it. */
export function* fly(
  parts: readonly FlightPart[],
  {lean, throttle = 1, late = false}: Hold
): Generator<void, Trial> {
  const step = late ? STEP_LATE : STEP;
  const f = launchIntoFleet(null, {parts: structuredClone([...parts]), environment: 'land', name: 'shot'});
  try {
    f.throttle = throttle;
    f.stageNext();
    f.step(step);
    const first = f.orbit?.r.clone().normalize() ?? new T.Vector3(0, 1, 0),
      start = trackFrom(inertialToFixed(f.pos, f.universalTime)),
      last = Math.max(...parts.filter(p => spec(p).thrust).map(p => p.stage)),
      up = new T.Vector3(),
      nose = new T.Vector3();
    let since = 0,
      held: number | undefined,
      climb: number | undefined,
      begun: number | undefined,
      laid = false,
      dry = 0;
    const lost = (how: 'breaks' | 'tumbles', speed: number, part?: string): Trial => ({
      lost: how,
      ...(part !== undefined && {part}),
      speed,
      height: f.orbit?.altitude ?? 0,
      range: 0,
      stop: null
    });
    const areas = new Map<object, AirAreas>();
    /** Where it comes down with the engine shut now; Infinity: it does not, or not for hours. */
    const down = (): number => {
      const o = f.orbit;
      if (!o || !comesDown(o.energy, o.periapsis, o.altitude)) return Infinity;
      let air = areas.get(f.parts);
      if (!air) {
        const thrust = new Map(f.parts.filter(p => spec(p).thrust).map(p => [p.id, 1]));
        areas.set(f.parts, (air = airAreas(f.parts, thrust)));
      }
      const fall = fallFrom(
          o.r,
          o.relativeVelocity,
          f.stats.mass,
          air,
          surfaceAngularVelocity(),
          new T.Vector3(0, 1, 0).applyQuaternion(f.q),
          LET_GO
        ),
        end = fall?.way.at(-1);
      if (!fall || !end || end.time > UP) return Infinity;
      const on = {...start, start: start.start.clone(), normal: start.normal?.clone() ?? null},
        below = (p: {at: T.Vector3; time: number}) =>
          inertialToFixed(o.center.clone().add(p.at), f.universalTime + p.time);
      for (const p of fall.way) follow(on, below(p));
      return downrange(on, below(end), PLANET.radius);
    };
    const cuts: Stop[] = [];
    while (f.time < LONGEST) {
      for (let t = 0; t < 1; t += step) {
        const way = surfaceRelativeVelocity(f.pos, f.vel, f.universalTime),
          speed = way.length();
        nose.set(0, 1, 0).applyQuaternion(f.q);
        up.copy(f.orbit?.r ?? up.set(0, 1, 0)).normalize();
        const density = f.telemetry.atmosphere?.density ?? 0,
          pushes = (density * speed * speed) / 2,
          due = late ? (f.orbit?.altitude ?? 0) > LATE.height && pushes < LATE.pressure : speed > FROM;
        if (due && late) begun ??= f.orbit?.altitude;
        if (!laid && due && nose.angleTo(up) * (180 / Math.PI) >= lean) laid = true;
        f.step(step, !laid && due ? {yaw: STICK} : {});
        const broke = f.failureEvents.find(e => e.cause !== 'impact' && !e.origin);
        if (broke) return lost('breaks', broke.speed, broke.partId);
        if (
          speed > LOOSE.speed &&
          pushes > (late ? LATE.pressure * 1.5 : LOOSE.pressure) &&
          nose.angleTo(way) * (180 / Math.PI) > LOOSE.off
        )
          return lost('tumbles', speed);
        if (f.crashed || (f.time > 20 && (f.landed || f.telemetry.groundContact)))
          return lost('tumbles', speed);
      }
      follow(start, inertialToFixed(f.pos, f.universalTime));
      if (late && laid) {
        since += 1;
        if (since === RESTS) held = nose.set(0, 1, 0).applyQuaternion(f.q).angleTo(first) * (180 / Math.PI);
      }
      if (late && laid && f.lastThrust > 0) climb = Math.min(climb ?? Infinity, f.orbit?.vertical ?? 0);
      if (f.lastThrust > 0) {
        dry = f.time;
        if (laid && (f.orbit?.altitude ?? 0) > CUT_FROM)
          cuts.push({range: down(), height: f.orbit?.altitude ?? 0, time: f.time});
      } else if (f.stage < last && f.time - dry > 0.5) {
        // Let go with the engine shut, and on with the next.
        f.throttle = 0;
        f.stageNext();
        for (let t = 0; t < 1; t += step) f.step(step);
        f.throttle = throttle;
        dry = f.time;
      } else if (f.time - dry > 1) break;
      yield;
    }
    const o = f.orbit;
    if (!o) return lost('tumbles', 0);
    const range = down();
    return {
      lost: null,
      speed: o.speed,
      height: o.altitude,
      range,
      stop: bestCut(cuts, range, late ? HAND_LATE : HAND),
      ...(begun !== undefined && {laid: begun}),
      ...(held !== undefined && {held}),
      ...(climb !== undefined && {climb})
    };
  } finally {
    f.dispose();
  }
}
export function trial(parts: readonly FlightPart[], hold: Hold): Trial {
  const flight = fly(parts, hold);
  for (;;) {
    const next = flight.next();
    if (next.done) return next.value;
  }
}
