// Craft of saves from before a body had hills of its own stand on its ball, which is now kilometres under the ground.
// On loading they are set down on the ground at their place: as high over it as they stood over the ball, turned as
// they stood, at rest with it. What was flying there is lifted by the height of the ground and flies on. A craft
// that is where it can be is not touched, nor is anything on a body that is still a ball.
import * as T from 'three';
import type {Flight} from './core.js';
import {spec} from './catalog.js';
import {centerOfMass} from './center-of-mass.js';
import {bodyState, referenceBody} from './celestial.js';
import {surfaceAngularVelocity, surfaceOrientation, surfaceVelocity} from './surface-frame.js';
import {boxCenter} from './aero.js';
import {boxCorners, partRotation} from './part-frame.js';
import {groundPrint, groundUnder, hasRelief, levelNear, tooSteep} from './terrain.js';
/** Slower than this against the ground (m/s) a craft stands. */
const STANDS = 5,
  /** Craft that stood within this distance (m) are moved together. */
  TOGETHER = 1000,
  /** On ground that has been reshaped a gap smaller than this (m) is left to the legs. */
  SMALL = 0.3,
  UPRIGHT = (25 * Math.PI) / 180;
interface Moved {
  from: T.Vector3;
  turn: T.Quaternion;
}
let count = 0;
/** How many craft have been set down or lifted since this was last asked. */
export function craftSetDown(): number {
  const n = count;
  count = 0;
  return n;
}
export const SET_DOWN = '地形が変わったため、着陸した場所の地面に置き直しました';
/** Farthest reach of a craft from its origin (m). */
const reachOf = (f: Flight): number =>
  f.parts.reduce((most, p) => Math.max(most, Math.hypot(...p.p) + Math.max(...spec(p).size)), 0);
/** How far a craft reaches from its origin against a direction (m): how high it stands on ground with that normal. */
function reachDown(f: Flight, up: T.Vector3): number {
  let most = 0;
  for (const p of f.parts) {
    const turn = f.q.clone().multiply(partRotation(p)),
      middle = boxCenter(p).applyQuaternion(f.q);
    for (const corner of boxCorners(spec(p).size))
      most = Math.max(most, -corner.applyQuaternion(turn).add(middle).dot(up));
  }
  return most;
}
/**
 * Puts the craft of a loaded flight that lie under the ground on it, and those that stand in the air because it has sunk
 * since; `grounds`: the marks of the ground they were saved on. True when there was one.
 */
export function setDown(vessels: readonly Flight[], grounds: ReadonlyMap<string, string>): boolean {
  const moved: Moved[] = [];
  let any = false;
  for (const f of vessels) {
    const time = f.universalTime,
      body = referenceBody(f.pos, time);
    if (!hasRelief(body)) continue;
    const under = groundUnder(f.pos, time, body),
      at = bodyState(body, time),
      over = f.pos.clone().sub(at.position),
      height = over.length() - body.radius;
    if (!under) continue;
    // Saves of before the marks: a gap as large as the craft tells. With one: any, unless it is the same ground still.
    const saved = grounds.get(f.vesselId),
      size = reachOf(f),
      deep = height < under.height - size,
      off = f.landed ? height - under.height - reachDown(f, under.normal) : 0;
    if (
      !deep &&
      !(saved === undefined ? off > size : saved !== groundPrint(body.id) && Math.abs(off) > SMALL)
    )
      continue;
    any = true;
    count++;
    const rate = surfaceAngularVelocity(body),
      own = centerOfMass(f).sub(at.position),
      speed = f.vel.clone().sub(at.velocity),
      turning = speed.clone().sub(rate.clone().cross(own)).length(),
      // Those saves also know the body without its turning: their places are fixed in space.
      still = speed.length() < turning,
      stands = f.landed || f.crashed || (Math.min(speed.length(), turning) < STANDS && height < size),
      day = surfaceOrientation(time, body),
      place = over.clone().normalize();
    if (!still) place.applyQuaternion(day.clone().invert());
    // The place on the body, and a level one near it where one cannot stand there.
    let to = place;
    const beside = moved.find(m => m.from.angleTo(place) * body.radius < TOGETHER);
    if (beside) to = place.clone().applyQuaternion(beside.turn);
    else if (stands && tooSteep(place, body)) to = levelNear(place, body);
    moved.push({from: place, turn: beside?.turn ?? new T.Quaternion().setFromUnitVectors(place, to)});
    const up = to.clone().applyQuaternion(day),
      ground = groundUnder(up.clone().multiplyScalar(body.radius).add(at.position), time, body);
    if (!ground) continue;
    const foot = at.position.clone().addScaledVector(up, body.radius + ground.height),
      // It stood on the ball itself: as high over the ground as over that. (Under the ball it had been falling.)
      stood = deep && height > -1 && height < size ? Math.max(0, height) : null,
      shifted = new T.Quaternion().setFromUnitVectors(place.clone().applyQuaternion(day), up),
      turn = shifted.multiply(still ? day : new T.Quaternion());
    if (stands && stood === null) {
      // On ground of another shape: where it leans hardly at all it is put upright on it, else left as it lies.
      f.q.premultiply(turn).normalize();
      const nose = new T.Vector3(0, 1, 0).applyQuaternion(f.q);
      if (nose.angleTo(ground.normal) < UPRIGHT)
        f.q.premultiply(new T.Quaternion().setFromUnitVectors(nose, ground.normal)).normalize();
      f.pos.copy(foot).addScaledVector(ground.normal, reachDown(f, ground.normal) + 0.01);
      f.omega.copy(rate);
      f.vel.copy(surfaceVelocity(centerOfMass(f), time, body));
    } else if (stood !== null && stands) {
      f.pos.copy(foot).addScaledVector(ground.normal, stood);
      f.q.premultiply(turn).premultiply(new T.Quaternion().setFromUnitVectors(up, ground.normal)).normalize();
      f.omega.copy(rate);
      f.vel.copy(surfaceVelocity(centerOfMass(f), time, body));
    } else {
      f.pos.copy(foot).addScaledVector(up, height > -1 ? Math.max(0, height) : size);
      f.q.premultiply(turn).normalize();
      f.omega.applyQuaternion(turn);
      speed.applyQuaternion(turn);
      if (still) speed.add(rate.clone().cross(f.pos.clone().sub(at.position)));
      f.vel.copy(at.velocity).add(speed);
    }
    f.holdQ = f.q.clone();
    // A tyre that stood holds on to a point of the old ground.
    for (const motion of f.wheelMotion.values()) delete motion.anchor;
  }
  return any;
}
