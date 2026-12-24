// Puts a craft on a path about a body and flies an automatic landing to its end: on rails while it waits
// with its attitude settled, stepped otherwise, as the game does.
import * as T from 'three';
import {bodyById} from '../../dist/bodies.js';
import {bodyState} from '../../dist/celestial.js';
import {advanceCoastFleet} from '../../dist/coast-flight.js';
import {groundVelocity} from '../../dist/lander-guidance.js';
import {LEVEL_SECONDS} from '../../dist/auto-warp.js';
import {landingWait} from '../../dist/landing-readout.js';
import {motionOf} from '../../dist/rocket-landing.js';
import {pointBelow, pointDistance} from '../../dist/surface-point.js';
/** `r` and `v` relative to the body's centre; the nose along the flight. */
export function place(f, body, r, v) {
  const at = bodyState(body, f.universalTime);
  for (const c of f.detached) c.dispose();
  f.detached = [];
  f.q.setFromUnitVectors(new T.Vector3(0, 1, 0), v.clone().normalize());
  f.holdQ = f.q.clone();
  f.omega.set(0, 0, 0);
  f.pos.copy(at.position).add(r).sub(f.stats.com.clone().applyQuaternion(f.q));
  f.vel.copy(at.velocity).add(v);
  f.landed = false;
  f.step(1 / 120, {});
}
/** A circular orbit in the plane of the Moon's, over longitude 0. */
export function orbit(f, body, altitude) {
  const r = body.radius + altitude;
  place(f, body, new T.Vector3(0, r, 0), new T.Vector3(0, 0, Math.sqrt(body.mu / r)));
}
export const ground = (body, latitude, longitude) => ({body: body.id, latitude, longitude});
export const speedOf = f => {
  const body = bodyById(f.orbit.bodyId),
    m = motionOf(f, body);
  return m.v.sub(groundVelocity(body, m.r)).length();
};
/**
 * The game's own time warp (auto-warp.ts): from 50 s of waiting on it goes on rails, as far as the pilot lets it, and the
 * pilot is not asked on the way. A fixture that asks oftener hides what the pilot misses (Azuki, 2026-12-25). False
 * where it has to be stepped.
 */
export function warped(f, pilot) {
  const wait = landingWait(pilot, f);
  if (!wait || wait.rails || !(wait.coast >= 100 * LEVEL_SECONDS) || !Number.isFinite(wait.coast))
    return false;
  const {advanced} = advanceCoastFleet(f, wait.coast, {maxSteps: 10000, passed: () => true});
  if (!(advanced > 0)) return false;
  f.step(1 / 120, {});
  pilot.step(f, 1 / 120);
  return true;
}
/**
 * Flies `pilot` (started) until it ends. `each(f, pilot)` runs before every stepped step and may return
 * {manual, input}. Returns what the touchdown was like.
 */
export function flyLanding(f, pilot, {each = () => null, most = 90000} = {}) {
  const began = f.universalTime,
    body = bodyById(f.orbit.bodyId);
  let touch = NaN,
    when = NaN;
  while (pilot.owner && f.universalTime - began < most) {
    if (warped(f, pilot)) continue;
    const act = each(f, pilot);
    pilot.step(f, 1 / 120, act?.manual ?? false);
    if (pilot.phase !== 'down' && pilot.owner) {
      touch = speedOf(f);
      when = f.universalTime;
    }
    f.step(1 / 120, act?.input ?? {});
  }
  const m = motionOf(f, body),
    here = pointBelow(f.pos, f.universalTime, body.id);
  return {
    state: pilot.state,
    message: pilot.message,
    landed: f.landed,
    broken: f.crashed || f.failureEvents.length > 0,
    touch,
    seconds: when - began,
    tilt: (new T.Vector3(0, 1, 0).applyQuaternion(f.q).angleTo(m.r) * 180) / Math.PI,
    here,
    from: point => pointDistance(here, point)
  };
}
