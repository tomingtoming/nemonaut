import RAPIER, {sharedPhysics} from './physics.js';
import * as T from 'three';
import {center} from './planet.js';
import {
  MOON,
  PRIMARY,
  SUN,
  WORLDS,
  bodyById,
  circlingBodies,
  orbitShape,
  orbitingById,
  satelliteById,
  type CelestialBody,
  type CelestialBodyId,
  type OrbitingBody,
  type Satellite
} from './bodies.js';

await RAPIER.init();

export {
  MOON,
  PRIMARY,
  SUN,
  type BodyPhysics,
  type CelestialBody,
  type CelestialBodyId,
  type Satellite
} from './bodies.js';
export interface BodyState {
  position: T.Vector3;
  velocity: T.Vector3;
}
export interface RelativeMotion {
  body: CelestialBody;
  center: T.Vector3;
  bodyVelocity: T.Vector3;
  r: T.Vector3;
  velocity: T.Vector3;
}
export interface OrbitState {
  body: CelestialBody;
  bodyId: CelestialBodyId;
  center: T.Vector3;
  bodyVelocity: T.Vector3;
  relativeVelocity: T.Vector3;
  universalTime: number;
  altitude: number;
  speed: number;
  vertical: number;
  circularSpeed: number;
  gravity: number;
  eccentricity: number;
  energy: number;
  periapsis: number;
  apoapsis: number;
  period: number;
  p: number;
  evec: T.Vector3;
  normal: T.Vector3;
  radius: number;
  r: T.Vector3;
  stable: boolean;
}
export interface CelestialPose {
  pos: T.Vector3;
  vel: T.Vector3;
}
export interface CelestialStep extends CelestialPose {
  bodyId: CelestialBodyId;
}

export const MOON_RATE = orbitShape(MOON).rate;
export const MOON_PERIOD = orbitShape(MOON).period;

/** The plane of an inclined orbit: the unit vectors to the node and, in the plane, a quarter turn ahead of it. */
const planes = new Map<string, {node: T.Vector3; ahead: T.Vector3}>();
function orbitPlane({id, orbit}: OrbitingBody): {node: T.Vector3; ahead: T.Vector3} {
  let plane = planes.get(id);
  if (!plane) {
    const c = Math.cos(orbit.node),
      s = Math.sin(orbit.node),
      level = Math.cos(orbit.inclination);
    plane = {
      node: new T.Vector3(0, c, s),
      ahead: new T.Vector3(Math.sin(orbit.inclination), -level * s, level * c)
    };
    planes.set(id, plane);
  }
  return plane;
}
/** A body as seen from the one it goes round. */
function onOrbit(body: OrbitingBody, time: number): BodyState {
  const {orbit} = body,
    {rate, period} = orbitShape(body),
    e = orbit.eccentricity,
    mean = orbit.phase + (time % period) * rate;
  if (!e && !orbit.inclination) {
    const c = Math.cos(mean),
      s = Math.sin(mean),
      r = orbit.radius;
    return {
      position: new T.Vector3(0, r * c, r * s),
      velocity: new T.Vector3(0, -r * rate * s, r * rate * c)
    };
  }
  let E = mean;
  if (e)
    for (let i = 0; i < 30; i++) {
      const step = (E - e * Math.sin(E) - mean) / (1 - e * Math.cos(E));
      E -= step;
      if (Math.abs(step) < 1e-15) break;
    }
  // In the plane from the lowest point, then turned by its argument.
  const flat = Math.sqrt(1 - e * e),
    x = orbit.radius * (Math.cos(E) - e),
    y = orbit.radius * flat * Math.sin(E),
    speed = (orbit.radius * rate) / (1 - e * Math.cos(E)),
    vx = -speed * Math.sin(E),
    vy = speed * flat * Math.cos(E),
    c = Math.cos(orbit.periapsisArgument),
    s = Math.sin(orbit.periapsisArgument),
    {node, ahead} = orbitPlane(body),
    place = (a: number, b: number) =>
      new T.Vector3().addScaledVector(node, a * c - b * s).addScaledVector(ahead, a * s + b * c);
  return {position: place(x, y), velocity: place(vx, vy)};
}
// The frame does not turn, and it stands on the home planet: it falls round the Sun together with it. A flight
// inside the planet's sphere of influence is told as if the Sun were not there, which is what patched conics
// take it for anyway, and in numbers small enough to land and to dock by. It is the Sun that moves in it, and
// the other planets with the Sun.
export function bodyState(body: Pick<CelestialBody, 'id'>, time = 0): BodyState {
  if (body.id === PRIMARY.id) return {position: center.clone(), velocity: new T.Vector3()};
  if (body.id === SUN.id) {
    const home = onOrbit(PRIMARY, time);
    return {position: home.position.negate().add(center), velocity: home.velocity.negate()};
  }
  const orbiting = orbitingById(body.id);
  if (!orbiting) throw Error('未知の天体です');
  const from = bodyState({id: orbiting.parent}, time),
    own = onOrbit(orbiting, time);
  return {position: from.position.add(own.position), velocity: from.velocity.add(own.velocity)};
}
/** The direction to the Sun from a point. */
export const sunward = (position: T.Vector3 = center, time = 0): T.Vector3 =>
  bodyState(SUN, time).position.sub(position).normalize();
