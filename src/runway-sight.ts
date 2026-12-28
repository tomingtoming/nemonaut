// The runway as a pilot looks for it: how far, which way to turn, and what stands on it. Read by the goal line
// and the mark in the view (runway-sign.ts). Distance and end are those of the 滑走路 window and of the
// autopilot (runwayApproach). Pure: no DOM.
import * as T from 'three';
import {bodyUp, PRIMARY, referenceBody} from './celestial.js';
import {fixedToInertial, inertialToFixed} from './surface-frame.js';
import {centerOfMass} from './center-of-mass.js';
import {RUNWAY, runwayApproach, runwayThreshold} from './runway-navigation.js';
import type {Flight} from './core.js';
import {playerName} from './player-name.js';

export interface RunwaySight {
  /** Metres to the runway's near end for the chosen direction. */
  distance: number;
  /** How far (degrees) to turn the nose, to the right positive; null when it points straight up or down. */
  turn: number | null;
}
type Craft = Pick<Flight, 'pos' | 'q' | 'stats' | 'universalTime'>;
/** A place on the home planet as a pilot looks for it: `unit` its direction in the planet's own frame. */
export function placeSight(f: Craft, unit: T.Vector3): RunwaySight | null {
  const from = centerOfMass(f);
  if (referenceBody(from, f.universalTime).id !== PRIMARY.id) return null;
  const here = inertialToFixed(from, f.universalTime);
  return {
    distance: here.angleTo(unit) * PRIMARY.radius,
    turn: turnTo(f, from, fixedToInertial(unit.clone().multiplyScalar(PRIMARY.radius), f.universalTime))
  };
}
export function runwaySight(f: Craft, end: string): RunwaySight | null {
  const from = centerOfMass(f),
    approach = runwayApproach(from, f.universalTime, end);
  if (!approach) return null;
  return {distance: approach.distance, turn: turnTo(f, from, runwayThreshold(end, f.universalTime))};
}
/** How far to turn the nose to a place (degrees). */
function turnTo(f: Craft, from: T.Vector3, place: T.Vector3): number | null {
  const up = bodyUp(from, f.universalTime),
    ahead = new T.Vector3(0, 0, 1).applyQuaternion(f.q).projectOnPlane(up),
    toward = place.clone().sub(from).projectOnPlane(up);
  // The right hand of a pilot who looks ahead with the sky above, as the picture shows it.
  const right = ahead.clone().cross(up);
  return ahead.length() < 0.1 || toward.length() < 1
    ? null
    : T.MathUtils.radToDeg(Math.atan2(toward.dot(right), toward.dot(ahead)));
}
/** Nearer than this to straight ahead or behind (degrees) the side is not worth a word. */
const AHEAD = 5,
  BEHIND = 170;
export function turnText(turn: number | null): string {
  if (turn === null) return '';
  const degrees = Math.abs(turn);
  return degrees < AHEAD
    ? '正面'
    : degrees > BEHIND
      ? '真後ろ'
      : (turn > 0 ? '右へ ' : '左へ ') + Math.round(degrees) + '°';
}
export const distanceText = (metres: number): string => (metres / 1000).toFixed(1) + ' km';

/** The wheels of a large craft run this far beside the runway's edge (m). */
const BESIDE = 12;
export interface RunwayObstacle {
  id: string;
  name: string;
  /** Metres ahead along the runway. */
  ahead: number;
}
/** The nearest craft or wreck at rest on the runway in front of `f`, which stands or rolls on it; null when clear. */
export function runwayObstacle(
  f: Craft & Pick<Flight, 'vesselId'>,
  others: readonly (Craft & Pick<Flight, 'vesselId' | 'vesselName' | 'landed' | 'parts'>)[]
): RunwayObstacle | null {
  const own = centerOfMass(f),
    here = runwayApproach(own, f.universalTime, '09');
  if (!here || !onRunway(here)) return null;
  const nose = new T.Vector3(0, 0, 1).applyQuaternion(f.q),
    eastward =
      nose.dot(runwayThreshold('27', f.universalTime).sub(runwayThreshold('09', f.universalTime))) > 0;
  let nearest: RunwayObstacle | null = null;
  for (const v of others) {
    if (v.vesselId === f.vesselId || !v.landed || !v.parts.length) continue;
    const there = runwayApproach(centerOfMass(v), v.universalTime, '09');
    if (!there || !onRunway(there)) continue;
    const ahead = (here.remaining - there.remaining) * (eastward ? 1 : -1);
    if (ahead > 0 && (!nearest || ahead < nearest.ahead))
      nearest = {id: v.vesselId, name: playerName(v.vesselName) || '名称未設定の機体', ahead};
  }
  return nearest;
}
const onRunway = (at: {remaining: number; crossTrack: number}): boolean =>
  Math.abs(at.crossTrack) < RUNWAY.width / 2 + BESIDE &&
  at.remaining < 50 &&
  at.remaining > -RUNWAY.length - 50;
export const obstacleText = (o: RunwayObstacle): string =>
  '滑走路の ' + Math.round(o.ahead / 10) * 10 + ' m先に「' + o.name + '」がいます';
