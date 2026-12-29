// Where the flown rocket comes down if nobody does anything more, looked at once a second: for the map, the figures beside
// the navball and the goal line. The way over the ground so far goes on in it, so that a shot beyond the far side is told
// by the way it goes.
import * as T from 'three';
import type {Flight} from './core.js';
import {spec} from './catalog.js';
import {downrange, follow, trackFrom, type Track} from './downrange.js';
import {inertialToFixed, surfaceAngularVelocity} from './surface-frame.js';
import {airAreas, CAUGHT, fallFrom, type AirAreas} from './shot.js';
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
/** Where the SAS holds the nose, once the air has hold of it; before that nobody knows how it will lie, and nose first is the best guess. */
const heldNose = (f: Flight): T.Vector3 | null =>
  f.sas && inTheAir(f) ? new T.Vector3(0, 1, 0).applyQuaternion(f.q) : null;
const areas = new WeakMap<object, AirAreas>(),
  answers = new WeakMap<Flight, {at: number; found: FallAhead | null}>();
export function fallAhead(f: Flight): FallAhead | null {
  const o = f.orbit,
    last = answers.get(f);
  if (last && Math.abs(f.universalTime - last.at) < 1)
    return last.found && {...last.found, time: last.found.time - (f.universalTime - last.at)};
  let found: FallAhead | null = null;
  const track = tracks.get(f);
  if (
    track &&
    f.rocketAxes &&
    o?.bodyId === 'planet' &&
    // (So low in the air no path goes round again.)
    o.periapsis < CAUGHT &&
    o.energy < 0 &&
    !f.landed &&
    !f.crashed &&
    !f.telemetry.groundContact &&
    // (Under a parachute the wind of the turning ground has it.)
    ![...f.chutes.values()].some(c => c.status === 'open' || c.status === 'reefed')
  ) {
    let air = areas.get(f.parts);
    if (!air)
      areas.set(
        f.parts,
        (air = airAreas(f.parts, new Map(f.parts.filter(p => spec(p).thrust).map(p => [p.id, 1]))))
      );
    const fall = fallFrom(o.r, o.relativeVelocity, f.stats.mass, air, surfaceAngularVelocity(), heldNose(f)),
      end = fall?.way.at(-1);
    if (fall && end) {
      const on: Track = {...track, start: track.start.clone(), normal: track.normal?.clone() ?? null},
        below = (p: {at: T.Vector3; time: number}) =>
          inertialToFixed(o.center.clone().add(p.at), f.universalTime + p.time);
      for (const p of fall.way) follow(on, below(p));
      found = {
        distance: downrange(on, below(end), PLANET.radius),
        beyond: Math.abs(on.turned) > Math.PI,
        time: end.time,
        speed: fall.speed,
        sure: inTheAir(f)
      };
    }
  }
  answers.set(f, {at: f.universalTime, found});
  return found;
}