/**
 * How strong its light is there against that at the home planet. In the sphere of influence of a planet it is
 * the planet's own everywhere (it differs by a hundredth at the edge of the home planet's).
 */
export function sunStrength(position: T.Vector3 = center, time = 0): number {
  if (position.distanceToSquared(center) < PRIMARY.sphereOfInfluence ** 2) return 1;
  const sun = bodyState(SUN, time).position,
    planet = circlingBodies(SUN).find(
      b => position.distanceToSquared(bodyState(b, time).position) < b.sphereOfInfluence ** 2
    );
  return (
    PRIMARY.orbitRadius ** 2 / sun.distanceToSquared(planet ? bodyState(planet, time).position : position)
  );
}
/**
 * The body that holds a point: down the tree, at each body into the one circling it whose sphere of influence
 * the point is in. Mostly that is the home planet, which is asked first: it stands still.
 */
export function referenceBody(position: T.Vector3, time = 0): CelestialBody {
  let body: CelestialBody = SUN,
    at: T.Vector3 = center;
  if (position.distanceToSquared(center) < PRIMARY.sphereOfInfluence ** 2) body = PRIMARY;
  else at = bodyState(SUN, time).position;
  for (;;) {
    const distance = position.distanceTo(at),
      next = circlingBodies(body).find(moon => {
        // Only a point about as far out as the moon goes needs to know where it is.
        const {nearest, farthest} = orbitShape(moon),
          edge = moon.sphereOfInfluence;
        return (
          distance > nearest - edge - 1 &&
          distance < farthest + edge + 1 &&
          position.distanceToSquared(bodyState(moon, time).position) < edge ** 2
        );
      });
    if (!next) return body;
    body = next;
    if (circlingBodies(body).length) at = bodyState(body, time).position;
    else return body;
  }
}
/** The world away from home a point is nearest to, by the height over its ground. */
export function nearestMoon(
  position: T.Vector3,
  time = 0
): {moon: Satellite; center: T.Vector3; height: number} {
  return WORLDS.map(moon => {
    const {position: at} = bodyState(moon, time);
    return {moon, center: at, height: position.distanceTo(at) - moon.radius};
  }).reduce((a, b) => (b.height < a.height ? b : a));
}
/** The orbit of a body about its parent, as that of a craft is told: for its plane and for meetings with it. */
export function satelliteOrbit(moon: OrbitingBody, time = 0): OrbitState {
  const {position, velocity} = bodyState(moon, time);
  return bodyOrbitState(position, velocity, time, bodyById(moon.parent));
}
export function relativeMotion(
  position: T.Vector3,
  velocity: T.Vector3,
  time = 0,
  body: CelestialBody = referenceBody(position, time)
): RelativeMotion {
  const state = bodyState(body, time);
  return {
    body,
    center: state.position,
    bodyVelocity: state.velocity,
    r: position.clone().sub(state.position),
    velocity: velocity.clone().sub(state.velocity)
  };
}
export function bodyAltitude(
  position: T.Vector3,
  time = 0,
  body: Pick<CelestialBody, 'id' | 'radius'> = referenceBody(position, time)
): number {
  return position.distanceTo(bodyState(body, time).position) - body.radius;
}
export function bodyUp(
  position: T.Vector3,
  time = 0,
  body: Pick<CelestialBody, 'id'> = referenceBody(position, time)
): T.Vector3 {
  return position.clone().sub(bodyState(body, time).position).normalize();
}
export function bodyGravity(
  position: T.Vector3,
  time = 0,
  body: Pick<CelestialBody, 'id' | 'mu'> = referenceBody(position, time)
): T.Vector3 {
  const r = position.clone().sub(bodyState(body, time).position);
  return r.multiplyScalar(-body.mu / Math.max(1, r.length()) ** 3);
}

