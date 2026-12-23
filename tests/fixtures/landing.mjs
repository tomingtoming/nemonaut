// Puts a craft on a path about a body and flies an automatic landing to its end: on rails while it waits
// with its attitude settled, stepped otherwise, as the game does.
import * as T from 'three';
import {MOON, PRIMARY, bodyState} from '../../dist/celestial.js';
import {advanceCoastFleet} from '../../dist/coast-flight.js';
import {groundVelocity} from '../../dist/lander-guidance.js';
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
  const m = motionOf(f);
  return m.v.sub(groundVelocity(m.r.length() < MOON.radius * 2 ? MOON : PRIMARY, m.r)).length();
};
/**
 * Flies `pilot` (started) until it ends. `each(f, pilot)` runs before every stepped step and may return
 * {manual, input}. Returns what the touchdown was like.
 */
export function flyLanding(f, pilot, {each = () => null, most = 90000} = {}) {
  const began = f.universalTime,
    body = motionOf(f).r.length() < MOON.sphereOfInfluence && f.orbit.bodyId === 'moon' ? MOON : PRIMARY;
  let touch = NaN,
    when = NaN;
  while (pilot.owner && f.universalTime - began < most) {
    const waits = pilot.phase === 'wait' || pilot.phase === 'coast',
      left = pilot.event - f.universalTime - 90;
    if (waits && left > 30 && pilot.aim && pilot.off < 0.02 && f.omega.length() < 0.003) {
      const {advanced} = advanceCoastFleet(f, Math.min(left, 300), {maxSteps: 10000, passed: () => true});
      if (advanced > 0) {
        f.step(1 / 120, {});
        pilot.step(f, 1 / 120);
        continue;
      }
    }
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
