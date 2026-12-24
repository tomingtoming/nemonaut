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
import {groundUnder, hasRelief, levelNear, tooSteep} from './terrain.js';
/** Slower than this against the ground (m/s) a craft stands. */
const STANDS = 5,
  /** Craft that stood within this distance (m) are moved together. */
  TOGETHER = 1000;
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
/** Puts the craft of a loaded flight that lie under the ground on it; true when there was one. */
export function setDown(vessels: readonly Flight[]): boolean {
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
    if (!under || height > under.height - reachOf(f)) continue;
    any = true;
    count++;
    const rate = surfaceAngularVelocity(body),
      own = centerOfMass(f).sub(at.position),
      speed = f.vel.clone().sub(at.velocity),
      turning = speed.clone().sub(rate.clone().cross(own)).length(),
      // Those saves also know the body without its turning: their places are fixed in space.
      still = speed.length() < turning,
      stands = f.landed || f.crashed || (Math.min(speed.length(), turning) < STANDS && height < reachOf(f)),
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
    // From the old upright to the new one, by way of the day.
    const lean = new T.Quaternion().setFromUnitVectors(up, stands ? ground.normal : up),
      turn = lean
        .multiply(new T.Quaternion().setFromUnitVectors(place.clone().applyQuaternion(day), up))
        .multiply(still ? day : new T.Quaternion()),
      // (Under the ball as well it had been falling: then on its feet.)
      stood = height > -1 ? Math.max(0, height) : null,
      foot = at.position.clone().addScaledVector(up, body.radius + ground.height);
    if (stands || stood === null) {
      if (stood === null)
        turn.copy(new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 1, 0), ground.normal));
      f.pos.copy(foot).addScaledVector(ground.normal, stood ?? f.floor);
      f.q.copy(stood === null ? turn : turn.multiply(f.q)).normalize();
      f.omega.copy(rate);
      f.vel.copy(surfaceVelocity(centerOfMass(f), time, body));
    } else {
      f.pos.copy(foot).addScaledVector(up, height);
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