export function bodyOrbitState(
  position: T.Vector3,
  velocity: T.Vector3,
  time = 0,
  body: CelestialBody = referenceBody(position, time)
): OrbitState {
  const relative = relativeMotion(position, velocity, time, body),
    r = relative.r,
    v = relative.velocity,
    radius = r.length(),
    h = r.clone().cross(v),
    evec = v.clone().cross(h).divideScalar(body.mu).sub(r.clone().divideScalar(radius)),
    e = evec.length(),
    energy = v.lengthSq() / 2 - body.mu / radius,
    p = h.lengthSq() / body.mu,
    a = energy < 0 ? -body.mu / (2 * energy) : Infinity;
  const periapsis = p / (1 + e) - body.radius,
    apoapsis = energy < 0 ? a * (1 + e) - body.radius : Infinity;
  return {
    body,
    bodyId: body.id,
    center: relative.center,
    bodyVelocity: relative.bodyVelocity,
    relativeVelocity: v,
    universalTime: time,
    altitude: radius - body.radius,
    speed: v.length(),
    vertical: v.dot(r) / radius,
    circularSpeed: Math.sqrt(body.mu / radius),
    gravity: body.mu / radius ** 2,
    eccentricity: e,
    energy,
    periapsis,
    apoapsis,
    period: energy < 0 ? 2 * Math.PI * Math.sqrt(a ** 3 / body.mu) : Infinity,
    p,
    evec,
    normal: h.normalize(),
    radius,
    r,
    stable: energy < 0 && periapsis > body.atmosphereTop
  };
}

/** On a closed orbit about a moon that stays inside its sphere of influence. */
export const circlesMoon = (
  o: {bodyId: string; energy: number; apoapsis: number},
  moon: Satellite | null = satelliteById(o.bodyId)
): boolean => !!moon && o.energy < 0 && o.apoapsis + moon.radius < moon.sphereOfInfluence;
// Patched conics in a common, nonrotating parent frame. The body that holds the craft at the start governs the
// whole step: the motion about it is integrated locally, then translated with the exact ephemerides at the end.
// No instantaneous position/velocity change occurs when the selected body changes.
export function advanceCelestialOrbit(
  position: T.Vector3,
  velocity: T.Vector3,
  acceleration: T.Vector3,
  dt: number,
  time = 0
): CelestialStep {
  const wasm = sharedPhysics();
  if (!wasm) throw Error('Rust物理エンジンを読み込めません');
  const body = referenceBody(position, time),
    start = bodyState(body, time),
    end = bodyState(body, time + dt);
  const address = wasm.celestial_advance(
    position.x,
    position.y,
    position.z,
    velocity.x,
    velocity.y,
    velocity.z,
    acceleration.x,
    acceleration.y,
    acceleration.z,
    dt,
    body.mu,
    start.position.x,
    start.position.y,
    start.position.z,
    start.velocity.x,
    start.velocity.y,
    start.velocity.z,
    end.position.x,
    end.position.y,
    end.position.z,
    end.velocity.x,
    end.velocity.y,
    end.velocity.z
  );
  const result = new Float64Array(wasm.memory.buffer, address, 6),
    pos = new T.Vector3().fromArray(result);
  return {pos, vel: new T.Vector3().fromArray(result, 3), bodyId: referenceBody(pos, time + dt).id};
}

/** A craft on a circle `altitude` metres over a moon, in the plane of its parent's equator. */
export function moonTrial(moon: Satellite, time = 0, altitude = 20000): CelestialPose {
  const state = bodyState(moon, time),
    r = moon.radius + altitude;
  return {
    pos: state.position.add(new T.Vector3(0, r, 0)),
    vel: state.velocity.add(new T.Vector3(0, 0, Math.sqrt(moon.mu / r)))
  };
}
export const lunarTrial = (time = 0, altitude = 20000): CelestialPose => moonTrial(MOON, time, altitude);
